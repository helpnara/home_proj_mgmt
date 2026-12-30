from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from ..deps import get_db, RowId
from ..vault.markdown import ExternalChangeError
from ..vault.paths import FileInUseError
from ..schemas import EntryCreate, EntryUpdate
from ..services import entries as svc
from .. import who
from ..services import conflicts

router = APIRouter(tags=["entries"])


def _tags(conn: sqlite3.Connection, entry_id: int) -> list[str]:
    rows = conn.execute(
        "SELECT t.name FROM tag t JOIN entry_tag et ON et.tag_id = t.id WHERE et.entry_id = ? ORDER BY t.name",
        (entry_id,),
    ).fetchall()
    return [row["name"] for row in rows]


def _reported_on(conn: sqlite3.Connection, entry_id: int) -> str | None:
    """이 진행일지가 담긴 확정 정리의 날짜. 여러 번 담겼으면 가장 이른 것."""
    row = conn.execute(
        """
        SELECT MIN(r.report_date) AS report_date
          FROM report_entry re JOIN report r ON r.id = re.report_id
         WHERE re.entry_id = ? AND r.frozen_at IS NOT NULL
        """,
        (entry_id,),
    ).fetchone()
    return row["report_date"] if row else None


def _likes_of(row: sqlite3.Row) -> dict:
    from ..services.entry_likes import from_index

    likes = from_index(row["likes"] if "likes" in row.keys() else None)
    return {"likes": likes["entry"], "memo_likes": likes["memos"]}


def _asks_of(row: sqlite3.Row) -> list:
    from ..services.entry_asks import from_index

    return from_index(row["asks"] if "asks" in row.keys() else None)


def _actor(request: Request) -> str:
    """지금 이 일을 하는 사람의 이름 — 이름으로 로그인한 가족, 서버 PC 는 설정의 작성자(그도 없으면 "관리자")."""
    from ..services import settings as settings_service

    user = who.of(request)
    if user.role in who.NAMED and user.name:
        return user.name
    return (settings_service.current_author() or "관리자") if user.role == who.OWNER else (user.author or "")


def _tell(conn: sqlite3.Connection, entry_id: int, names: list[str], actor: str, what: str, kind: str = "now", memo: bool = False) -> None:
    """가정용 TODO 109 — 휴대폰 알림 한 줄: "○○ 님이 …했어요 · 일 이름". 본문은 넣지 않는다. 자기 자신에게는 보내지 않는다."""
    from urllib.parse import quote

    from ..services import push

    targets = [name for name in dict.fromkeys(names) if name and name != actor]
    if not targets:
        return
    row = conn.execute("SELECT e.project_id, p.title FROM entry e JOIN project p ON p.id = e.project_id WHERE e.id = ?", (entry_id,)).fetchone()
    if row is None:
        return
    # 가정용 TODO 112 — 메모 · 답 알림은 그 사람이 남긴 메모 줄로 간다(memo=이름)
    url = f"/#/projects/{quote(row['project_id'])}?entry={entry_id}" + (f"&memo={quote(actor)}" if memo else "")
    push.notify(targets, "느린 가족", f"{actor} 님이 {what} · {row['title']}", url, f"entry-{entry_id}", kind)


def _project_people(conn: sqlite3.Connection, project_id: str) -> list[str]:
    """그 일을 담당하거나 참여하는 사람들 — 담당 · [담당과 역할]에 지금 이름이 있는 사람(예전 담당으로만 남은 사람은 뺀다) ·
    "함께하는 사람" 에 적힌 사람. 알림은 이 가운데 알림을 켠 가족에게만 간다(가족이 아닌 이름은 받을 기기가 없다)."""
    names = [row["name"] for row in conn.execute("SELECT name FROM project_owner WHERE project_id = ?", (project_id,))]
    names += [row["name"] for row in conn.execute("SELECT name FROM project_contribution WHERE project_id = ? AND current = 1", (project_id,))]
    names += [row["person"] for row in conn.execute("SELECT person FROM project_partner WHERE project_id = ? AND person <> ''", (project_id,))]
    return list(dict.fromkeys(name for name in names if name))


def _answered(conn: sqlite3.Connection, entry_id: int, actor: str) -> list[str]:
    """이 사람이 받은 확인 부탁이 있으면 "확인함" 으로 — 부탁한 사람들을 돌려준다(알려 줄 사람). 실패해도 하던 일은 끝낸다."""
    from ..services import entry_asks

    try:
        return entry_asks.done(conn, entry_id, actor)
    except Exception:   # noqa: BLE001 — 👍 · 메모는 이미 적혔다
        return []


def _thread_people(conn: sqlite3.Connection, entry_id: int, owners: bool) -> list[str]:
    """메모 · 답을 알릴 사람 — 그 일지를 쓴 사람 · 메모를 남긴 사람들(· 그 일의 담당)."""
    from ..services import entry_memos

    row = conn.execute("SELECT author, project_id, body FROM entry WHERE id = ?", (entry_id,)).fetchone()
    if row is None:
        return []
    names = [row["author"] or ""] + [mark.get("by", "") for mark in entry_memos.marks(row["body"] or "")]
    if owners:
        names += [item["name"] for item in conn.execute("SELECT name FROM project_owner WHERE project_id = ?", (row["project_id"],))]
    return names


def _serialize(conn: sqlite3.Connection, row: sqlite3.Row, with_body: bool = True,
               batch: tuple[dict[int, list[str]], dict[int, str]] | None = None) -> dict:
    tags_of, reported_of = batch if batch is not None else (None, None)
    data = {
        "id": row["id"],
        "project_id": row["project_id"],
        "rel_path": row["rel_path"],
        "date": row["date"],
        "title": row["title"],
        "author": row["author"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "tags": tags_of.get(row["id"], []) if tags_of is not None else _tags(conn, row["id"]),
        "spent": row["spent"],   # 가정용 TODO 13 — 쓴 돈(만원), 없으면 null
        # 가정용 TODO 70 — 👍: 일지에 누른 사람 · 메모(열쇠 = 날짜|쓴 사람|글)마다 누른 사람
        **_likes_of(row),
        # 가정용 TODO 109 — 확인 부탁: 누구에게 · 누가 · 언제 · 확인한 때
        "asks": _asks_of(row),
        # 이 기록이 어느 정리에 담겼는지. 타임라인에 "여기까지 정리함" 선을 긋는 데 쓴다.
        # 확정된 정리만 센다 — 작성 중인 초안은 아직 정리한 것이 아니다.
        "reported_on": reported_of.get(row["id"]) if reported_of is not None else _reported_on(conn, row["id"]),
    }
    if with_body:
        data["body"] = row["body"]
    return data


@router.get("/api/projects/{project_id}/entries")
def list_entries(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM entry WHERE project_id = ? ORDER BY date DESC, COALESCE(created_at, '') DESC, id DESC", (project_id,)
    ).fetchall()
    # 376 (E1) — 태그 · 정리된 날을 일지마다 따로 묻지 않고 일 하나에 두 번으로(일지 200건이면 400 → 2)
    tags_of: dict[int, list[str]] = {}
    for tag in conn.execute(
        "SELECT et.entry_id, t.name FROM tag t JOIN entry_tag et ON et.tag_id = t.id JOIN entry e ON e.id = et.entry_id"
        " WHERE e.project_id = ? ORDER BY t.name", (project_id,)):
        tags_of.setdefault(tag["entry_id"], []).append(tag["name"])
    reported_of = {
        r["entry_id"]: r["report_date"] for r in conn.execute(
            "SELECT re.entry_id, MIN(r.report_date) AS report_date FROM report_entry re JOIN report r ON r.id = re.report_id"
            " JOIN entry e ON e.id = re.entry_id WHERE e.project_id = ? AND r.frozen_at IS NOT NULL GROUP BY re.entry_id",
            (project_id,))
    }
    return [_serialize(conn, row, batch=(tags_of, reported_of)) for row in rows]


@router.post("/api/projects/{project_id}/entries", status_code=201)
def create_entry(
    project_id: str, payload: EntryCreate, request: Request, conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    data = payload.model_dump()
    user = who.of(request)
    if user.author:
        # 구성원 PC 에서 쓴 진행일지의 작성자는 **그 사람** — 화면이 보낸 작성자 · 설정의 작성자(대표)를 쓰지 않는다 (TODO 233 R9)
        # 가정용 TODO 5 — 로그인한 관리자 · 구성원도 그 사람
        data["author"] = user.author
    try:
        entry_id = svc.create_entry(conn, project_id, data)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc
    except ValueError as exc:  # 날짜(InvalidDateError) · 길이 · 제어문자 · 작성자 (TODO 214)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    request.state.new_entry_id = int(entry_id)   # 가정용 TODO 37 — 쓰기 기록에 남길 새 일지 번호
    row = conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone()
    # 가정용 TODO 109 — 내가 담당하거나 참여하는 일에 새 일지가 올라오면 바로 알린다(사용자 — "담당하는 과제 또는 참여하는 과제에 올라온 새글도 포함")
    _tell(conn, int(entry_id), _project_people(conn, project_id), row["author"] or _actor(request), "새 일지를 올렸어요", kind="mine")
    data = _serialize(conn, row)
    # 이 일의 기간 밖이면 막지 않고 알린다 (TODO 214 D5)
    data["warnings"] = svc.period_warnings(conn, project_id, row["date"])
    return data


@router.get("/api/entries/{entry_id}")
def get_entry(entry_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.")
    return _serialize(conn, row)


@router.get("/api/entries/{entry_id}/place")
def entry_place(entry_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 76 — 이 번호의 일지가 지금 어느 일에 있나(옛 소식 · 옛 링크가 옮긴 일지를 따라가게). 없으면 빈 값 — 404 가 아니다
    (화면은 "지운 일지입니다" 를 알릴 뿐이라 오류로 남길 것이 없다)."""
    row = conn.execute("SELECT id, project_id FROM entry WHERE id = ?", (entry_id,)).fetchone()
    return {"id": row["id"], "project_id": row["project_id"]} if row else {"id": None, "project_id": None}


@router.patch("/api/entries/{entry_id}")
def update_entry(
    entry_id: RowId, payload: EntryUpdate, conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    changes = payload.changes()
    current = conn.execute("SELECT project_id, updated_at FROM entry WHERE id = ?", (entry_id,)).fetchone()
    if current is not None:
        conflicts.check(payload.base_updated_at, current["updated_at"], current["project_id"], entry_id)
    try:
        svc.update_entry(conn, entry_id, changes)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        # 제목 · 날짜 변경의 파일 이름 바꾸기가 잠겨 실패 — 500 이 아니라 423 (TODO 200)
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:  # 날짜(InvalidDateError) · 길이 · 제어문자 (TODO 214)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    row = conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone()
    data = _serialize(conn, row)
    # 날짜를 바꿨을 때만 이 일의 기간 밖인지 알린다 (TODO 214 D5)
    data["warnings"] = svc.period_warnings(conn, row["project_id"], row["date"]) if "date" in changes else []
    return data


@router.delete("/api/entries/{entry_id}", status_code=204)
def delete_entry(entry_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> None:
    try:
        svc.delete_entry(conn, entry_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc


class MemoText(BaseModel):
    text: str = ""


@router.post("/api/entries/{entry_id}/memo")
def add_memo(entry_id: RowId, payload: MemoText, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """370 (D8) — 일지에 메모(댓글)를 남긴다. 본문 끝 인용 줄 — 그 일지를 쓴 사람 · 담당의 내 할 일에 "답할 메모". 가족 누구나(보기만 빼고)."""
    from ..services import entry_memos
    from ..services import settings as settings_service

    try:
        entry_memos.add_memo(conn, entry_id, payload.text, settings_service.current_author(None))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    actor = _actor(request)
    _tell(conn, entry_id, _thread_people(conn, entry_id, owners=True) + _answered(conn, entry_id, actor), actor, "메모를 남겼어요", memo=True)
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


@router.post("/api/entries/{entry_id}/memo/answer")
def answer_memo(entry_id: RowId, payload: MemoText, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """370 (D8) — 담당자가 메모에 답한다. 구성원 PC 면 작성자는 그 사람."""
    from ..services import entry_memos
    from ..services import settings as settings_service

    user = who.of(request)
    author = user.author or settings_service.current_author(None)
    try:
        entry_memos.answer(conn, entry_id, payload.text, author)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    actor = _actor(request)
    _tell(conn, entry_id, _thread_people(conn, entry_id, owners=False) + _answered(conn, entry_id, actor), actor, "답했어요", memo=True)
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


class MemoAnswer(BaseModel):
    text: str = ""
    expect: str | None = None     # 화면이 본 그 메모의 글 — 그 사이 바뀌었으면 답하지 않고 알린다


@router.post("/api/entries/{entry_id}/memo/{index}/answer")
def answer_one_memo(entry_id: RowId, index: int, payload: MemoAnswer, request: Request,
                    conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 38 — 메모 **하나**에 답한다(게시판 댓글처럼, 그 메모 바로 아래에 붙는다). `index` 는 메모 · 답 줄 가운데 몇 번째."""
    from ..services import entry_memos
    from ..services import settings as settings_service

    user = who.of(request)
    try:
        entry_memos.answer(conn, entry_id, payload.text, user.author or settings_service.current_author(None),
                           index=index, expect=payload.expect)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except LookupError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    actor = _actor(request)
    _tell(conn, entry_id, _thread_people(conn, entry_id, owners=False) + _answered(conn, entry_id, actor), actor, "답했어요", memo=True)
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


class TaskToggle(BaseModel):
    line: int                     # 본문의 몇 번째 줄인가(0부터) — 화면이 그린 체크박스가 아는 번호
    checked: bool
    expect: str | None = None     # 화면이 본 그 줄의 글 — 그 사이 바뀌었으면 체크하지 않고 알린다
    text: str | None = None       # 가정용 TODO 107 — 할 일의 글만(홈은 줄 전체를 모른다). 다르면 체크하지 않고 알린다


@router.post("/api/entries/{entry_id}/task")
def toggle_task(entry_id: RowId, payload: TaskToggle, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 38 — 할 일 하나의 체크만 바꾼다(☐ ↔ ☑). 남이 쓴 일지여도 된다 — 글은 한 글자도 바뀌지 않는다."""
    from ..services import entry_tasks

    try:
        entry_tasks.toggle(conn, entry_id, payload.line, payload.checked, payload.expect, payload.text)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except LookupError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


class LikeToggle(BaseModel):
    on: bool = True
    memo: str | None = None   # 메모(답) 열쇠 — 날짜|쓴 사람|글. 없으면 일지에


@router.post("/api/entries/{entry_id}/like")
def toggle_like(entry_id: RowId, payload: LikeToggle, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 70 — 일지 · 메모에 👍(봤어요). 이름으로 로그인한 가족(보기만 포함) · 서버 PC 는 설정의 작성자 이름으로.
    고침이 아니다 — 일지의 수정 시각 · 가족 소식의 "고침" 에 들지 않는다."""
    from ..services import entry_likes
    from ..services import settings as settings_service

    user = who.of(request)
    # 서버 PC 는 메모와 같은 이름(구성원 목록의 대표 · 설정의 작성자, 그도 없으면 "관리자" — entry_memos.add_memo)
    name = user.name if user.role in who.NAMED and user.name else ((settings_service.current_author() or "관리자") if user.role == who.OWNER else "")
    if not name:
        raise HTTPException(status_code=400, detail="누가 눌렀는지 알 수 없습니다 — 이름으로 로그인하거나 설정에서 작성자 이름을 정해 주세요.")
    try:
        entry_likes.toggle(conn, entry_id, name, payload.on, payload.memo)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except LookupError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if payload.on and payload.memo is None:
        _tell(conn, entry_id, _answered(conn, entry_id, name), name, "확인했어요")   # 가정용 TODO 109 — 받은 부탁에 👍 로 답함
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


class AskIn(BaseModel):
    to: list[str] = []
    note: str = ""


def _ask_errors(call):
    try:
        return call()
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/entries/{entry_id}/ask")
def ask_to_look(entry_id: RowId, payload: AskIn, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 109 — 확인 부탁: 이 일지를 `to` 에게 봐 달라고 한다. 받은 사람의 "내 차례" 에 서고 휴대폰 알림이 간다.
    받을 수 있는 사람은 로그인 계정이 있는 가족."""
    from ..services import auth as auth_service
    from ..services import entry_asks

    actor = _actor(request)
    accounts = auth_service.names_with_password()
    unknown = [name for name in payload.to if name not in accounts]
    if unknown:
        raise HTTPException(status_code=400, detail=f"로그인 계정이 없는 사람에게는 부탁할 수 없습니다 — {', '.join(unknown[:3])}")
    asked = _ask_errors(lambda: entry_asks.ask(conn, entry_id, actor, payload.to, payload.note))
    _tell(conn, entry_id, asked, actor, "확인을 부탁했어요")
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


@router.delete("/api/entries/{entry_id}/ask")
def withdraw_ask(entry_id: RowId, to: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """확인 부탁을 거둔다."""
    from ..services import entry_asks

    _ask_errors(lambda: entry_asks.withdraw(conn, entry_id, to))
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


@router.post("/api/entries/{entry_id}/ask/done")
def ask_done(entry_id: RowId, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """받은 확인 부탁을 "확인함" 으로(👍 · 메모 없이). 받은 부탁이 없으면 아무것도 바꾸지 않는다."""
    from ..services import entry_asks

    actor = _actor(request)
    senders = _ask_errors(lambda: entry_asks.done(conn, entry_id, actor))
    _tell(conn, entry_id, senders, actor, "확인했어요")
    row = conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.")
    return _serialize(conn, row)


class MemoChange(BaseModel):
    text: str = ""
    expect: str | None = None


def _memo_change(entry_id: int, index: int, text: str | None, expect: str | None, request: Request,
                 conn: sqlite3.Connection) -> dict:
    from ..services import entry_memos

    user = who.of(request)
    try:
        entry_memos.change(conn, entry_id, index, text, expect=expect, author=user.name,
                           member=user.role == who.MEMBER, own_only=user.role == who.FAMILY)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지를 찾을 수 없습니다.") from exc
    except LookupError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return _serialize(conn, conn.execute("SELECT * FROM entry WHERE id = ?", (entry_id,)).fetchone())


@router.patch("/api/entries/{entry_id}/memo/{index}")
def edit_memo(entry_id: RowId, index: int, payload: MemoChange, request: Request,
              conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """383 — 메모 · 답 한 줄의 글을 고친다(날짜 · 쓴 사람은 그대로). 구성원은 자기 답만."""
    return _memo_change(entry_id, index, payload.text, payload.expect, request, conn)


@router.delete("/api/entries/{entry_id}/memo/{index}")
def delete_memo(entry_id: RowId, index: int, request: Request, expect: str | None = None,
                conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """383 — 메모 · 답 한 줄을 지운다. 구성원은 자기 답만."""
    return _memo_change(entry_id, index, None, expect, request, conn)


# ── 390 다른 일로 옮기기 · 다음 단계로 이어 쓰기 ─────────────────────────────
class MoveTarget(BaseModel):
    project_id: str


def _member_target(request: Request, conn: sqlite3.Connection, project_id: str) -> None:
    """구성원 PC 는 옮겨 갈 일도 담당이어야 한다(옮겨 오는 쪽은 허용 목록이 본다)."""
    from ..permissions import owns

    user = who.of(request)
    if user.role == who.MEMBER and not owns(conn, project_id, user.name):
        raise HTTPException(status_code=403, detail="옮겨 갈 일의 담당자가 아닙니다 — 두 일 모두 담당일 때만 옮길 수 있습니다.")


@router.post("/api/entries/{entry_id}/move")
def move_entry(entry_id: RowId, payload: MoveTarget, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    from ..services import entry_move

    _member_target(request, conn, payload.project_id)
    try:
        return entry_move.move_entry(conn, entry_id, payload.project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지나 일을 찾을 수 없습니다.") from exc
    except entry_move.ReportedEntryError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=409, detail="옮겨 갈 일의 폴더가 없습니다 — [다시 읽기] 뒤 다시 시도하세요.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/entries/{entry_id}/continue")
def continue_entry(entry_id: RowId, payload: MoveTarget, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    from ..services import entry_move

    _member_target(request, conn, payload.project_id)
    user = who.of(request)
    try:
        return entry_move.continue_entry(conn, entry_id, payload.project_id, author=user.name or None)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="진행일지나 일을 찾을 수 없습니다.") from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=409, detail="옮겨 갈 일의 폴더가 없습니다 — [다시 읽기] 뒤 다시 시도하세요.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/api/projects/{project_id}/move-targets")
def move_targets(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """390 — 옮겨 갈 일 고르기: 같은 줄기(다음 · 앞 단계) 먼저, 그다음 끝나지 않은 일."""
    from ..services import entry_move

    return {"items": entry_move.lineage_first(conn, project_id)}

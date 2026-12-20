"""진행일지 · 메모에 👍(봤어요) — 가정용 TODO 70.

사용자 — "메모에 댓글을 다는 거 말고도 확인 했다는 표시로 좋아요 … 진행 일지에도 … 글을 꼭 남기기 보다는 체크 할 수 있는 기능".
정한 것: 👍 하나(좋아요 · 봤어요를 겸함, 누른 사람 이름이 보임) · 메모에 👍 를 누르면 "답할 메모"에서 빠진다 · 보기만도 누른다 ·
알림은 글쓴이의 "우리 가족 소식"에만.

* 자리 — 일지 파일 머리 정보. 일지에 👍 는 `likes: [{name, at}]`, 메모(또는 답)에 👍 는 `memo_likes: [{memo, by: [{name, at}]}]`.
  메모는 줄 번호가 아니라 **날짜 · 쓴 사람 · 글**(`memo_key`)로 가리킨다 — 메모를 지우거나 고쳐 줄 번호가 밀려도 엉뚱한 메모에 붙지 않는다.
  메모 줄(본문)은 그대로라 손으로 연 파일도 지금처럼 읽힌다.
* 누르기 · 거두기는 서버가 **그 사람만** 넣고 뺀다(화면이 보낸 목록으로 덮지 않는다) — 두 사람이 같이 눌러도 서로 지우지 않는다.
* **고침이 아니다** — 일지의 `updated_at` 을 바꾸지 않는다(쓰던 사람에게 409 가 뜨지 않고, 가족 소식의 "고침" 으로 세지 않는다).
"""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from .. import clock
from .. import schemas as rules


def memo_key(mark: dict[str, Any]) -> str:
    """메모 · 답 한 줄을 가리키는 열쇠 — 화면(ProjectDetailParts.splitMemos)과 같은 꼴."""
    return f"{mark.get('date', '')}|{str(mark.get('by', '')).strip()}|{str(mark.get('text', '')).strip()}"


def _people(value: object) -> list[dict[str, str]]:
    """머리 정보의 누른 사람 목록 — 손으로 고친 이상한 값은 건너뛴다. 같은 사람은 앞의 것."""
    out: list[dict[str, str]] = []
    for item in value if isinstance(value, list) else []:
        name = item.get("name") if isinstance(item, dict) else item
        name = rules.clean_author(str(name or ""))
        if name and all(existing["name"] != name for existing in out):
            out.append({"name": name, "at": str(item.get("at") or "") if isinstance(item, dict) else ""})
    return out


def read(meta: dict[str, Any]) -> dict[str, Any]:
    """색인 · 화면에 보일 모양 — `{"entry": [{name, at}], "memos": {열쇠: [{name, at}]}}`."""
    memos: dict[str, list[dict[str, str]]] = {}
    for row in meta.get("memo_likes") if isinstance(meta.get("memo_likes"), list) else []:
        if isinstance(row, dict) and row.get("memo"):
            people = _people(row.get("by"))
            if people:
                memos.setdefault(str(row["memo"]), []).extend(p for p in people if p["name"] not in {x["name"] for x in memos.get(str(row["memo"]), [])})
    return {"entry": _people(meta.get("likes")), "memos": memos}


def from_index(raw: str | None) -> dict[str, Any]:
    try:
        data = json.loads(raw) if raw else {}
    except ValueError:
        data = {}
    return {"entry": data.get("entry") or [], "memos": data.get("memos") or {}}


def liked_memo(likes: dict[str, Any], mark: dict[str, Any], *, by_other_than: str = "") -> bool:
    """이 메모에 (쓴 사람 말고) 누가 👍 를 눌렀나 — 눌렀으면 "답할 메모" 에서 빠진다."""
    return any(p["name"] != by_other_than for p in (likes.get("memos") or {}).get(memo_key(mark), []))


def toggle(conn: sqlite3.Connection, entry_id: int, name: str, on: bool, memo: str | None = None) -> None:
    """`name` 의 👍 를 넣거나(on) 뺀다. `memo` 가 있으면 그 메모(답)에, 없으면 일지에."""
    from . import entries as entries_service
    from . import entry_memos
    from ..vault import markdown as md
    from ..vault.indexer import index_project
    from .projects import project_dir

    who = rules.clean_author(name)
    if not who:
        raise ValueError("누가 눌렀는지 알 수 없습니다 — 이름으로 로그인해 주세요.")
    row, path = entries_service.entry_path(conn, entry_id)
    md.ensure_unchanged(path, row["file_mtime"])
    doc = md.load(path)
    meta = dict(doc.meta)
    now = clock.now().isoformat(timespec="seconds")
    if memo is None:
        people = [p for p in _people(meta.get("likes")) if p["name"] != who]
        if on:
            people.append({"name": who, "at": now})
        if people:
            meta["likes"] = people
        else:
            meta.pop("likes", None)
    else:
        keys = {memo_key(mark) for mark in entry_memos.marks(doc.body)}
        if memo not in keys:
            raise LookupError("그 메모가 지워졌거나 바뀌었습니다 — 화면을 새로 고친 뒤 다시 눌러 주세요.")
        rows = []
        for item in meta.get("memo_likes") if isinstance(meta.get("memo_likes"), list) else []:
            if not isinstance(item, dict) or not item.get("memo"):
                continue
            if str(item["memo"]) not in keys:
                continue   # 지워지거나 바뀐 메모의 👍 는 이참에 걷어 낸다
            rows.append({"memo": str(item["memo"]), "by": _people(item.get("by"))})
        target = next((item for item in rows if item["memo"] == memo), None)
        if target is None:
            target = {"memo": memo, "by": []}
            rows.append(target)
        target["by"] = [p for p in target["by"] if p["name"] != who] + ([{"name": who, "at": now}] if on else [])
        rows = [item for item in rows if item["by"]]
        if rows:
            meta["memo_likes"] = rows
        else:
            meta.pop("memo_likes", None)
    # updated_at 은 그대로 — 👍 는 고침이 아니다
    md.save(path, md.MarkdownDoc(meta, doc.body))
    index_project(conn, project_dir(conn, row["project_id"]))
    conn.commit()


def received(conn: sqlite3.Connection, me: str, since: str) -> list[dict[str, Any]]:
    """`me` 가 쓴 일지 · 메모에 **남이** 누른 👍 (`since` 뒤) — 가족 소식에 보일 줄. 새 것부터."""
    from . import entry_memos

    out: list[dict[str, Any]] = []
    rows = conn.execute(
        "SELECT e.id, e.project_id, e.title, e.date, e.author, e.body, e.likes, p.title AS project_title"
        " FROM entry e JOIN project p ON p.id = e.project_id WHERE e.likes IS NOT NULL AND e.likes != ''")
    for row in rows:
        likes = from_index(row["likes"])
        if (row["author"] or "") == me:
            for person in likes["entry"]:
                if person["name"] != me and person.get("at", "") >= since:
                    out.append({"at": person["at"], "name": person["name"], "action": "좋아요", "project_id": row["project_id"],
                                "project_title": row["project_title"], "entry_id": row["id"], "memo": None,
                                "entry": {"id": row["id"], "title": row["title"], "date": row["date"]}})
        for mark in entry_memos.marks(row["body"] or ""):
            if mark["by"] != me:
                continue
            for person in likes["memos"].get(memo_key(mark), []):
                if person["name"] != me and person.get("at", "") >= since:
                    out.append({"at": person["at"], "name": person["name"], "action": "메모에 좋아요", "project_id": row["project_id"],
                                "project_title": row["project_title"], "entry_id": row["id"], "memo": mark["text"],
                                "entry": {"id": row["id"], "title": row["title"], "date": row["date"]}})
    out.sort(key=lambda item: item["at"], reverse=True)
    return out

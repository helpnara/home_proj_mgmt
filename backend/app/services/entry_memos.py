"""진행일지의 대표 메모 · 구성원 답 (TODO 370 · 전수 검토 D8).

**파일이 원본이다** — 메모와 답은 따로 저장하지 않고 일지 본문 끝에 인용 줄로 붙는다:

    > 💬 **메모** (2026-11-30 · 엄마) 타일 색은 정했나요?
    > ↳ **답** (2026-12-01 · 가팀원) 25도, 습도 40% 입니다.

**가정용 TODO 38 — 게시판 댓글처럼.** 답은 **자기가 답한 메모 바로 아래**에 붙는다(그 메모의 앞선 답들 뒤). 그래서 메모가
여럿이어도 메모마다 답이 따로 달린다 — 파일의 줄 차례가 곧 묶음이다(답은 위로 가장 가까운 메모의 것).
**답이 하나도 없는 메모**가 "답할 메모"다(전에는 마지막 줄이 메모일 때만이라, 앞의 메모에는 답할 수 없었다).
결재 · 알림 발송이 아니라 표시만 한다(브레인스토밍 §7).
"""
from __future__ import annotations

import re
import sqlite3
from typing import Any

from .. import clock
from .. import schemas as rules

# 가정용 TODO 21 — 새 메모는 `💬 **메모**`. 기업용 판에서 쓴 `💬 **팀장 메모**` 줄도 그대로 알아본다(파일을 고치지 않는다)
MEMO_MARK = "💬 **메모**"
ANSWER_MARK = "↳ **답**"
_LINE = re.compile(r"^> (💬 \*\*(?:팀장 )?메모\*\*|↳ \*\*답\*\*) \((\d{4}-\d{2}-\d{2}) · ([^)]*)\) ?(.*)$")
TEXT_MAX = 1000


def _clean(text: str) -> str:
    text = " ".join((text or "").split())
    if not text:
        raise ValueError("메모를 한 줄 적어 주세요.")
    if len(text) > TEXT_MAX:
        raise ValueError(f"메모는 {TEXT_MAX}자까지입니다.")
    return text


def marks(body: str) -> list[dict[str, str]]:
    """본문의 메모 · 답 줄을 차례로."""
    out = []
    for line in (body or "").splitlines():
        found = _LINE.match(line.strip())
        if found:
            out.append({"kind": "memo" if found.group(1).startswith("💬") else "answer",
                        "date": found.group(2), "by": found.group(3).strip(), "text": found.group(4).strip()})
    return out


def threads(body: str) -> list[dict[str, Any]]:
    """메모마다 한 묶음 — `{index, kind, date, by, text, answers: [...]}`. `index` 는 메모 · 답 줄 가운데 몇 번째인가(0부터).
    메모 없이 맨 앞에 놓인 답(손으로 고친 파일)은 답 없는 묶음으로 따로 둔다."""
    out: list[dict[str, Any]] = []
    for index, mark in enumerate(marks(body)):
        item = {**mark, "index": index}
        if mark["kind"] == "memo" or not out or out[-1]["kind"] != "memo":
            out.append({**item, "answers": []})
        else:
            out[-1]["answers"].append(item)
    return out


def open_memos(body: str, likes: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """답할 메모 — 답이 하나도 달리지 않은 메모들(쓴 차례). 가정용 TODO 70 — 쓴 사람 말고 누가 👍 를 눌렀으면 그것도 답으로 친다."""
    from .entry_likes import liked_memo

    return [thread for thread in threads(body) if thread["kind"] == "memo" and not thread["answers"]
            and not (likes and liked_memo(likes, thread, by_other_than=thread["by"]))]


def waiting(body: str) -> dict[str, Any] | None:
    """답할 메모 가운데 가장 나중 것(어느 메모인지 고르지 않고 답할 때의 대상)."""
    found = open_memos(body)
    return found[-1] if found else None


def _append(conn: sqlite3.Connection, entry_id: int, line: str) -> None:
    from . import entries as entries_service
    from ..vault import markdown as md

    _, path = entries_service.entry_path(conn, entry_id)
    body = md.load(path).body.rstrip()
    # 앞이 메모 · 답 줄이면 이어서(같은 인용 덩어리), 아니면 빈 줄 하나 띄고
    sep = "\n" if body.splitlines() and _LINE.match(body.splitlines()[-1].strip()) else "\n\n"
    entries_service.update_entry(conn, entry_id, {"body": f"{body}{sep}{line}\n"})


def add_memo(conn: sqlite3.Connection, entry_id: int, text: str, author: str) -> None:
    text = _clean(text)
    by = rules.clean_author(author) or "관리자"
    _append(conn, entry_id, f"> {MEMO_MARK} ({clock.today().isoformat()} · {by}) {text}")


def answer(conn: sqlite3.Connection, entry_id: int, text: str, author: str, *,
           index: int | None = None, expect: str | None = None) -> None:
    """메모 하나에 답한다 — 그 메모의 답들 바로 뒤에 끼운다. `index` 를 주지 않으면 답이 없는 가장 나중 메모에."""
    from . import entries as entries_service
    from ..vault import markdown as md

    _, path = entries_service.entry_path(conn, entry_id)
    body = md.load(path).body
    found = threads(body)
    if index is None:
        target = waiting(body)
        if target is None:
            raise ValueError("답할 메모가 없습니다.")
    else:
        # 답 줄을 가리켰으면 그 답이 달린 메모에 잇는다
        target = next((t for t in found if t["index"] == index or any(a["index"] == index for a in t["answers"])), None)
        if target is None or target["kind"] != "memo":
            raise LookupError("그 메모를 찾을 수 없습니다 — 화면을 새로 고쳐 주세요.")
        if expect is not None and " ".join(expect.split()) != target["text"]:
            raise LookupError("그 사이 이 메모가 바뀌었습니다 — 화면을 새로 고친 뒤 다시 해 주세요.")
    text = _clean(text)
    by = rules.clean_author(author) or "담당자"
    line = f"> {ANSWER_MARK} ({clock.today().isoformat()} · {by}) {text}"
    last = target["answers"][-1]["index"] if target["answers"] else target["index"]
    lines = body.split("\n")
    lines.insert(_mark_lines(body)[last] + 1, line)
    entries_service.update_entry(conn, entry_id, {"body": "\n".join(lines).rstrip() + "\n"})


def pending(conn: sqlite3.Connection, project_ids: list[str] | None = None, author: str | None = None) -> list[dict[str, Any]]:
    """답을 기다리는 메모 — 메모마다 한 줄. 일 번호로 거를 수 있고(내 할 일), `author` 를 주면 **그 사람이 쓴 일지**도 함께 본다
    (가정용 TODO 38 — 남이 담당인 일에 내가 쓴 일지에 달린 메모)."""
    sql = ("SELECT e.id, e.project_id, e.title, e.date, e.body, e.likes, p.title AS project_title FROM entry e"
           " JOIN project p ON p.id = e.project_id WHERE e.body LIKE ?")
    params: list[Any] = ["%💬 **%메모**%"]   # 새 표식 · 옛 표식(팀장 메모) 모두
    if project_ids is not None:
        if not project_ids and not author:
            return []
        where = []
        if project_ids:
            where.append(f"e.project_id IN ({','.join('?' for _ in project_ids)})")
            params.extend(project_ids)
        if author:
            where.append("e.author = ?")
            params.append(author)
        sql += f" AND ({' OR '.join(where)})"
    out = []
    for row in conn.execute(sql + " ORDER BY e.date, COALESCE(e.created_at, ''), e.id", params):
        from .entry_likes import from_index

        for memo in open_memos(row["body"] or "", from_index(row["likes"])):
            out.append({"entry_id": row["id"], "project_id": row["project_id"], "project_title": row["project_title"],
                        "entry_title": row["title"], "entry_date": row["date"], "index": memo["index"],
                        "memo": memo["text"], "memo_date": memo["date"], "memo_by": memo["by"]})
    return out


def _mark_lines(body: str) -> list[int]:
    """본문에서 메모 · 답 줄의 줄 번호(0부터) — `marks()` 와 같은 차례."""
    return [i for i, line in enumerate((body or "").split("\n")) if _LINE.match(line.strip())]


def change(conn: sqlite3.Connection, entry_id: int, index: int, text: str | None, *,
           expect: str | None = None, author: str | None = None, member: bool = False, own_only: bool = False) -> None:
    """383 — 메모 · 답 한 줄 고치기(text) · 지우기(text=None).

    `index` 는 일지의 메모 · 답 줄 가운데 몇 번째인가(0부터). `expect` 는 화면이 본 그 줄의 글 — 그 사이 남이 고쳤으면
    고치지 않고 알린다(다른 창). 구성원(`member`)은 **자기가 쓴 답**만 고치고 지운다 — 대표 메모는 대표만.
    날짜 · 쓴 사람은 그대로 두고 글만 바꾼다.

    가정용 TODO 38 — `own_only`(로그인한 구성원)는 메모든 답이든 **자기가 쓴 줄만**. 답이 달린 메모를 지우면 그 답들이 앞 메모의
    답처럼 보이게 되므로, 대표 · 관리자가 지울 때는 **답도 함께** 지우고 구성원은 답이 달린 자기 메모를 지우지 못한다(고치기는 된다).
    """
    from . import entries as entries_service
    from ..vault import markdown as md

    _, path = entries_service.entry_path(conn, entry_id)
    body = md.load(path).body
    lines = body.split("\n")
    rows = _mark_lines(body)
    if not 0 <= index < len(rows):
        raise LookupError("그 메모를 찾을 수 없습니다 — 화면을 새로 고쳐 주세요.")
    line_no = rows[index]
    found = _LINE.match(lines[line_no].strip())
    assert found is not None
    kind = "memo" if found.group(1).startswith("💬") else "answer"
    if expect is not None and " ".join(expect.split()) != found.group(4).strip():
        raise LookupError("그 사이 이 메모가 바뀌었습니다 — 화면을 새로 고친 뒤 다시 해 주세요.")
    if member and (kind == "memo" or (author or "") != found.group(3).strip()):
        raise PermissionError("자기가 쓴 답만 고치거나 지울 수 있습니다 — 메모는 관리자가 고칩니다.")
    if own_only and (author or "") != found.group(3).strip():
        raise PermissionError("본인이 쓴 메모 · 답만 고치거나 지울 수 있습니다.")
    if text is None:
        answers = next((t["answers"] for t in threads(body) if t["index"] == index and t["kind"] == "memo"), [])
        if answers and own_only:
            raise PermissionError("답이 달린 메모는 지울 수 없습니다 — 글을 고치거나, 대표에게 말해 주세요.")
        for answer_row in reversed(answers):   # 뒤에서부터 지워야 줄 번호가 밀리지 않는다
            del lines[rows[answer_row["index"]]]
        del lines[line_no]
        # 메모 덩어리 앞에 남은 빈 줄 정리 — 마지막 메모를 지우면 본문 끝의 빈 줄도 걷는다
        new_body = "\n".join(lines).rstrip() + "\n"
    else:
        mark = MEMO_MARK if kind == "memo" else ANSWER_MARK
        lines[line_no] = f"> {mark} ({found.group(2)} · {found.group(3).strip()}) {_clean(text)}"
        new_body = "\n".join(lines)
    entries_service.update_entry(conn, entry_id, {"body": new_body})

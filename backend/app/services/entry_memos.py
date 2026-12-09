"""진행일지의 대표 메모 · 구성원 답 (TODO 370 · 전수 검토 D8).

**파일이 원본이다** — 메모와 답은 따로 저장하지 않고 일지 본문 끝에 인용 줄로 붙는다:

    > 💬 **메모** (2026-11-30 · 엄마) 타일 색은 정했나요?
    > ↳ **답** (2026-12-01 · 가팀원) 25도, 습도 40% 입니다.

일지의 메모 · 답 줄 가운데 **마지막이 메모면 답할 것이 남았다**(구성원 "내 할 일" 의 답할 메모).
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


def waiting(body: str) -> dict[str, str] | None:
    """답할 메모 — 메모 · 답 줄의 마지막이 메모면 그것."""
    found = marks(body)
    return found[-1] if found and found[-1]["kind"] == "memo" else None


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


def answer(conn: sqlite3.Connection, entry_id: int, text: str, author: str) -> None:
    from . import entries as entries_service
    from ..vault import markdown as md

    _, path = entries_service.entry_path(conn, entry_id)
    if waiting(md.load(path).body) is None:
        raise ValueError("답할 메모가 없습니다.")
    text = _clean(text)
    by = rules.clean_author(author) or "담당자"
    _append(conn, entry_id, f"> {ANSWER_MARK} ({clock.today().isoformat()} · {by}) {text}")


def pending(conn: sqlite3.Connection, project_ids: list[str] | None = None) -> list[dict[str, Any]]:
    """답을 기다리는 메모 — 과제 번호로 거를 수 있다(구성원의 내 할 일)."""
    sql = ("SELECT e.id, e.project_id, e.title, e.date, e.body, p.title AS project_title FROM entry e"
           " JOIN project p ON p.id = e.project_id WHERE e.body LIKE ?")
    params: list[Any] = ["%💬 **%메모**%"]   # 새 표식 · 옛 표식(팀장 메모) 모두
    if project_ids is not None:
        if not project_ids:
            return []
        sql += f" AND e.project_id IN ({','.join('?' for _ in project_ids)})"
        params.extend(project_ids)
    out = []
    for row in conn.execute(sql + " ORDER BY e.date, COALESCE(e.created_at, ''), e.id", params):
        memo = waiting(row["body"] or "")
        if memo:
            out.append({"entry_id": row["id"], "project_id": row["project_id"], "project_title": row["project_title"],
                        "entry_title": row["title"], "entry_date": row["date"],
                        "memo": memo["text"], "memo_date": memo["date"], "memo_by": memo["by"]})
    return out


def _mark_lines(body: str) -> list[int]:
    """본문에서 메모 · 답 줄의 줄 번호(0부터) — `marks()` 와 같은 차례."""
    return [i for i, line in enumerate((body or "").split("\n")) if _LINE.match(line.strip())]


def change(conn: sqlite3.Connection, entry_id: int, index: int, text: str | None, *,
           expect: str | None = None, author: str | None = None, member: bool = False) -> None:
    """383 — 메모 · 답 한 줄 고치기(text) · 지우기(text=None).

    `index` 는 일지의 메모 · 답 줄 가운데 몇 번째인가(0부터). `expect` 는 화면이 본 그 줄의 글 — 그 사이 남이 고쳤으면
    고치지 않고 알린다(다른 창). 구성원(`member`)은 **자기가 쓴 답**만 고치고 지운다 — 대표 메모는 대표만.
    날짜 · 쓴 사람은 그대로 두고 글만 바꾼다.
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
    if text is None:
        del lines[line_no]
        # 메모 덩어리 앞에 남은 빈 줄 정리 — 마지막 메모를 지우면 본문 끝의 빈 줄도 걷는다
        new_body = "\n".join(lines).rstrip() + "\n"
    else:
        mark = MEMO_MARK if kind == "memo" else ANSWER_MARK
        lines[line_no] = f"> {mark} ({found.group(2)} · {found.group(3).strip()}) {_clean(text)}"
        new_body = "\n".join(lines)
    entries_service.update_entry(conn, entry_id, {"body": new_body})

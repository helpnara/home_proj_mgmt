"""진행일지의 팀장 메모 · 팀원 답 (TODO 370 · 전수 검토 D8).

**파일이 원본이다** — 메모와 답은 따로 저장하지 않고 일지 본문 끝에 인용 줄로 붙는다:

    > 💬 **팀장 메모** (2026-11-30 · 권경락) 측정 조건은 몇 도였나요?
    > ↳ **답** (2026-12-01 · 가팀원) 25도, 습도 40% 입니다.

일지의 메모 · 답 줄 가운데 **마지막이 메모면 답할 것이 남았다**(팀원 "내 할 일" 의 답할 메모).
결재 · 알림 발송이 아니라 표시만 한다(브레인스토밍 §7).
"""
from __future__ import annotations

import re
import sqlite3
from typing import Any

from .. import clock
from .. import schemas as rules

MEMO_MARK = "💬 **팀장 메모**"
ANSWER_MARK = "↳ **답**"
_LINE = re.compile(r"^> (💬 \*\*팀장 메모\*\*|↳ \*\*답\*\*) \((\d{4}-\d{2}-\d{2}) · ([^)]*)\) ?(.*)$")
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
    by = rules.clean_author(author) or "팀장"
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
    """답을 기다리는 메모 — 과제 번호로 거를 수 있다(팀원의 내 할 일)."""
    sql = ("SELECT e.id, e.project_id, e.title, e.date, e.body, p.title AS project_title FROM entry e"
           " JOIN project p ON p.id = e.project_id WHERE e.body LIKE ?")
    params: list[Any] = ["%팀장 메모%"]
    if project_ids is not None:
        if not project_ids:
            return []
        sql += f" AND e.project_id IN ({','.join('?' for _ in project_ids)})"
        params.extend(project_ids)
    out = []
    for row in conn.execute(sql + " ORDER BY e.date, e.id", params):
        memo = waiting(row["body"] or "")
        if memo:
            out.append({"entry_id": row["id"], "project_id": row["project_id"], "project_title": row["project_title"],
                        "entry_title": row["title"], "entry_date": row["date"],
                        "memo": memo["text"], "memo_date": memo["date"], "memo_by": memo["by"]})
    return out

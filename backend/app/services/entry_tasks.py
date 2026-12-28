"""진행일지의 할 일 체크 (가정용 TODO 38).

구성원은 **본인이 쓴 일지만** 고치지만, 아빠가 적어 둔 할 일(`- [ ] 장보기`)을 엄마가 해 놓고 체크하는 것은 된다
(2026-12-18 사용자 결정 — "체크만 허용"). 그래서 본문 고치기(PATCH)와 따로, **그 줄의 `[ ]` ↔ `[x]` 한 글자만** 바꾸는 길을 둔다.
글은 한 글자도 바뀌지 않는다 — 화면이 본 그 줄(`expect`)과 다르면 바꾸지 않고 알린다.
"""
from __future__ import annotations

import re
import sqlite3

_TASK = re.compile(r"^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]")


def _checked(lines: list[str], line: int, checked: bool, expect: str | None, text: str | None, what: str) -> list[str]:
    """`line` 번째 줄(0부터)의 체크만 바꾼 줄들. 화면이 본 줄(`expect` — 줄 전체, `text` — 할 일 글)과 다르면 바꾸지 않고 알린다."""
    found = _TASK.match(lines[line]) if 0 <= line < len(lines) else None
    stale = found is None or (expect is not None and lines[line].rstrip() != expect.rstrip())
    if not stale and text is not None:
        stale = lines[line][len(found.group(1)) + 3:].strip() != text.strip()
    if stale:
        raise LookupError(f"그 사이 이 {what}가 바뀌었습니다 — 화면을 새로 고친 뒤 다시 체크해 주세요.")
    head = found.group(1)
    out = list(lines)
    out[line] = f"{head}[{'x' if checked else ' '}]{lines[line][len(head) + 3:]}"
    return out


def toggle(conn: sqlite3.Connection, entry_id: int, line: int, checked: bool, expect: str | None = None, text: str | None = None) -> None:
    """본문의 `line` 번째 줄(0부터)이 할 일이면 체크를 `checked` 로."""
    from . import entries as entries_service
    from ..vault import markdown as md

    _, path = entries_service.entry_path(conn, entry_id)
    lines = _checked(md.load(path).body.split("\n"), line, checked, expect, text, "일지")
    entries_service.update_entry(conn, entry_id, {"body": "\n".join(lines)})


def toggle_overview(conn: sqlite3.Connection, project_id: str, line: int, checked: bool, text: str | None = None) -> None:
    """가정용 TODO 107 — 개요의 할 일 한 줄의 체크만 바꾼다(홈에서 그 자리에서 체크). 글은 한 글자도 바뀌지 않는다."""
    from . import projects as projects_service
    from ..vault import markdown as md

    body = md.load(projects_service.project_dir(conn, project_id) / "index.md").body
    lines = _checked(body.split("\n"), line, checked, None, text, "개요")
    projects_service.update_project(conn, project_id, {"body": "\n".join(lines)})

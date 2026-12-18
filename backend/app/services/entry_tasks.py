"""진행일지의 할 일 체크 (가정용 TODO 38).

구성원은 **본인이 쓴 일지만** 고치지만, 아빠가 적어 둔 할 일(`- [ ] 장보기`)을 엄마가 해 놓고 체크하는 것은 된다
(2026-12-18 사용자 결정 — "체크만 허용"). 그래서 본문 고치기(PATCH)와 따로, **그 줄의 `[ ]` ↔ `[x]` 한 글자만** 바꾸는 길을 둔다.
글은 한 글자도 바뀌지 않는다 — 화면이 본 그 줄(`expect`)과 다르면 바꾸지 않고 알린다.
"""
from __future__ import annotations

import re
import sqlite3

_TASK = re.compile(r"^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]")


def toggle(conn: sqlite3.Connection, entry_id: int, line: int, checked: bool, expect: str | None = None) -> None:
    """본문의 `line` 번째 줄(0부터)이 할 일이면 체크를 `checked` 로."""
    from . import entries as entries_service
    from ..vault import markdown as md

    _, path = entries_service.entry_path(conn, entry_id)
    lines = md.load(path).body.split("\n")
    found = _TASK.match(lines[line]) if 0 <= line < len(lines) else None
    if found is None or (expect is not None and lines[line].rstrip() != expect.rstrip()):
        raise LookupError("그 사이 이 일지가 바뀌었습니다 — 화면을 새로 고친 뒤 다시 체크해 주세요.")
    head = found.group(1)
    lines[line] = f"{head}[{'x' if checked else ' '}]{lines[line][len(head) + 3:]}"
    entries_service.update_entry(conn, entry_id, {"body": "\n".join(lines)})

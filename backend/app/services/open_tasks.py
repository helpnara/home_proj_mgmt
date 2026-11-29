"""일지 속 남은 할 일(`- [ ]`) 모아 보기 (TODO 345 — 전수 검토 B2).

321 에서 읽기 화면의 할 일을 체크할 수 있게 됐지만, 할 일이 일지마다 흩어져 과제 · 사람 · 팀 단위로 "아직 남은 것" 을
볼 곳이 없었다. 색인에 든 본문(과제 개요 · 진행일지)에서 빈 체크박스 줄을 읽는다 — 따로 표를 두지 않아 파일이 그대로 원본이다.
완료 · 중단 과제의 할 일은 세지 않는다(끝난 일).
"""
from __future__ import annotations

import re
import sqlite3
from typing import Any

from ..config import FINISHED_STATUSES

# 321 의 화면 규칙과 같은 모양 — 글머리(- * +) 또는 번호(1. 1)) 뒤 [ ] (코드 블록 안은 뺀다)
OPEN_TASK = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.+?)\s*$")


def tasks_in(text: str | None) -> list[tuple[int, str]]:
    """본문에서 남은 할 일 — (줄 번호 0부터, 글)."""
    out: list[tuple[int, str]] = []
    fenced = False
    for number, line in enumerate((text or "").split("\n")):
        if line.lstrip().startswith("```"):
            fenced = not fenced
            continue
        if fenced:
            continue
        match = OPEN_TASK.match(line)
        if match:
            out.append((number, match.group(1)))
    return out


def project_tasks(conn: sqlite3.Connection, project_id: str) -> list[dict[str, Any]]:
    """한 과제의 남은 할 일 — 개요 먼저, 그다음 진행일지 새것부터."""
    items: list[dict[str, Any]] = []
    row = conn.execute("SELECT body FROM project WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        return items
    for line, text in tasks_in(row["body"]):
        items.append({"source": "overview", "entry_id": None, "date": None, "entry_title": "과제 개요", "line": line, "text": text})
    for entry in conn.execute("SELECT id, date, title, body FROM entry WHERE project_id = ? ORDER BY date DESC, id DESC", (project_id,)):
        for line, text in tasks_in(entry["body"]):
            items.append({"source": "entry", "entry_id": entry["id"], "date": entry["date"], "entry_title": entry["title"],
                          "line": line, "text": text})
    return items


def summary(conn: sqlite3.Connection, project_ids: list[str] | None = None, limit: int = 5) -> dict[str, Any]:
    """여러 과제의 남은 할 일 — 과제마다 수 · 전체 수 · 앞 몇 건(오래된 일지 것 먼저 — 오래 남은 일이 위)."""
    placeholders = ",".join("?" * len(FINISHED_STATUSES))
    where = f"p.status NOT IN ({placeholders})"
    params: list[Any] = [*FINISHED_STATUSES]
    if project_ids is not None:
        if not project_ids:
            return {"total": 0, "by_project": {}, "items": []}
        where += f" AND p.id IN ({','.join('?' * len(project_ids))})"
        params += project_ids
    by_project: dict[str, int] = {}
    items: list[dict[str, Any]] = []
    for project in conn.execute(f"SELECT p.id, p.title, p.body FROM project p WHERE {where} ORDER BY p.id", params).fetchall():
        for line, text in tasks_in(project["body"]):
            by_project[project["id"]] = by_project.get(project["id"], 0) + 1
            items.append({"project_id": project["id"], "project_title": project["title"], "entry_id": None, "date": None,
                          "line": line, "text": text})
    for entry in conn.execute(
            f"SELECT e.id, e.date, e.body, p.id AS pid, p.title AS ptitle FROM entry e JOIN project p ON p.id = e.project_id"
            f" WHERE {where} AND e.body LIKE '%[ ]%' ORDER BY e.date, e.id", params).fetchall():
        for line, text in tasks_in(entry["body"]):
            by_project[entry["pid"]] = by_project.get(entry["pid"], 0) + 1
            items.append({"project_id": entry["pid"], "project_title": entry["ptitle"], "entry_id": entry["id"],
                          "date": entry["date"], "line": line, "text": text})
    return {"total": len(items), "by_project": by_project, "items": items[:limit]}

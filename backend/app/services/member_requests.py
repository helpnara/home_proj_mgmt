"""구성원의 완료 · 보류 요청 (TODO 365 · 전수 검토 D7).

결재가 아니라 **표시만** 한다(메일 · 결재 흐름은 뺀다 — 브레인스토밍 §7). 요청은 진행일지 한 줄로 남는다:
`(요청) 완료 요청` · `(요청) 보류 요청` + `구성원요청` 태그. 대표가 상태를 바꾸면(`(상태) …` 줄) 또는
[그대로 두기]를 누르면(`(요청 답) …` 줄) 요청이 내려간다. 따로 저장하는 곳이 없다 — 파일이 원본.
"""
from __future__ import annotations

import sqlite3
from typing import Any

from ..config import STATUS_LABELS
from ..vault.indexer import index_project
from .projects import log_system_line, project_dir

REQUEST_TAG = "구성원요청"
KINDS = {"done": "완료 요청", "on_hold": "보류 요청"}
_PREFIXES = ("(요청)", "(상태)", "(요청 답)")


def create(conn: sqlite3.Connection, project_id: str, kind: str, note: str, author: str | None) -> int:
    from . import entries as entries_service

    if kind not in KINDS:
        raise ValueError("요청은 완료 또는 보류만 할 수 있습니다.")
    row = conn.execute("SELECT status FROM project WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise KeyError(project_id)
    if row["status"] == kind:
        raise ValueError(f"이미 {STATUS_LABELS.get(kind, kind)} 상태입니다.")
    note = (note or "").strip()
    if not note:
        raise ValueError("요청하는 까닭을 한 줄 적어 주세요 — 관리자가 판단할 근거가 됩니다.")
    return entries_service.create_entry(conn, project_id, {
        "title": f"(요청) {KINDS[kind]}", "body": note[:2000], "tags": [REQUEST_TAG], "author": author,
    })


def pending(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """아직 답하지 않은 요청 — 과제마다 `(요청) · (상태) · (요청 답)` 줄 중 가장 늦은 것이 요청이면."""
    rows = conn.execute(
        "SELECT e.id, e.project_id, e.title, e.author, e.date, e.body, e.created_at, p.title AS project_title, p.status"
        " FROM entry e JOIN project p ON p.id = e.project_id"
        " WHERE e.title LIKE '(요청)%' OR e.title LIKE '(상태)%' OR e.title LIKE '(요청 답)%'"
        " ORDER BY e.project_id, e.created_at, e.id"
    ).fetchall()
    last: dict[str, sqlite3.Row] = {}
    for row in rows:
        last[row["project_id"]] = row
    out = []
    for row in last.values():
        title = row["title"]
        if not title.startswith("(요청) "):
            continue
        kind = next((k for k, label in KINDS.items() if title.endswith(label)), "")
        if not kind or row["status"] == kind:
            continue
        out.append({"entry_id": row["id"], "project_id": row["project_id"], "project_title": row["project_title"],
                    "kind": kind, "label": KINDS[kind], "author": row["author"], "date": row["date"],
                    "note": (row["body"] or "").strip()[:300], "status": row["status"],
                    "status_label": STATUS_LABELS.get(row["status"], row["status"])})
    out.sort(key=lambda item: (item["date"] or "", item["entry_id"]), reverse=True)
    return out


def close(conn: sqlite3.Connection, project_id: str, note: str) -> None:
    """대표가 [그대로 두기] — 요청을 내린다. 진행일지에 `(요청 답) 그대로 둠` 한 줄(+ 까닭)."""
    if not any(item["project_id"] == project_id for item in pending(conn)):
        raise ValueError("답할 요청이 없습니다.")
    note = " ".join((note or "").split())[:500]
    directory = project_dir(conn, project_id)
    log_system_line(directory, "(요청 답) 그대로 둠", "구성원의 요청을 받았지만 상태는 그대로 둔다." + (f"\n\n까닭: {note}\n" if note else "\n"))
    index_project(conn, directory)
    conn.commit()

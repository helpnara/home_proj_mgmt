"""일지 속 남은 할 일(`- [ ]`) 모아 보기 (TODO 345 — 전수 검토 B2).

321 에서 읽기 화면의 할 일을 체크할 수 있게 됐지만, 할 일이 일지마다 흩어져 일 · 사람 · 가족 단위로 "아직 남은 것" 을
볼 곳이 없었다. 색인에 든 본문(개요 · 진행일지)에서 빈 체크박스 줄을 읽는다 — 따로 표를 두지 않아 파일이 그대로 원본이다.
완료 · 중단 일의 할 일은 세지 않는다(끝난 일).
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
    """한 일의 남은 할 일 — 개요 먼저, 그다음 진행일지 새것부터."""
    items: list[dict[str, Any]] = []
    row = conn.execute("SELECT body FROM project WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        return items
    for line, text in tasks_in(row["body"]):
        items.append({"source": "overview", "entry_id": None, "date": None, "entry_title": "개요", "line": line, "text": text})
    for entry in conn.execute("SELECT id, date, title, body FROM entry WHERE project_id = ? ORDER BY date DESC, COALESCE(created_at, '') DESC, id DESC", (project_id,)):
        for line, text in tasks_in(entry["body"]):
            items.append({"source": "entry", "entry_id": entry["id"], "date": entry["date"], "entry_title": entry["title"],
                          "line": line, "text": text})
    return items


def summary(conn: sqlite3.Connection, project_ids: list[str] | None = None, limit: int = 5) -> dict[str, Any]:
    """여러 일의 남은 할 일 — 일마다 수 · 전체 수 · 앞 몇 건(오래된 일지 것 먼저 — 오래 남은 일이 위)."""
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
            f"SELECT e.id, e.date, e.body, e.author, p.id AS pid, p.title AS ptitle FROM entry e JOIN project p ON p.id = e.project_id"
            f" WHERE {where} AND e.body LIKE '%[ ]%' ORDER BY e.date, COALESCE(e.created_at, ''), e.id", params).fetchall():
        for line, text in tasks_in(entry["body"]):
            by_project[entry["pid"]] = by_project.get(entry["pid"], 0) + 1
            items.append({"project_id": entry["pid"], "project_title": entry["ptitle"], "entry_id": entry["id"],
                          "date": entry["date"], "line": line, "text": text, "author": entry["author"]})
    # 389 — 끝난 앞 단계에서 넘어온 할 일도 뒤 단계(끝나지 않은 일)의 것으로 센다
    linked = [r["project_id"] for r in conn.execute(
        f"SELECT DISTINCT pp.project_id FROM project_predecessor pp JOIN project p ON p.id = pp.project_id WHERE {where}", params)]
    for project_id in linked:
        title = conn.execute("SELECT title FROM project WHERE id = ?", (project_id,)).fetchone()
        for item in carried_tasks(conn, project_id):
            by_project[project_id] = by_project.get(project_id, 0) + 1
            items.append({"project_id": project_id, "project_title": title["title"] if title else "", "entry_id": item["entry_id"],
                          "date": item["date"], "line": item["line"], "text": item["text"], "from_project": item["from_project"],
                          "from_title": item["from_title"]})
    return {"total": len(items), "by_project": by_project, "items": items[:limit]}


# ── 389 앞 단계에서 넘어온 할 일 ─────────────────────────────────────────────
# 다년도 일(선행 · 후속, 172)에서 앞 단계를 **완료 · 중단**하면 거기 남은 할 일이 어디에도 안 보였다(끝난 일은 세지 않는다).
# 복사하지 않고 **앞 단계 것을 그대로 이어서 보인다** — 원본은 앞 단계 파일 하나. 뒤 단계에서 체크하면 원본 줄에 적는다.
# 앞 단계가 아직 진행 중이면 넘기지 않는다(그 일에서 보인다). 2단계도 끝나면 1단계 것까지 3단계로 이어진다(끝난 앞 단계를 거슬러 오른다).
# 뒤 단계가 이미 같은 글의 할 일을 갖고 있으면(이어 쓰기 · 손으로 옮김) 넘어온 쪽은 빼 겹쳐 보이지 않게.

def finished_ancestors(conn: sqlite3.Connection, project_id: str) -> list[str]:
    """끝난 앞 단계들 — 바로 앞부터, 끝난 일을 따라 거슬러 오른다(끝나지 않은 앞 단계에서 멈춘다)."""
    out: list[str] = []
    seen = {project_id}
    frontier = [project_id]
    while frontier:
        current = frontier.pop(0)
        for row in conn.execute(
                "SELECT pp.predecessor_id AS id, p.status FROM project_predecessor pp JOIN project p ON p.id = pp.predecessor_id"
                " WHERE pp.project_id = ? ORDER BY pp.predecessor_id", (current,)):
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            if row["status"] in FINISHED_STATUSES:
                out.append(row["id"])
                frontier.append(row["id"])
    return out


def carried_tasks(conn: sqlite3.Connection, project_id: str, own: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """이 일로 넘어온 할 일 — 끝난 앞 단계들의 남은 할 일(개요 · 진행일지). 줄마다 어느 일에서 왔는지."""
    ancestors = finished_ancestors(conn, project_id)
    if not ancestors:
        return []
    mine = {item["text"].strip() for item in (own if own is not None else project_tasks(conn, project_id))}
    out: list[dict[str, Any]] = []
    for ancestor in ancestors:
        title = conn.execute("SELECT title FROM project WHERE id = ?", (ancestor,)).fetchone()
        for item in project_tasks(conn, ancestor):
            if item["text"].strip() in mine:
                continue
            mine.add(item["text"].strip())   # 여러 앞 단계에 같은 글이면 가까운 단계 것 하나만
            out.append({**item, "from_project": ancestor, "from_title": title["title"] if title else ""})
    return out


class CarriedChanged(Exception):
    """화면이 본 줄과 지금 파일의 줄이 다르다(다른 곳에서 먼저 고침) — 409."""


def close_carried(conn: sqlite3.Connection, project_id: str, source_project: str, entry_id: int | None,
                  line: int, text: str, action: str) -> None:
    """넘어온 할 일을 **원본 줄에서** 닫는다 — `done`(체크) · `drop`(넘기지 않음: 체크 + 줄 긋기 + 날짜).

    `source_project` 가 이 일의 끝난 앞 단계인지 서버가 본다(화면이 보낸 값을 믿지 않는다). 줄 번호와 글이 지금 파일과
    같을 때만 바꾼다 — 다르면 고치지 않고 알린다.
    """
    from .. import clock
    from ..vault import markdown as md
    from ..vault.indexer import index_project
    from .projects import project_dir

    if action not in ("done", "drop"):
        raise ValueError("done 또는 drop 만 됩니다.")
    if source_project not in finished_ancestors(conn, project_id):
        raise PermissionError("이 일로 넘어온 할 일이 아닙니다 — 끝난 앞 단계의 것만 여기서 닫습니다.")
    directory = project_dir(conn, source_project)
    if entry_id is None:
        path = directory / "index.md"
    else:
        row = conn.execute("SELECT project_id, rel_path FROM entry WHERE id = ?", (entry_id,)).fetchone()
        if row is None or row["project_id"] != source_project:
            raise CarriedChanged("그 일지를 찾지 못했습니다 — 다시 불러와 주세요.")
        path = directory / row["rel_path"]
    doc = md.load(path)
    lines = doc.body.split("\n")
    if not (0 <= line < len(lines)):
        raise CarriedChanged("다른 곳에서 먼저 고쳤습니다 — 다시 불러와 주세요.")
    found = OPEN_TASK.match(lines[line])
    if not found or found.group(1).strip() != text.strip():
        raise CarriedChanged("다른 곳에서 먼저 고쳤습니다 — 다시 불러와 주세요.")
    done = lines[line].replace("[ ]", "[x]", 1)
    if action == "drop":
        today = clock.today().isoformat()
        body = found.group(1)
        done = done[: done.rfind(body)] + f"~~{body}~~ (넘기지 않음 · {today})" + done[done.rfind(body) + len(body):]
    lines[line] = done
    doc.body = "\n".join(lines)
    md.save(path, doc)
    index_project(conn, directory)
    conn.commit()

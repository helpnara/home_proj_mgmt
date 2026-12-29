"""구성원의 내 할 일 (TODO 242) — 구성원 PC 의 홈 [할 일] 이 그린다.

* 내 진행 중인 일 — 지금 담당이고 끝나지 않은(완료 · 중단이 아닌) 일. 마지막 일지(누가 썼든) 며칠 전 · 마감 D-N.
* **일지 쓸 때가 됐어요**(C3) — 진행중 · 검토중인 일에 마지막 일지가 `STALE_DAYS` 일을 넘었으면. 일지가 아직 없으면 시작일부터 센다.
  대표 화면의 "오래 방치"(마지막 *정리* 로부터)와 다른 규칙이다 — 날수는 접수 묵힘(`intake_stale_days`)과 같은 14일.
* 회고를 적을 일(237) · 대표의 인정 한 줄(242 A2, 새것 순 다섯).
"""
from __future__ import annotations

import sqlite3
from datetime import date
from typing import Any

from .. import clock
from .projects import NOT_SYSTEM_ENTRY

STALE_DAYS = 14
ACTIVE = ("in_progress", "reviewing")
PRAISE_LIMIT = 5


def retro_due(conn: sqlite3.Connection, name: str) -> list[dict[str, Any]]:
    """회고를 적을 일 (237) — 내 것, 끝난 지 1년 안, 회고(내가 한 일 · 결과)가 모두 빈 것."""
    rows = conn.execute(
        "SELECT p.id, p.title, p.completed_at FROM project p JOIN project_contribution c ON c.project_id = p.id"
        " WHERE c.name = ? AND p.status = 'done' AND p.completed_at >= DATE(app_today(), '-365 day')"
        " AND COALESCE(c.did, '') = '' AND COALESCE(c.result, '') = ''"
        " ORDER BY p.completed_at DESC, p.id DESC",
        (name,),
    ).fetchall()
    return [dict(row) for row in rows]


def _days(since: str | None, today: date) -> int | None:
    try:
        return (today - date.fromisoformat(since[:10])).days if since else None
    except ValueError:
        return None


def my_work(conn: sqlite3.Connection, name: str) -> dict[str, Any]:
    today = clock.today()
    rows = conn.execute(
        "SELECT p.id, p.title, p.status, p.start_date, p.due_date, c.role,"
        f" (SELECT MAX(e.date) FROM entry e WHERE e.project_id = p.id AND {NOT_SYSTEM_ENTRY}) AS last_entry"
        " FROM project_contribution c JOIN project p ON p.id = c.project_id"
        " WHERE c.name = ? AND c.current = 1 AND p.status NOT IN ('done', 'dropped')",
        (name,),
    ).fetchall()
    projects = []
    for row in rows:
        since = row["last_entry"] or row["start_date"]
        quiet = _days(since, today)
        started = not row["start_date"] or row["start_date"] <= today.isoformat()
        due = _days(today.isoformat(), date.fromisoformat(row["due_date"])) if row["due_date"] else None
        projects.append({
            "id": row["id"], "title": row["title"], "status": row["status"], "role": row["role"] or "",
            "due_date": row["due_date"], "days_left": due,
            "last_entry": row["last_entry"], "days_since_entry": quiet,
            "stale": row["status"] in ACTIVE and started and quiet is not None and quiet > STALE_DAYS,
        })
    # 일지가 필요한 것 → 마감이 가까운 것 → 번호 순
    projects.sort(key=lambda item: (not item["stale"], item["days_left"] if item["days_left"] is not None else 99999, item["id"]))
    praises = [
        {"project_id": row["project_id"], "title": row["title"], "praise": row["praise"], "praise_at": row["praise_at"],
         "new": (_days(row["praise_at"], today) or 0) <= STALE_DAYS}
        for row in conn.execute(
            "SELECT c.project_id, p.title, c.praise, c.praise_at FROM project_contribution c JOIN project p ON p.id = c.project_id"
            " WHERE c.name = ? AND COALESCE(c.praise, '') <> '' ORDER BY c.praise_at DESC, c.project_id DESC LIMIT ?",
            (name, PRAISE_LIMIT))
    ]
    # 최근 마친 내 일 (TODO 244 A4) — 끝난 지 30일 안
    recent_done = [
        {"id": row["id"], "title": row["title"], "completed_at": row["completed_at"]}
        for row in conn.execute(
            "SELECT p.id, p.title, p.completed_at FROM project p JOIN project_contribution c ON c.project_id = p.id"
            " WHERE c.name = ? AND p.status = 'done' AND p.completed_at >= DATE(app_today(), '-30 day')"
            " ORDER BY p.completed_at DESC, p.id DESC", (name,))
    ]
    # 334 — 내 일에 받은 지시 중 아직 답하지 않은 것
    from . import reports as reports_service

    feedback = reports_service.open_feedback_list(conn, [item["id"] for item in projects], limit=10)
    # 345 — 내 일마다 남은 할 일 수
    from . import open_tasks

    task_counts = open_tasks.summary(conn, [item["id"] for item in projects], limit=0)["by_project"]
    for item in projects:
        item["open_tasks"] = task_counts.get(item["id"], 0)
    # 337 — 다음 정리일 · 일마다 마지막 정리 뒤 며칠 · 정리 뒤 쓴 일지 수. 대표가 초안을 쓰기 전에 일지를 채우게
    report_info = {row["id"]: row for row in reports_service.candidates(conn, include_inactive=True)}
    for item in projects:
        info = report_info.get(item["id"])
        item["report"] = None if info is None else {
            "last_reported_at": info["last_reported_at"], "days_since_report": info["days_since_report"],
            "unreported_entries": info["unreported_entries"], "never_reported": info["never_reported"],
        }   # None 이면 "정리 불필요" 로 정한 일
    # 370 — 내 일의 일지에 대표가 남긴, 아직 답하지 않은 메모
    from . import entry_memos
    from ..permissions import member_projects

    # 가정용 TODO 38 — 내가 담당 · 참여인 일의 일지와, **내가 쓴 일지**(남이 담당인 일이어도)에 달린 메모
    memos = entry_memos.pending(conn, sorted(set(member_projects(conn, name)) | {item["id"] for item in projects}), author=name)
    # 가정용 TODO 31 — 가족은 누구나 메모를 남긴다(기업용은 팀장만). 내가 남긴 메모는 내가 답할 것이 아니다
    memos = [memo for memo in memos if memo.get("memo_by") != name]
    # 가정용 TODO 109 — 내가 받은, 아직 확인하지 않은 확인 부탁
    from . import entry_asks

    return {"projects": projects, "retro_due": retro_due(conn, name), "praises": praises, "stale_days": STALE_DAYS,
            "memos_open": memos, "asks_open": entry_asks.pending_for(conn, name),
            "recent_done": recent_done, "feedback_open": feedback,
            "next_report_date": reports_service.default_report_date()}

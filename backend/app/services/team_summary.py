"""연말 팀 성과 정리 (TODO 366 · 전수 검토 D10) — AI 없이 표와 숫자만, 한 장 md.

숫자는 **홈과 같은 곳에서** 가져온다(`home.summary`) — 따로 세면 언젠가 홈과 다른 수가 나온다.
마친 과제는 **완료일의 연도**(홈의 "그 해 끝낸 과제"와 같은 기준), 효과는 그 해에 세는 금액(181).
"""
from __future__ import annotations

import sqlite3
from typing import Any

from .. import clock
from ..config import EFFECT_UNIT, INTAKE_STATUS_LABELS, STATUS_LABELS
from . import home as home_service


def _num(value: Any) -> str:
    try:
        number = float(value or 0)
    except (TypeError, ValueError):
        return "-"
    if number == 0:
        return "-"
    return f"{number:,.2f}".rstrip("0").rstrip(".")


def _cell(text: Any) -> str:
    return " ".join(str(text or "").split()).replace("|", "\\|") or "-"


def build(conn: sqlite3.Connection, year: str) -> dict[str, Any]:
    if not (year.isdigit() and len(year) == 4):
        raise ValueError("연도는 네 자리로 고르세요.")
    summary = home_service.summary(conn, year)
    team = summary["team"]
    done_rows = conn.execute(
        "SELECT p.id, p.title, p.completed_at, p.effect_expected, p.effect_verified, p.no_effect,"
        "       (SELECT GROUP_CONCAT(name, ', ') FROM project_owner po WHERE po.project_id = p.id) AS owners"
        " FROM project p WHERE p.status = 'done' AND SUBSTR(p.completed_at, 1, 4) = ?"
        " ORDER BY p.completed_at, p.id",
        (year,),
    ).fetchall()
    intake_rows = conn.execute("SELECT status, received_on, decided_on FROM intake").fetchall()
    received = sum(1 for row in intake_rows if str(row["received_on"] or "")[:4] == year)
    decided: dict[str, int] = {}
    for row in intake_rows:
        if str(row["decided_on"] or "")[:4] == year and row["status"] in ("started", "rejected", "transferred", "merged"):
            decided[row["status"]] = decided.get(row["status"], 0) + 1
    on_time = team.get("on_time") or {}

    lines = [
        f"# {year}년 팀 성과 정리",
        "",
        f"만든 날 {clock.today().isoformat()} · 금액 단위 {EFFECT_UNIT} · 숫자는 홈 화면과 같은 기준",
        "",
        "## 한눈에",
        "",
        "| 항목 | 값 |",
        "|---|---|",
        f"| 그 해의 과제 | {team['total']}건 (진행중 {team['in_progress']} · 새로 착수 {team['new']}) |",
        f"| 마친 과제 (완료일 기준) | {team['done_in_year']}건 |",
        f"| 기대효과 합계 | {_num(team['effect_expected'])} ({team['effect_expected_projects']}건) |",
        f"| 실증효과 합계 | {_num(team['effect_verified'])} ({team['effect_verified_projects']}건) |",
        f"| 확정한 보고 | {team['reports']}건 |",
    ]
    if on_time.get("done_with_due"):
        lines.append(f"| 기한 준수 | {on_time.get('on_time', 0)} / {on_time['done_with_due']}건 (처음 마감일 기준) |")
    decided_text = " · ".join(f"{INTAKE_STATUS_LABELS[k]} {v}" for k, v in decided.items()) or "판정 없음"
    lines += [f"| 과제접수 | 받은 것 {received}건 · {decided_text} |", ""]

    lines += ["## 마친 과제", ""]
    if done_rows:
        lines += [f"| 번호 | 과제 | 담당 | 완료일 | 기대 → 실증 |", "|---|---|---|---|---|"]
        for row in done_rows:
            effect = "관리 안 함" if row["no_effect"] else f"{_num(row['effect_expected'])} → {_num(row['effect_verified'])}"
            lines.append(f"| {row['id']} | {_cell(row['title'])} | {_cell(row['owners'])} | {str(row['completed_at'])[:10]} | {effect} |")
    else:
        lines.append("그 해에 마친 과제가 없습니다.")
    lines += ["", "## 담당자별", ""]
    members = summary["members"]
    if members:
        lines += ["| 담당자 | 담당 | 완료 | 진행중 | 기대효과 | 실증효과 | 보고 |", "|---|---|---|---|---|---|---|"]
        for item in members:
            lines.append(f"| {_cell(item['name'])} | {item['total']} | {item['done']} | {item['in_progress']} |"
                         f" {_num(item['effect_expected'])} | {_num(item['effect_verified'])} | {item['reports']} |")
    else:
        lines.append("담당자가 적힌 과제가 없습니다.")
    types = [t for t in summary.get("types", []) if t.get("count")]
    if types:
        lines += ["", "## 과제 속성별", "", "| 속성 | 과제 | 완료 |", "|---|---|---|"]
        for item in types:
            lines.append(f"| {_cell(item.get('label') or item.get('key'))} | {item['count']} | {item.get('done', 0)} |")
    lines.append("")
    return {"year": year, "markdown": "\n".join(lines), "done": len(done_rows),
            "status_labels": dict(STATUS_LABELS)}

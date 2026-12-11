"""가정용 TODO 20 — 한 해 돌아보기 묶음(.md 한 파일).

연말에 가족이 함께 보는 한 장 — 한눈에(끝낸 · 새로 시작 · 돈 · 정리) · 끝낸 과제 표 · 달별 쓴 돈 · 속성별 ·
과제마다 적어 둔 돌아보기(내가 한 일 · 결과) · 내년으로 넘어가는 일. 파일을 만들지 않고 내려받기로만 준다.
"""
from __future__ import annotations

import sqlite3
from typing import Any

from .. import clock
from ..contributions import role_label
from . import home as home_service
from . import settings as settings_service
from .projects import REPEATS, contributions_of


def _money(value: Any) -> str:
    try:
        number = round(float(value), 2)
    except (TypeError, ValueError):
        return "-"
    if not number:
        return "-"
    return f"{number:,.2f}".rstrip("0").rstrip(".")


def _cell(text: Any) -> str:
    return str(text if text not in (None, "") else "-").replace("|", "\\|").replace("\n", " ")


def filename(year: str) -> str:
    return f"느린가족-{year}-한해돌아보기.md"


def markdown(conn: sqlite3.Connection, year: str) -> str:
    types = {item["key"]: item["label"] for item in settings_service.project_types()}
    team = home_service._team(conn, year)
    lines: list[str] = [f"# {year}년 우리 가족 돌아보기", "", f"> {clock.today().isoformat()} 에 만들었습니다 · 느린 가족", ""]

    done_rows = conn.execute(
        "SELECT id, title, type, owner, completed_at, effect_expected, effect_verified, no_effect, outcome, status, repeat"
        " FROM project WHERE status = 'done' AND SUBSTR(completed_at, 1, 4) = ? ORDER BY completed_at, id",
        (year,)).fetchall()
    new_n = conn.execute("SELECT COUNT(*) AS n FROM project WHERE SUBSTR(id, 1, 4) = ?", (year,)).fetchone()["n"]
    spent = home_service._spent_by_month(conn, year)

    # ── 한눈에 ──
    lines += ["## 한눈에", ""]
    lines.append(f"- **끝낸 과제** {len(done_rows)}건 · 새로 시작 {new_n}건 · 정리 {team['reports']}회")
    expected, verified = team["effect_expected"], team["effect_verified"]
    if expected or verified:
        percent = f" (예산의 {round(verified / expected * 100)}%)" if expected else ""
        lines.append(f"- **돈** 예산 {_money(expected)}만원 → 쓴 돈 {_money(verified)}만원{percent} — 과제가 끝나는 해 기준")
    if spent["total"] or spent["income"]:
        lines.append(f"- **진행일지에 적은 쓴 돈** {_money(spent['total'])}만원"
                     + (f" · 들어온 돈 {_money(spent['income'])}만원" if spent["income"] else ""))
    on_time = team.get("on_time") or {}
    if on_time.get("done_with_due"):
        lines.append(f"- **마감 지킨 비율** {round(on_time['on_time'] / on_time['done_with_due'] * 100)}%"
                     f" ({on_time['on_time']}/{on_time['done_with_due']}건)")
    lines.append("")

    # ── 끝낸 과제 ──
    lines += ["## 끝낸 과제", ""]
    if done_rows:
        lines += ["| 끝낸 날 | 과제 | 속성 | 담당 | 예산 (만원) | 쓴 돈 (만원) |", "|---|---|---|---|---:|---:|"]
        for row in done_rows:
            title = row["title"] + (" ↻" if row["repeat"] else "")
            lines.append("| " + " | ".join(_cell(value) for value in (
                row["completed_at"], f"{title} ({row['id']})", types.get(row["type"] or "", row["type"] or ""),
                row["owner"], "비대상" if row["no_effect"] else _money(row["effect_expected"]),
                "비대상" if row["no_effect"] else _money(row["effect_verified"]))) + " |")
        if any(row["repeat"] for row in done_rows):
            lines += ["", "↻ 는 반복하는 과제입니다(성격 — 매년 · 반기별 · 분기별 반복)."]
    else:
        lines.append("이 해에 끝낸 과제가 없습니다.")
    lines.append("")

    # ── 달별 쓴 돈 ──
    if spent["total"] or spent["income"]:
        lines += ["## 달별 쓴 돈", "", "진행일지에 적은 쓴 돈만, 일지 날짜의 달로 셉니다.", "",
                  "| 달 | 쓴 돈 | 들어온 돈 | 순액 |", "|---|---:|---:|---:|"]
        for item in spent["months"]:
            lines.append(f"| {int(item['month'][5:])}월 | {_money(item['spent'])} | {_money(item['income'])} | "
                         f"{_money(item['spent'] - item['income'])} |")
        lines.append(f"| **합계** | **{_money(spent['total'])}** | **{_money(spent['income'])}** | "
                     f"**{_money(spent['total'] - spent['income'])}** |")
        lines.append("")

    # ── 속성별 ──
    by_type: dict[str, list[int]] = {}
    for row in done_rows:
        by_type.setdefault(types.get(row["type"] or "", row["type"] or "속성 없음") or "속성 없음", []).append(1)
    if by_type:
        lines += ["## 속성별로 끝낸 과제", ""]
        lines += [f"- {label} {len(items)}건" for label, items in sorted(by_type.items(), key=lambda pair: -len(pair[1]))]
        lines.append("")

    # ── 돌아보기 ──
    retro: list[str] = []
    for row in done_rows:
        block: list[str] = []
        if row["outcome"]:
            block.append(f"- 그 밖의 결과: {row['outcome']}")
        for person in contributions_of(conn, row["id"]):
            parts = [(label, person[key]) for key, label in (("did", "한 일"), ("result", "결과")) if person[key]]
            if not parts:
                continue
            head = " · ".join(filter(None, [f"**{person['name']}**", role_label(person["role"])]))
            block.append(f"- {head}")
            for label, text in parts:
                items = [line.strip()[2:].strip() if line.strip().startswith("- ") else line.strip()
                         for line in str(text).split("\n") if line.strip()]
                if len(items) == 1:
                    block.append(f"  - {label}: {items[0]}")
                else:
                    block.append(f"  - {label}:")
                    block += [f"    - {item}" for item in items]
        if block:
            retro += [f"### {row['title']} ({row['id']})", "", *block, ""]
    if retro:
        lines += ["## 돌아보기", "", "과제를 끝내며 적어 둔 한 일과 결과입니다.", "", *retro]

    # ── 내년으로 넘어가는 일 ──
    carry = conn.execute(
        "SELECT id, title, status, due_date, repeat FROM project"
        " WHERE status IN ('planned', 'in_progress', 'on_hold')"
        "   AND (SUBSTR(id, 1, 4) <= ? OR SUBSTR(COALESCE(start_date, ''), 1, 4) <= ?)"
        " ORDER BY COALESCE(due_date, '9999'), id", (year, year)).fetchall()
    status_labels = {"planned": "예정", "in_progress": "진행중", "on_hold": "보류"}
    if carry:
        lines += ["## 내년으로 넘어가는 일", ""]
        for row in carry:
            due = f" · 마감 {row['due_date']}" if row["due_date"] else ""
            again = f" · ↻ {REPEATS[row['repeat']][1]}" if row["repeat"] in REPEATS else ""
            lines.append(f"- {row['title']} ({row['id']}) — {status_labels.get(row['status'], row['status'])}{due}{again}")
        lines.append("")
    # ── 내년에 다시 할 일 — 반복 과제가 만든 다음 번 ──
    again_rows = conn.execute(
        "SELECT id, title, due_date, start_date, repeat FROM project"
        " WHERE repeat_from IS NOT NULL AND status = 'planned'"
        "   AND SUBSTR(COALESCE(due_date, start_date, id), 1, 4) = ?"
        " ORDER BY COALESCE(due_date, start_date, '9999'), id", (str(int(year) + 1),)).fetchall()
    if again_rows:
        lines += [f"## {int(year) + 1}년에 다시 할 일 (반복)", ""]
        for row in again_rows:
            when = row["due_date"] or row["start_date"]
            label = REPEATS[row["repeat"]][1] if row["repeat"] in REPEATS else ""
            lines.append(f"- {row['title']} ({row['id']})" + (f" — 마감 {when}" if when else "") + (f" · ↻ {label}" if label else ""))
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"

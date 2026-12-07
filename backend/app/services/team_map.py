"""역량 · 기술 맵 (TODO 403, 시안 B) — 해마다 역량 · 보유 기술의 경험 수 · 사람.

사용자(2026-12-03): *"년도별로 팀역량이 어떻게 변화하고 있고 우리팀이 성장하고 있는지 키워드 맵을 만들자. x 축에는 년도를 넣고
y 축에는 키워드를 넣어서 한눈에 볼 수 있게"* → 시안 B(글자를 해 × 사람 수 판 안에) · 맵 둘(역량 | 기술) · 기간 고르기(3년 · 5년 · 전체 · 직접).

세는 것은 팀역량(`team_skills.overview`)과 같다 — 구조화 · 확정 경험의 역량 태그(사전 이름으로 맞춤) · 보유 기술, 보유 기술은
과제 담당과 역할의 기술도. 기간 없는 경험은 해에 놓을 수 없어 뺀다(팀역량의 해마다 셈과 같음).
* `first` — 팀에 처음 나온 해(기간과 상관없이 전체에서) · `first_people` — 그 해에 가져온 사람(근거의 "처음 나온 해" 를 대신).
* `years[해]` — 그 해에 걸친 경험 · 담당 수(`exp`)와 사람. 기간 + **끝 해의 지난해**(지난해 대비 상태를 화면이 셈).
* `uses` — 기간 안의 근거(경험 · 과제) 줄, 많아야 `USES_MAX` — 글자를 누르면 보인다(근거의 기술 스택 칩 누르기를 대신).
"""
from __future__ import annotations

import sqlite3
from typing import Any

from .. import clock
from .. import schemas as rules
from ..experience import skills as skill_rules
from ..experience import tools as tool_rules
from . import settings as settings_service
from .team_skills import COUNTED, _span, team_people

USES_MAX = 30


def _year(value: Any, name: str) -> int:
    try:
        year = int(str(value))
    except (TypeError, ValueError):
        raise ValueError(f"{name}는 네 자리 해입니다.") from None
    if not 1900 <= year <= 2999:
        raise ValueError(f"{name}는 네 자리 해입니다.")
    return year


def skill_map(conn: sqlite3.Connection, start: str | None = None, end: str | None = None, include_left: bool = False) -> dict[str, Any]:
    from . import experiences as exp

    this_year = clock.today().year
    end_y = _year(end, "끝 해") if end else this_year
    if end_y > this_year:
        end_y = this_year
    start_y = _year(start, "시작 해") if start else None
    if start_y is not None and start_y > end_y:
        raise ValueError("시작 해가 끝 해보다 늦습니다.")

    names = [p["name"] for p in team_people(include_left)]
    skill_dict = settings_service.skill_dictionary()
    tool_dict = settings_service.tool_dictionary()
    tool_table = tool_rules.index(tool_dict)
    layer_of = {item["name"]: item.get("layer") or "" for item in tool_dict}

    # (kind, name) → {group, first, first_people, years: {y: {exp, people:set}}, uses: [(year, use)]}
    items: dict[tuple[str, str], dict[str, Any]] = {}

    def add(kind: str, name: str, group: str, span: tuple[str, str], person: str, use: dict[str, str]) -> None:
        if not name or not span[0]:
            return
        row = items.setdefault((kind, name), {"group": group, "first": "", "first_people": [], "years": {}, "uses": []})
        if not row["first"] or span[0] < row["first"]:
            row["first"], row["first_people"] = span[0], [person]
        elif span[0] == row["first"] and person not in row["first_people"]:
            row["first_people"].append(person)
        first, last = int(span[0]), min(int(span[1] or this_year), this_year)
        for y in range(first, last + 1):
            cell = row["years"].setdefault(str(y), {"exp": 0, "people": set()})
            cell["exp"] += 1
            cell["people"].add(person)
        row["uses"].append((str(last), {"person": person, **use}, first, last))

    def tool_name(raw: str) -> str:
        return tool_table.get(skill_rules.key(raw), " ".join(str(raw).split()))

    for person in names:
        folder = exp.person_dir(person)
        for path in sorted(folder.glob("*.md")) if folder.is_dir() else []:
            try:
                item = exp.read_file_cached(path, shared=True)
            except Exception:  # noqa: BLE001 — 깨진 파일 하나로 맵이 안 열리면 안 된다
                continue
            if item["status"] not in COUNTED:
                continue
            span = _span(item["start"], item["end"], str(this_year))
            use = {"kind": "experience", "id": item["id"], "title": item["title"]}
            for skill in skill_rules.match([s for s in item["skills"] if isinstance(s, dict)], skill_dict):
                add("역량", skill["name"], skill["axis"], span, person, use)
            for raw in item["tools"]:
                name = tool_name(raw)
                add("보유 기술", name, layer_of.get(name, ""), span, person, use)

    placeholders = ",".join("?" * len(names)) or "''"
    for row in conn.execute(
            "SELECT c.name, c.skills, c.from_date, c.to_date, c.current, p.id, p.title, p.start_date, p.due_date, p.completed_at"
            f" FROM project_contribution c JOIN project p ON p.id = c.project_id WHERE c.name IN ({placeholders})", names):
        finish = row["to_date"] or ("" if row["current"] else (row["completed_at"] or row["due_date"] or ""))
        span = _span(row["from_date"] or row["start_date"] or "", finish, str(this_year))
        for name in tool_rules.normalize(rules.split_list(row["skills"]), tool_dict):
            add("보유 기술", name, layer_of.get(name, ""), span, row["name"], {"kind": "project", "id": row["id"], "title": row["title"]})

    min_year = min((row["first"] for row in items.values()), default=str(this_year))
    # 기록이 시작된 해보다 앞은 빈 칸뿐 — 처음 해부터(칸이 넓어져 글자가 덜 붐빈다)
    if start_y is None or start_y < int(min_year):
        start_y = min(int(min_year), end_y)
    keep = {str(y) for y in range(min(start_y, end_y - 1), end_y + 1)}   # 끝 해의 지난해까지 — 지난해 대비

    def out(kind: str) -> list[dict[str, Any]]:
        rows = []
        for (k, name), row in items.items():
            if k != kind or row["first"] > str(end_y):
                continue
            years = {y: {"exp": c["exp"], "people": sorted(c["people"], key=names.index)} for y, c in row["years"].items() if y in keep}
            in_range = [y for y in years if int(y) >= start_y]
            if not in_range and not years.get(str(end_y - 1)):
                continue   # 기간 안에도 지난해에도 없던 것 — 맵에 놓을 자리가 없다
            uses = sorted((u for u in row["uses"] if u[3] >= start_y and u[2] <= end_y), key=lambda u: (-u[3], u[1]["person"], u[1]["title"]))
            rows.append({"kind": kind, "name": name, "group": row["group"], "first": row["first"],
                         "first_people": sorted(row["first_people"], key=names.index), "years": years,
                         "uses": [{**u[1], "year": str(min(u[3], end_y))} for u in uses[:USES_MAX]]})
        rows.sort(key=lambda r: (r["first"], r["name"].lower()))
        return rows

    return {"start": str(start_y), "end": str(end_y), "min_year": min_year, "this_year": str(this_year),
            "skills": out("역량"), "tools": out("보유 기술")}

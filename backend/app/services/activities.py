"""팀원 역량 이력 (TODO 72).

**과제가 아니다.** 교육·세미나·박람회·학회처럼 사람에게 쌓이는 기록이라
과제 폴더 밑에 두지 않고 `vault/people/<이름>/activities/` 에 따로 쌓는다.

세 가지를 사용자가 정했다 (2026-09-06).

1. **기록 단위는 사람.** 한 행사에 세 명이 가면 기록도 세 건이다.
   행사 단위로 묶으면 사람별 이력을 뽑을 때마다 풀어야 한다 — 팀장이 보는 축은 사람이다.
2. **시간·비용은 옵션.** 비워 두는 것이 정상이고, 채운 것만 합계에 들어간다.
3. ~~지나간 이력만. 예정은 담지 않는다.~~ → **예정도 적는다** (TODO 221, 2026-10-27 사용자 — 214 D5 의 "미래 막음" 도 되돌림).
   시작일이 오늘보다 뒤인 기록이 **예정**이다 — 칸을 따로 두지 않고 날짜가 곧 상태다. 그날이 지나면 저절로 이력이 된다.
   그래도 면담 자료는 **쌓인 실적**이어야 하므로, 사람별 요약 · 추이 · 마지막 활동 · 뜸한 사람 · 홈 팀원 표는
   **지나간 것만** 센다(`PAST`). 예정은 "예정 N건" 으로 따로, 홈 [이번 주 할 일] 에 다가오는 일정으로 보인다.
"""
from __future__ import annotations

import re
import sqlite3
from datetime import date as date_cls
from datetime import datetime
from pathlib import Path
from typing import Any

from .. import clock
from .. import schemas as rules
from ..config import ACTIVITY_KIND_KEYS, DEFAULT_ACTIVITY_KIND, get_settings
from ..vault import markdown as md
from ..vault import versions
from ..vault import paths
from . import settings as settings_service

# 앞의 안내 문구는 인용문(>)으로 넣는다. 화면에서 흐리게 보여 실제 내용과 구분되고,
# 사용자는 그 줄을 지우고 쓰면 된다 (과제 개요 서식과 같은 방식).
BODY_TEMPLATE = """## 내용

> 무엇을 듣고 보았는지 — 주요 주제, 인상 깊은 발표 (이 줄을 지우고 작성하세요)

## 적용할 것

> 우리 과제나 공정에 어떻게 쓸 수 있는지
"""

META_ORDER = [
    "person", "date", "end_date", "kind", "title", "host", "place",
    "hours", "cost", "takeaway", "link", "tags", "skills", "tools",
    "author", "created_at", "updated_at",
]

# 한 행사에 여러 명이 갔을 때 이름을 나누는 기호.
#
# **이 함수가 이 화면의 안전장치다.** 나누지 않고 `"권경락,김현우"` 한 덩이로 저장하면
# 그 문자열이 사람 하나로 굳어, 집계에도 명부에도 유령이 하나 생긴다. 실제로 그렇게 됐다.
# 그래서 나누는 일은 **화면이 아니라 여기(서버)에서** 한다 — 화면만 고치면 API 를
# 직접 부르는 길로 같은 사고가 다시 난다.
_PEOPLE_SPLIT = re.compile(r"[,;\n]+")


def split_people(value: object) -> list[str]:
    """`"권경락, 김현우"` → `["권경락", "김현우"]`. 순서를 지키고 중복은 버린다."""
    names: list[str] = []
    for chunk in _PEOPLE_SPLIT.split(str(value or "")):
        name = chunk.strip()
        if name and name not in names:
            names.append(name)
    return names


def now_iso() -> str:
    return clock.now().replace(microsecond=0).isoformat()


def person_dir(name: str) -> Path:
    """사람 폴더. 이름은 슬러그로 다듬지만, **진짜 이름은 front matter 의 `person`** 이다.

    폴더명으로 사람을 되찾지 않는 이유는 하나다 — 이름을 바꿀 때 폴더를 못 옮겨도
    기록이 미아가 되지 않아야 한다.
    """
    settings = get_settings()
    return paths.safe_join(settings.people_dir, paths.slugify(name), "activities")


def normalize_number(value: object, label: str) -> float | None:
    """시간·비용. **비우는 것이 정상이다** — 옵션으로 두기로 했다."""
    # 규칙은 `schemas.finite_number` 한 곳 (TODO 205) — NaN · 무한대도 거절한다
    return rules.finite_number(value, label, maximum=None)


def _clean(value: object) -> str | None:
    text = str(value or "").strip()
    return text or None


COST_MAX = 1e12  # 비용(원) 위쪽 한계 — 1조 원. 이보다 크면 단위를 잘못 적은 것이다 (TODO 214 F14)

# 세는 곳은 지나간 것만 (TODO 221) — 시작일이 오늘 이후인 기록은 예정이다. SQL 의 오늘은 `app_today()` (TODO 220)
PAST = "date <= app_today()"
PLANNED = "date > app_today()"
# 388 — 기록 탭 "예정만" 거르기: 홈 "다가오는 팀원 일정" 과 같은 범위 — **오늘 시작하는 것 · 진행 중인 여러 날 일정**까지.
# 세는 셈(PLANNED · PAST)은 그대로 둔다 — 오늘 가는 교육은 실적으로 세고, 목록에서는 예정 묶음 맨 위에 "오늘" 로 보인다.
UPCOMING_LIST = "(date >= app_today() OR (end_date IS NOT NULL AND end_date != '' AND end_date >= app_today()))"
# 홈 [이번 주 할 일] 에 세우는 범위 (TODO 221 ② · ① — 사용자, 추천안)
UPCOMING_DAYS = 30
MISSED_DAYS = 14


def _validate(data: dict[str, Any], stored: dict[str, Any] | None = None) -> dict[str, Any]:
    # 한 기록은 한 사람의 것이다. 여러 명은 create() 가 사람 수만큼 나눠 부른다.
    people = split_people(data.get("person"))
    if len(people) != 1:
        raise ValueError("누구의 기록인지 골라 주세요.")
    person = rules.plain_name(people[0], "person")  # 경로 기호는 받지 않는다 (TODO 205 ㉞)
    stored = stored or {}
    if person != _clean(stored.get("person")):
        # 새로 적은 이름은 명부와 같은 규칙 — 40자 (TODO 214 F6). 이미 적힌 예전 표기는 그대로 둔다
        person = settings_service.person_name(person)
    title = str(data.get("title") or "").strip()
    if not title:
        raise ValueError("제목을 입력하세요.")
    kind = data.get("kind") or DEFAULT_ACTIVITY_KIND
    if kind not in ACTIVITY_KIND_KEYS:
        raise ValueError(f"알 수 없는 구분: {kind}")
    # 날짜 — 엄격히, 시작은 비우면 오늘 · 끝은 비울 수 있다 (TODO 205)
    start = rules.strict_day(data.get("date"), "date", default=clock.today().isoformat())
    end = rules.strict_day(data.get("end_date"), "end_date")
    if end:
        if end < start:
            raise ValueError("종료일이 시작일보다 빠릅니다.")
        # 하루짜리를 같은 날짜 두 번으로 적어 두면 화면이 "~" 를 괜히 붙인다.
        if end == start:
            end = None
    # 미래 날짜도 받는다 — 예정 (TODO 221 이 214 D5 의 "미래 막음" 을 되돌렸다). 범위는 strict_day 의 2000~2100 그대로
    hours = normalize_number(data.get("hours"), "hours")
    if hours is not None:
        # TODO 214 F14 — 하루 24시간 × 걸친 날수를 넘을 수 없다 (1e300 을 받았다)
        days = (date_cls.fromisoformat(end or start) - date_cls.fromisoformat(start)).days + 1
        if hours > 24 * days:
            raise ValueError(f"시간이 너무 큽니다 — {days}일이면 {24 * days}시간까지입니다 (받은 값: {hours:g}).")
    cost = normalize_number(data.get("cost"), "cost")
    if cost is not None and cost > COST_MAX:
        raise ValueError("비용이 너무 큽니다 (최대 1조 원) — 단위를 확인하세요.")
    return {
        "person": person,
        "title": title,
        "kind": kind,
        "date": start,
        "end_date": end,
        "host": _clean(data.get("host")),
        "place": _clean(data.get("place")),
        "hours": hours,
        "cost": cost,
        "takeaway": _clean(data.get("takeaway")),
        "link": _clean(data.get("link")),
        "tags": rules.split_list(data.get("tags")),  # 담당자와 같은 쉼표 규칙 (TODO 205)
        # 관련 역량 (TODO 292 E) — 사전의 이름으로 맞춰 둔다(같은 말 · 대소문자). 사전에 없으면 적은 그대로
        "skills": _skill_names(data.get("skills")),
        # 310 D — 배운 보유 기술(도구). 보유 기술 사전 이름으로 맞춘다. 기술 스택에는 세지 않는다(배운 것 ≠ 쓴 것)
        "tools": _tool_names(data.get("tools")),
    }


def _skill_names(value: object) -> list[str]:
    from ..experience import skills as skill_rules

    index = skill_rules.index(settings_service.skill_dictionary())
    out: list[str] = []
    for raw in rules.split_list(value)[:10]:
        name = index.get(skill_rules.key(raw), ("", raw))[1]
        if name not in out:
            out.append(name)
    return out


def _tool_names(value: object) -> list[str]:
    from ..experience import tools as tool_rules

    return tool_rules.normalize(rules.split_list(value)[:10], settings_service.tool_dictionary())


def warnings(people: list[str]) -> list[str]:
    """막지 않는 안내 — 명부에 없는 이름 (TODO 214 D6). 떠난 사람은 알리지 않는다 — 지난 이력이라 그때는 있던 사람이다(D7)."""
    return settings_service.roster_warnings(people, departed=False)


def file_path(conn: sqlite3.Connection, activity_id: int) -> Path:
    row = conn.execute("SELECT rel_path FROM activity WHERE id = ?", (activity_id,)).fetchone()
    if row is None:
        raise KeyError(activity_id)
    return paths.safe_join(get_settings().vault_dir, row["rel_path"])


def create(conn: sqlite3.Connection, data: dict[str, Any]) -> list[int]:
    """기록을 만든다. **여러 명이면 사람 수만큼 만든다.**

    "권경락, 김현우" 처럼 적어도 기록은 두 건이 된다 — 기록 단위가 사람이기 때문이다.
    한 덩이로 저장하면 집계에 `"권경락,김현우"` 라는 없는 사람이 생긴다 (TODO 74).
    """
    people = split_people(data.get("person"))
    if not people:
        raise ValueError("누구의 기록인지 골라 주세요.")
    return [_create_one(conn, {**data, "person": name}) for name in people]


def _create_one(conn: sqlite3.Connection, data: dict[str, Any]) -> int:
    from ..vault.indexer import index_person_file

    fields = _validate(data)
    directory = person_dir(fields["person"])
    directory.mkdir(parents=True, exist_ok=True)

    stamp = now_iso()
    meta = {
        **fields,
        "author": settings_service.current_author(data.get("author")) or None,
        "created_at": stamp,
        "updated_at": stamp,
    }
    target = paths.unique_path(
        directory, f"{fields['date']}-{paths.slugify(fields['title'])}", ".md"
    )
    md.save(target, md.MarkdownDoc(meta, data.get("body") or BODY_TEMPLATE))
    # 명부에 자동으로 넣지 않는다 (TODO 214 D6) — 오타가 명부에 굳었다. 화면이 "명부에 없는 이름 — 추가할까요?" 를 묻는다.
    index_person_file(conn, "activity", target)  # 377 — 이 파일만
    conn.commit()
    rel = target.relative_to(get_settings().vault_dir).as_posix()
    row = conn.execute("SELECT id FROM activity WHERE rel_path = ?", (rel,)).fetchone()
    return row["id"]


# 391 — 같은 행사(날짜 · 종료일 · 구분 · 제목이 같은 기록, 85)는 사람마다 한 건이지만 **행사 정보는 하나**다.
# 한 사람 것을 고칠 때 이 칸들은 같은 행사의 다른 기록에도 함께 적는다(화면의 "함께 적용", 기본 켬).
# 사람마다 다른 것 — 누구 · 얻은 것 한 줄 · 비용(사람마다 낸 돈) · 본문(내용 · 적용할 것)은 그 사람 것만.
EVENT_FIELDS = ("date", "end_date", "kind", "title", "host", "place", "hours", "link", "skills", "tools")


def siblings(conn: sqlite3.Connection, activity_id: int) -> list[int]:
    """같은 행사의 다른 기록 번호."""
    row = conn.execute("SELECT * FROM activity WHERE id = ?", (activity_id,)).fetchone()
    if row is None:
        return []
    key = event_key(row)
    return [r["id"] for r in conn.execute(
        "SELECT * FROM activity WHERE date = ? AND kind = ? AND id <> ?", (row["date"], row["kind"], activity_id))
        if event_key(r) == key]


def update_event(conn: sqlite3.Connection, activity_id: int, updates: dict[str, Any]) -> list[int]:
    """391 — 이 기록을 고치고, 행사 칸(`EVENT_FIELDS`)은 같은 행사의 다른 기록에도. 함께 고친 번호를 돌려준다."""
    others = siblings(conn, activity_id)          # 고치기 **전**의 행사 열쇠로 찾는다(제목 · 날짜를 바꿔도 같은 묶음)
    update(conn, activity_id, updates)
    shared = {k: v for k, v in updates.items() if k in EVENT_FIELDS}
    done = []
    if shared:
        for other in others:
            try:
                update(conn, other, shared)
                done.append(other)
            except KeyError:
                continue
    return done


def update(conn: sqlite3.Connection, activity_id: int, updates: dict[str, Any]) -> None:
    from ..vault.indexer import index_person_file

    # 고칠 때는 한 명만 받는다. 여기서 나눠 새 기록을 만들어 주면 "고쳤는데 늘어났다"가 된다.
    if "person" in updates and len(split_people(updates["person"])) > 1:
        raise ValueError(
            "한 기록은 한 사람의 것입니다. 여러 명은 [기록 추가]에서 한 번에 넣으세요."
        )
    path = file_path(conn, activity_id)
    doc = md.load(path)
    merged = {**doc.meta, **{k: v for k, v in updates.items() if k != "body"}}
    fields = _validate(merged, doc.meta)

    meta = md.merge_meta(doc.meta, fields)
    meta["updated_at"] = now_iso()
    body = updates.get("body")
    md.save(path, md.MarkdownDoc(meta, doc.body if body is None else body))

    # 사람이나 날짜·제목이 바뀌면 파일이 있어야 할 자리도 바뀐다.
    directory = person_dir(fields["person"])
    directory.mkdir(parents=True, exist_ok=True)
    wanted = f"{fields['date']}-{paths.slugify(fields['title'])}.md"
    if path.parent != directory or path.name != wanted:
        target = directory / wanted
        if target.exists() and target != path:
            target = paths.unique_path(directory, target.stem, ".md")
        paths.move(path, target)
        versions.follow(path, target)  # 이전 버전도 따라온다 (TODO 142)
        from . import activity_files

        activity_files.follow(path, target)  # 386 — 첨부 폴더도 따라온다
        # 350 — 색인의 번호를 새 자리로 옮겨 둔다(번호가 그대로). 전에는 이름이 바뀌면 새 번호가 붙어,
        # 같은 기록을 열어 둔 다른 창의 저장이 "기록을 찾을 수 없습니다" 가 됐다
        conn.execute("UPDATE activity SET rel_path = ? WHERE id = ?",
                     (target.relative_to(get_settings().vault_dir).as_posix(), activity_id))
        path = target

    index_person_file(conn, "activity", path)  # 377 — 이 파일만
    conn.commit()


def delete(conn: sqlite3.Connection, activity_id: int) -> None:
    """지우지 않고 .trash/ 로 옮긴다 (과제·진행일지와 같은 방식)."""
    from . import trash as trash_service

    settings = get_settings()
    path = file_path(conn, activity_id)
    row = conn.execute(
        "SELECT person, date, title FROM activity WHERE id = ?", (activity_id,)
    ).fetchone()
    settings.trash_dir.mkdir(parents=True, exist_ok=True)
    target = paths.unique_path(
        settings.trash_dir, f"{path.stem}-{datetime.now():%Y%m%d%H%M%S}", ".md"
    )
    paths.move(path, target)
    trash_service.record(
        "activity",
        label=f"{row['person']} · {row['date']} {row['title']}" if row else path.stem,
        moved_to=target,
        origin=path,
        project_id=None,
    )
    from . import activity_files

    activity_files.trash_with(path, target.name)  # 386 — 첨부도 함께(기록을 되돌리면 함께 돌아온다)
    conn.execute("DELETE FROM activity WHERE id = ?", (activity_id,))  # 377 — 폴더 전체를 다시 읽지 않는다
    conn.commit()


# ── 읽기 ──────────────────────────────────────────────────────────────

def event_key(row) -> str:
    """같은 행사를 가리키는 열쇠 (TODO 85).

    한 교육에 세 명이 가면 **기록도 세 건**이다 (TODO 74 — 그래야 사람별 집계에서
    빠지는 사람이 없다). 다만 그 셋은 *행사 하나*이므로, 팀장이 "올해 교육을 몇 번
    보냈나" 라고 물으면 답은 3이 아니라 1이다. 날짜·구분·제목이 같으면 한 행사로 본다.
    """
    return "|".join(
        [row["date"], row["end_date"] or "", row["kind"], (row["title"] or "").strip()]
    )


def _row(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        # 화면이 같은 행사를 접어 보여 줄 때 쓴다.
        "event_key": event_key(row),
        "person": row["person"],
        "date": row["date"],
        "end_date": row["end_date"],
        "kind": row["kind"],
        "title": row["title"],
        "host": row["host"],
        "place": row["place"],
        "hours": row["hours"],
        "cost": row["cost"],
        "takeaway": row["takeaway"],
        "link": row["link"],
        "body": row["body"],
        "author": row["author"],
        "updated_at": row["updated_at"],
        # 예정 (TODO 221) — 시작일이 오늘보다 뒤. 화면이 딱지를 붙이고 흐리게 둔다
        "planned": row["date"] > clock.today().isoformat(),
        # 388 — 오늘 시작 · 진행 중까지(목록의 예정 묶음 · "예정만" 거르기). 세는 셈은 `planned`
        "upcoming": row["date"] >= clock.today().isoformat()
        or bool(row["end_date"] and row["end_date"] >= clock.today().isoformat()),
        "tags": [],
        "skills": rules.split_list(row["skills"]) if "skills" in row.keys() else [],
        "tools": rules.split_list(row["tools"]) if "tools" in row.keys() else [],
        # 386 — 첨부(기록 파일 옆 assets/<기록 이름>/)
        "files": _files(row),
    }


def _files(row: sqlite3.Row) -> list[dict]:
    from . import activity_files

    if "rel_path" not in row.keys() or not row["rel_path"]:
        return []
    try:
        return activity_files.list_for_path(row["id"], paths.safe_join(get_settings().vault_dir, row["rel_path"]))
    except (OSError, ValueError):
        return []


def listing(
    conn: sqlite3.Connection,
    person: str | None = None,
    kind: str | None = None,
    year: str | None = None,
    q: str | None = None,
    when: str | None = None,
) -> list[dict]:
    sql = "SELECT * FROM activity WHERE 1=1"
    params: list = []
    if when == "planned":
        sql += f" AND {UPCOMING_LIST}"   # 388 — 오늘 · 진행 중 포함
    elif when == "past":
        sql += f" AND {PAST}"
    if person:
        sql += " AND person = ?"
        params.append(person)
    if kind:
        sql += " AND kind = ?"
        params.append(kind)
    if year:
        sql += " AND SUBSTR(date, 1, 4) = ?"
        params.append(year)
    if q:
        # 몇 백 건 규모라 LIKE 로 충분하다. 전문 검색 색인까지 끌어들이지 않는다.
        sql += " AND (title LIKE ? OR host LIKE ? OR place LIKE ? OR takeaway LIKE ? OR body LIKE ?)"
        params.extend([f"%{q}%"] * 5)
    sql += " ORDER BY date DESC, id DESC"
    return [_row(conn, row) for row in conn.execute(sql, params)]


def years(conn: sqlite3.Connection) -> list[str]:
    return [
        row["y"]
        for row in conn.execute(
            "SELECT DISTINCT SUBSTR(date, 1, 4) AS y FROM activity ORDER BY y DESC"
        )
    ]


# 면담에서 "요즘 뜸하네요" 라고 말할 수 있는 경계. 반년이다.
QUIET_DAYS = 180
# 추이 막대에 세우는 해의 수
TREND_YEARS = 4


def summary(conn: sqlite3.Connection, year: str | None = None) -> dict:
    """사람별 요약. **면담 자료로 쓰는 것이 목적**이라 공백까지 함께 낸다."""
    today = clock.today()
    available = years(conn)
    trend_years = available[:TREND_YEARS][::-1]

    # 명부에 있는 사람은 기록이 없어도 줄을 세운다 — 면담 대상이 빠지면 안 된다.
    names: list[str] = list(settings_service.known_names())
    # 명부에 없는 이름도 기록이 있으면 줄을 세운다 — 면담만 있는 사람까지 (TODO 214 D6: 면담 · 역량이 명부에 자동으로 넣지 않는다)
    for row in conn.execute("SELECT person FROM activity UNION SELECT person FROM meeting ORDER BY person"):
        if row["person"] and row["person"] not in names:
            names.append(row["person"])

    # 303 — 사람이 아닌 자리 이름(TBD · 미정 · 공석 …)은 팀원역량 어느 탭에도 세우지 않는다(연말카드 · 팀역량과 같은 목록 — 288)
    from .yearcards import is_placeholder

    names = [name for name in names if not is_placeholder(name)]
    # 떠난 사람 (TODO 122 · 194) — 줄은 남기되(이력은 사실) 면담 대상에는 세우지 않는다
    left_by = {person["name"]: person for person in settings_service.left_people()}
    people = []
    for name in names:
        left = left_by.get(name)
        year_clause = " AND SUBSTR(date, 1, 4) = ?" if year else ""
        clause = f" AND {PAST}{year_clause}"
        params = [name, year] if year else [name]
        planned = conn.execute(
            f"SELECT COUNT(*) AS n FROM activity WHERE person = ? AND {PLANNED}{year_clause}", params
        ).fetchone()["n"]
        row = conn.execute(
            "SELECT COUNT(*) AS n, COALESCE(SUM(hours), 0) AS hours,"
            "       COALESCE(SUM(cost), 0) AS cost,"
            "       SUM(CASE WHEN hours IS NOT NULL THEN 1 ELSE 0 END) AS with_hours,"
            "       SUM(CASE WHEN cost IS NOT NULL THEN 1 ELSE 0 END) AS with_cost"
            f" FROM activity WHERE person = ?{clause}",
            params,
        ).fetchone()
        by_kind = {
            r["kind"]: r["n"]
            for r in conn.execute(
                f"SELECT kind, COUNT(*) AS n FROM activity WHERE person = ?{clause} GROUP BY kind",
                params,
            )
        }
        trend = {
            r["y"]: r["n"]
            for r in conn.execute(
                "SELECT SUBSTR(date, 1, 4) AS y, COUNT(*) AS n FROM activity"
                f" WHERE person = ? AND {PAST} GROUP BY y",
                (name,),
            )
        }
        last = conn.execute(
            f"SELECT MAX(date) AS d FROM activity WHERE person = ? AND {PAST}", (name,)
        ).fetchone()["d"]
        days_since = None
        if last:
            try:
                days_since = (today - date_cls.fromisoformat(last)).days
            except ValueError:
                days_since = None
        people.append(
            {
                "name": name,
                "count": row["n"],
                # 예정 (TODO 221) — 위의 건수 · 시간 · 비용에는 들지 않는다
                "planned": planned,
                "hours": round(row["hours"] or 0, 1),
                "cost": round(row["cost"] or 0),
                # 옵션 칸이라 "합계가 몇 건에서 나온 값인가"를 함께 준다.
                # 그러지 않으면 채운 사람만 비용이 큰 것처럼 보인다.
                "with_hours": row["with_hours"] or 0,
                "with_cost": row["with_cost"] or 0,
                "by_kind": by_kind,
                "trend": {y: trend.get(y, 0) for y in trend_years},
                "last_date": last,
                "days_since": days_since,
                # 면담에서 가장 먼저 꺼낼 줄 — 그 해에 아무것도 없거나 오래 뜸한 사람. 떠난 사람은 아니다 (194)
                "quiet": not left and (row["n"] == 0 or (days_since is not None and days_since >= QUIET_DAYS)),
                "left": bool(left),
                "left_on": left["left_on"] if left else None,
                "left_reason": (left.get("left_reason") or "") if left else "",
            }
        )
    # 면담 (TODO 182) — 역량 이력과 **따로 센다**. 사람 줄에 붙이기만 하고 "quiet"(역량이 뜸함)와 섞지 않는다.
    from . import meetings as meetings_service

    met = meetings_service.by_person(conn, year)
    blank = {"meetings": 0, "last_meeting": None, "meeting_days_since": None, "open_followups": 0,
             "next_meeting": None, "meeting_due": False}
    leader = settings_service.leader_name()
    for item in people:
        # 팀장 (TODO 235 ③④) — 딱지를 붙이고, 면담 대상(먼저 볼 사람 · 면담 칸)에서 뺀다. 역량 숫자는 그대로 센다
        item["leader"] = item["name"] == leader
        if item["leader"]:
            item["quiet"] = False
            item.update(blank)
            continue
        info = met.get(item["name"], blank)
        if item["left"]:
            # 떠난 사람과는 더 면담하지 않는다 — 지난 면담은 남기되 "때가 지났다" 로 세우지 않는다 (194)
            info = {**info, "meeting_due": False, "next_meeting": None}
        # 한 번도 면담하지 않은 사람은 "때가 지났다" 로 세우지 않는다 — 기능을 처음 켠 날 팀 전원이 서면 쓸모가 없다.
        # 표의 "마지막 면담" 칸이 "기록 없음" 으로 알린다.
        item.update(info)
    people.sort(key=lambda item: (-item["count"], item["name"]))

    year_clause = " AND SUBSTR(date, 1, 4) = ?" if year else ""
    clause = f" WHERE {PAST}{year_clause}"
    params = [year] if year else []
    team_planned = conn.execute(
        f"SELECT COUNT(*) AS n FROM activity WHERE {PLANNED}{year_clause}", params
    ).fetchone()["n"]
    team = conn.execute(
        "SELECT COUNT(*) AS n, COALESCE(SUM(hours), 0) AS hours, COALESCE(SUM(cost), 0) AS cost,"
        "       COUNT(DISTINCT person) AS people,"
        # 기록 수는 **참여 연인원**이다. 행사 수를 함께 내지 않으면 화면의 "기록 11건"이
        # "올해 교육을 열한 번 보냈다"로 읽힌다 (TODO 85).
        "       COUNT(DISTINCT date || '|' || COALESCE(end_date, '') || '|' || kind"
        "                     || '|' || TRIM(title)) AS events"
        f" FROM activity{clause}",
        params,
    ).fetchone()

    return {
        "year": year,
        "years": available,
        "trend_years": trend_years,
        "quiet_days": QUIET_DAYS,
        "meeting_cycle_days": settings_service.meeting_cycle_days(),
        "team": {
            "count": team["n"],
            "events": team["events"],
            "hours": round(team["hours"] or 0, 1),
            "cost": round(team["cost"] or 0),
            "people": team["people"],
            "planned": team_planned,
        },
        "people": people,
    }


def _brief(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "person": row["person"],
        "date": row["date"],
        "end_date": row["end_date"],
        "kind": row["kind"],
        "title": row["title"],
        "place": row["place"],
    }


def upcoming(conn: sqlite3.Connection, days: int = UPCOMING_DAYS) -> dict:
    """앞으로 `days` 일 안의 예정 — 홈 [이번 주 할 일] 의 "다가오는 팀원 일정" (TODO 221).

    오늘 시작하는 것도 넣는다(오늘 가는 교육). 그 뒤의 것은 세기만 한다.
    **이미 시작해 아직 끝나지 않은 여러 날 일정**도 넣는다(TODO 226 ③ — 사흘짜리 교육의 둘째 날이 어디에도 안 보였다).
    줄마다 남은 날(`days_left`, 오늘이면 0)과 진행 중인가(`ongoing`)를 싣는다 — 화면이 `D-3` · "오늘" · "진행 중" 띠지를 붙인다.
    오늘은 `clock`(219)의 오늘이라 화면의 셈과 어긋나지 않는다.
    """
    today = clock.today()
    soon = f"date >= app_today() AND date <= DATE(app_today(), '+{int(days)} day')"
    ongoing = "date < app_today() AND end_date IS NOT NULL AND end_date >= app_today()"
    rows = conn.execute(
        f"SELECT * FROM activity WHERE ({soon}) OR ({ongoing}) ORDER BY date, person, id"
    ).fetchall()
    # 323 — 떠난 사람(전배 · 퇴사)의 남은 예정은 팀 일정이 아니다
    gone = _gone()
    later = sum(1 for row in conn.execute(
        f"SELECT person FROM activity WHERE date > DATE(app_today(), '+{int(days)} day')"
    ).fetchall() if row["person"] not in gone)
    # 391 — 같은 행사(85)는 한 줄로: 여러 명이 가면 이름을 나란히(`people`). 전에는 사람 수만큼 줄이 섰다
    items: list[dict] = []
    by_key: dict[str, dict] = {}
    for row in rows:
        if row["person"] in gone:
            continue
        key = event_key(row)
        if key in by_key:
            by_key[key]["people"].append(row["person"])
            by_key[key]["ids"].append(row["id"])
            continue
        left = (date_cls.fromisoformat(row["date"]) - today).days
        item = _brief(row) | {"days_left": max(left, 0), "ongoing": left < 0, "people": [row["person"]], "ids": [row["id"]],
                              "event_key": key}
        by_key[key] = item
        items.append(item)
    later_events = {event_key(row) for row in conn.execute(
        f"SELECT * FROM activity WHERE date > DATE(app_today(), '+{int(days)} day')").fetchall() if row["person"] not in gone}
    return {"days": days, "items": items, "later": len(later_events), "later_records": later}


def missed_plans(conn: sqlite3.Connection, days: int = MISSED_DAYS) -> list[dict]:
    """예정으로 적었는데 날짜가 지나고도 손대지 않은 기록 — 홈의 "지난 예정 확인" (TODO 221 ①).

    칸을 따로 두지 않는다. **만든 날 < 시작일**(예정으로 적었다) 이고 **고친 날 < 시작일**(그날 이후 손대지 않았다),
    끝난 날(종료일, 없으면 시작일)이 어제부터 `days` 일 안이면 세운다. 다녀왔으면 소감 · 시간을 채우고(고친 날이 바뀐다),
    안 갔으면 지우면 된다. `days` 일이 지나면 저절로 내려간다.
    """
    finished = "COALESCE(end_date, date)"
    rows = conn.execute(
        "SELECT * FROM activity"
        f" WHERE {finished} < app_today() AND {finished} >= DATE(app_today(), '-{int(days)} day')"
        "   AND COALESCE(plan_checked, '') = ''"
        "   AND SUBSTR(COALESCE(created_at, ''), 1, 10) < date"
        "   AND SUBSTR(COALESCE(updated_at, created_at, ''), 1, 10) < date"
        f" ORDER BY {finished} DESC, person, id"
    ).fetchall()
    gone = _gone()   # 323 — 떠난 사람에게 "다녀왔나" 를 묻지 않는다
    return [_brief(row) for row in rows if row["person"] not in gone]


def _gone() -> set[str]:
    """떠난 날이 오늘이거나 지난 사람 (TODO 323 — 앞날은 떠날 예정이라 아직 지금 사람)."""
    from . import settings as settings_service

    return {person["name"] for person in settings_service.left_people()}


def check_plan(conn: sqlite3.Connection, activity_id: int) -> str:
    """지난 예정을 "다녀왔다" 로 확인한다 — 홈의 [다녀옴] (TODO 231).

    머리 정보에 확인한 날(`plan_checked`)만 적는다. 다른 칸은 건드리지 않고 입력 규칙도 다시 거치지 않는다 —
    확인 한 번에 예전 기록의 다른 값이 거절되면 안 된다. 홈의 "지난 예정 확인" 에서 곧바로 내려가고, 기록은 이력으로 남는다.
    안 간 것은 [안 감 — 지우기] 가 지금의 삭제(`delete`)로 보관함에 보낸다. 확인한 날을 돌려준다.
    """
    from ..vault.indexer import index_person_file

    path = file_path(conn, activity_id)
    doc = md.load(path)
    day = clock.today().isoformat()
    doc.meta = md.merge_meta(doc.meta, {"plan_checked": day})
    md.save(path, doc)
    index_person_file(conn, "activity", path)  # 377
    conn.commit()
    return day


__all__ = [
    "create", "update", "delete", "listing", "summary", "years", "upcoming", "missed_plans", "check_plan",
    "event_key", "BODY_TEMPLATE",
]

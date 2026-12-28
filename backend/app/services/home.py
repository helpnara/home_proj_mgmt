"""홈(첫 화면) 집계 (TODO 56 · ROADMAP R1).

대시보드가 **"지금 무엇을 봐야 하는가"** 라면, 홈은 **"우리 가족이 올해 무엇을 했는가"** 다.
목적이 다르므로 한 함수에 담지 않는다 — 대시보드는 지표를 늘리지 않기로 한 자리다.

**연도 기준이 둘이라는 점을 기억한다.**

| 무엇 | 기준 | 왜 |
|---|---|---|
| 일의 수 · 상태 | **수행기간이 그 해와 겹치는 일**(TODO 181, `period`) — 다년도 일은 해마다 하나씩 | 대시보드·목록과 같은 기준이어야 수가 어긋나지 않는다 (DESIGN 5.8) |
| 금액 | **끝나는 해**(완료년도, 아니면 마감년도) — 기대 · 실증을 같은 해에 | 해마다 겹쳐 세지 않게. 계획 대비 실적을 그 해에 맞춰 본다 (181) |
| 신규 | **일 번호 앞 네 자리**(착수년도) | 그 해에 새로 시작한 일 (181) |
| 정리 횟수 | **정리일(`report_date`)의 연도** | "올해 몇 번 정리했나"는 정리한 날로 세는 것이 자연스럽다 |

둘을 억지로 하나로 맞추면 어느 한쪽이 이상해진다. 대신 **화면이 이 사실을 글자로 밝힌다.**

**정리 횟수는 확정된 정리만 센다.** 초안은 아직 정리한 것이 아니다.

**담당자별 수의 합은 가족 합계보다 클 수 있다.** 한 일에 담당자가 여럿이면 양쪽에 잡힌다.
금액에서 특히 위험해서(사람별로 더하면 가족 합계를 넘는다) 가족 합계는 **일 기준**으로
따로 내고, 화면은 사람별 표에 "담당 중복 포함" 이라고 적는다.
"""
from __future__ import annotations

import sqlite3
from datetime import date as date_cls

from .. import clock
from ..config import CLASSIFICATION_KEYS, FINISHED_STATUSES, STATUS_KEYS, STATUSES
from . import period as period_service
from . import reports as reports_service
from . import settings as settings_service

# "오래 방치된 일" 로 보여 줄 수. 셋을 넘으면 목록이지 요약이 아니다.
STALE_LIMIT = 3

_DONE = "done"


def _by_status(rows: list[sqlite3.Row], key: str) -> dict[str, dict[str, int]]:
    """`[{key, status, n}, …]` → `{key: {status: n}}`.

    구성원별과 속성별이 **같은 함수를 쓴다.** 따로 짜면 언젠가 한쪽만 고치게 되고,
    같은 화면의 두 표가 다르게 세기 시작한다 (TODO 75).
    """
    out: dict[str, dict[str, int]] = {}
    for row in rows:
        out.setdefault(row[key], {})[row["status"]] = row["n"]
    return out


def _full(counts: dict[str, int] | None) -> dict[str, int]:
    """상태 여섯 칸을 모두 채운다. **0 이라고 빼지 않는다.**

    이 표들은 줄끼리 세로로 견주는 자리라, 칸이 줄마다 달라지면 비교가 안 된다.
    (대시보드는 반대로 0인 칩을 보내지 않는다 — 거기서는 누를 것 없는 칩이 늘 뿐이다)
    """
    counts = counts or {}
    return {key: counts.get(key, 0) for key in STATUS_KEYS}


def _year_clause(year: str | None, alias: str = "p") -> tuple[str, list]:
    """일 연도 조건 — 수행기간이 그 해와 겹치는 일 (TODO 181, `period` 하나가 정한다)."""
    return period_service.overlap(year, alias)


def years(conn: sqlite3.Connection) -> list[str]:
    """고를 수 있는 해 — 수행기간이 걸친 해 전부. 최근 것부터 (TODO 181)."""
    return period_service.years(conn)


def _team(conn: sqlite3.Connection, year: str | None, period: str | None = None) -> dict:
    # 그 해의 일 · 그 해의 상태 · 그 해에 세는 금액 (TODO 181)
    source, params = period_service.scope(year)
    row = conn.execute(
        "SELECT COUNT(*) AS total,"
        f"       SUM(CASE WHEN y_status = '{_DONE}' THEN 1 ELSE 0 END) AS done,"
        "       SUM(CASE WHEN y_status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,"
        "       SUM(y_new) AS new_count,"
        "       COALESCE(SUM(y_ee), 0) AS effect_expected,"
        "       COALESCE(SUM(y_ev), 0) AS effect_verified,"
        "       SUM(CASE WHEN COALESCE(y_ee, 0) > 0 THEN 1 ELSE 0 END) AS ee_n,"
        "       SUM(CASE WHEN COALESCE(y_ev, 0) > 0 THEN 1 ELSE 0 END) AS ev_n,"
        # 실증 합계 가운데 진행 중인 일의 중간 결산 (TODO 217) — 완료 결산과 섞여도 얼마가 중간 값인지 읽히게
        f"       COALESCE(SUM(CASE WHEN y_status <> '{_DONE}' THEN y_ev END), 0) AS ev_interim,"
        f"       SUM(CASE WHEN y_status <> '{_DONE}' AND COALESCE(y_ev, 0) > 0 THEN 1 ELSE 0 END) AS ev_interim_n,"
        # 완료했는데 쓴 돈을 안 적은 일 (TODO 106-C). 홈이 세어 두어야 연말에 빈칸을 만난다.
        # **예산 관리 안 함은 뺀다** (TODO 125) — 금액으로 재지 않는 일이 여기 계속
        # 남으면 숫자가 줄지 않고, 줄지 않는 경고는 곧 안 보게 된다.
        f"       SUM(CASE WHEN y_status = '{_DONE}' AND no_effect = 0"
        "             AND COALESCE(effect_verified, 0) <= 0 THEN 1 ELSE 0 END) AS done_unverified,"
        # 금액으로 관리하는 일의 수 — 분모를 "전체" 라고 적으면 비대상까지 센 것처럼 읽힌다.
        "       SUM(CASE WHEN no_effect = 0 THEN 1 ELSE 0 END) AS managed_n"
        f" FROM {source}",
        params,
    ).fetchone()
    # 346 — 기한 준수율: 그 해에 끝낸 일 중 마감이 있던 것, 그중 **처음 마감일**까지 끝낸 것(마감을 미뤘어도 처음 것으로)
    year_clause = " AND SUBSTR(completed_at, 1, 4) = ?" if year else ""
    due_row = conn.execute(
        "SELECT COUNT(*) AS n, SUM(CASE WHEN completed_at <= COALESCE(due_date_original, due_date) THEN 1 ELSE 0 END) AS ok,"
        "       SUM(CASE WHEN due_date_original IS NOT NULL THEN 1 ELSE 0 END) AS moved"
        f" FROM project WHERE status = '{_DONE}' AND completed_at IS NOT NULL"
        f"   AND COALESCE(due_date_original, due_date) IS NOT NULL{year_clause}",
        (year,) if year else (),
    ).fetchone()
    return {
        "on_time": {"done_with_due": due_row["n"] or 0, "on_time": due_row["ok"] or 0, "moved": due_row["moved"] or 0},
        "total": row["total"] or 0,
        "done": row["done"] or 0,
        "in_progress": row["in_progress"] or 0,
        # 그 해에 새로 착수한 일 — 번호의 연도 (TODO 181). 연도를 고르지 않으면 0.
        "new": row["new_count"] or 0,
        "effect_expected": round(row["effect_expected"] or 0, 2),
        "effect_verified": round(row["effect_verified"] or 0, 2),
        # 금액에는 **분모를 함께 보낸다** (TODO 86). 기대와 실증을 화살표로 잇기만 하면
        # "42.9 중 10.5 달성 = 24%" 로 읽히는데, 실증은 끝난 일에서만 나오므로 그 비율은
        # 성립하지 않는다. 몇 건에서 나온 값인지 밝히면 오해가 생기지 않는다.
        "effect_expected_projects": row["ee_n"] or 0,
        "effect_verified_projects": row["ev_n"] or 0,
        # 그중 진행중(그 해의 상태) 일의 중간 결산 — 금액과 건수 (TODO 217)
        "effect_verified_interim": round(row["ev_interim"] or 0, 2),
        "effect_verified_interim_projects": row["ev_interim_n"] or 0,
        "done_unverified": row["done_unverified"] or 0,
        # 금액으로 관리하는 일의 수 (TODO 125). total 과 같으면 비대상이 없다는 뜻이다.
        "effect_managed": row["managed_n"] or 0,
        "reports": _report_count(conn, year, period=period),
        # 완료일 기준 (TODO 104). 위의 done 은 **번호의 연도**로 세어, 지난해 시작해 올해
        # 끝낸 일이 올해 성과에 잡히지 않는다. 어느 쪽이 "성과" 인지는 사용자가 정할
        # 일이라 둘을 나란히 준다. 연도가 없으면(전체) 완료일이 적힌 것 전부.
        "done_in_year": _done_in_year(conn, year, period),
    }


def _done_in_year(conn: sqlite3.Connection, year: str | None, period: str | None = None) -> int:
    sql = "SELECT COUNT(*) AS n FROM project WHERE completed_at IS NOT NULL AND status = ?"
    params: list = [_DONE]
    clause, more = _date_clause("completed_at", year, period)
    sql += clause
    params.extend(more)
    return conn.execute(sql, params).fetchone()["n"]


# ── 기간 (TODO 110) ────────────────────────────────────────────────────────
#
# 분기 실적·상반기 정리는 연도로 안 된다. 다만 **자를 수 있는 것만 자른다** — 정리 횟수
# (정리일)·끝낸 일(완료일)·역량 이력(활동일)처럼 날짜가 있는 수치다. 일의 수·금액은
# 번호의 연도에 매여 있어 분기로 나눌 수 없고, 화면이 그 사실을 적는다.

PERIODS = {
    "H1": ("01-01", "06-30"),
    "H2": ("07-01", "12-31"),
    "Q1": ("01-01", "03-31"),
    "Q2": ("04-01", "06-30"),
    "Q3": ("07-01", "09-30"),
    "Q4": ("10-01", "12-31"),
    # 가정용 TODO 19 — 달. 날짜는 글자로 견주므로 끝을 31일로 둬도 그 달 안만 잡힌다(2월 · 30일 달도)
    **{f"M{m:02d}": (f"{m:02d}-01", f"{m:02d}-31") for m in range(1, 13)},
}


def _date_range(year: str | None, period: str | None) -> tuple[str, str] | None:
    """연도와 기간을 날짜 구간으로. 연도가 없으면 기간도 없다 — 어느 해의 1분기인지 모른다."""
    if not year:
        return None
    if period in PERIODS:
        start, end = PERIODS[period]
        return f"{year}-{start}", f"{year}-{end}"
    return f"{year}-01-01", f"{year}-12-31"


def _date_clause(column: str, year: str | None, period: str | None) -> tuple[str, list]:
    span = _date_range(year, period)
    if span is None:
        return "", []
    return f" AND {column} BETWEEN ? AND ?", list(span)


def _report_count(
    conn: sqlite3.Connection, year: str | None, owner: str | None = None, period: str | None = None
) -> int:
    """확정된 정리의 수. 연도는 **정리일** 기준이다. 기간을 주면 그 안만 (TODO 110)."""
    sql = "SELECT COUNT(*) AS n FROM report r WHERE r.frozen_at IS NOT NULL"
    clause, params = _date_clause("r.report_date", year, period)
    sql += clause
    if owner is not None:
        sql += " AND EXISTS (SELECT 1 FROM project_owner po WHERE po.project_id = r.project_id AND po.name = ?)"
        params.append(owner)
    return conn.execute(sql, params).fetchone()["n"]


def _members(conn: sqlite3.Connection, year: str | None, period: str | None = None) -> list[dict]:
    """구성원별 성과. 사용자가 정한 네 가지 — 담당 건수 · 완료 · 금액 · 정리 횟수."""
    source, params = period_service.scope(year)
    rows = conn.execute(
        "SELECT po.name AS name, COUNT(*) AS total,"
        "       COALESCE(SUM(p.y_ee), 0) AS effect_expected,"
        "       COALESCE(SUM(p.y_ev), 0) AS effect_verified"
        f" FROM project_owner po JOIN {source} ON p.id = po.project_id"
        " GROUP BY po.name",
        params,
    ).fetchall()
    statuses = _by_status(
        conn.execute(
            "SELECT po.name AS name, p.y_status AS status, COUNT(*) AS n"
            f" FROM project_owner po JOIN {source} ON p.id = po.project_id"
            " GROUP BY po.name, p.y_status",
            params,
        ).fetchall(),
        "name",
    )

    members = []
    for row in rows:
        last = conn.execute(
            "SELECT MAX(r.report_date) AS d FROM report r"
            " JOIN project_owner po ON po.project_id = r.project_id"
            " WHERE po.name = ? AND r.frozen_at IS NOT NULL",
            (row["name"],),
        ).fetchone()["d"]
        by_status = _full(statuses.get(row["name"]))
        members.append(
            {
                "name": row["name"],
                "total": row["total"],
                # 상태 여섯 칸. 합은 total 과 같다.
                "by_status": by_status,
                "done": by_status[_DONE],
                "in_progress": by_status["in_progress"],
                "effect_expected": round(row["effect_expected"] or 0, 2),
                "effect_verified": round(row["effect_verified"] or 0, 2),
                "reports": _report_count(conn, year, owner=row["name"], period=period),
                # 마지막 정리는 연도를 걸지 않는다 — "이 사람이 마지막으로 정리한 때"가
                # 궁금한 것이지 "올해 안에서 마지막"이 궁금한 것이 아니다.
                "last_reported_at": last,
            }
        )
    members.sort(key=lambda item: (-item["total"], item["name"]))
    return members


def _spent_by_month(conn: sqlite3.Connection, year: str | None) -> dict[str, Any]:
    """가정용 TODO 18 — 달별 쓴 돈. **진행일지에 적은 쓴 돈**만 센다(일지의 날짜가 속한 달).

    일에 손으로만 적은 쓴 돈은 언제 쓴 돈인지 모르므로 이 표에 들지 않는다. 예산 관리를 안 하는 일도 뺀다.
    해를 고르면 그 해의 1 ~ 12월(빈 달도 0 으로), 전체면 일지가 있는 달만. 속성별 · 돈 구분별은 그 달의 순액(쓴 돈 − 들어온 돈).
    """
    clause, params = ("AND substr(e.date, 1, 4) = ?", [year]) if year else ("", [])
    rows = conn.execute(
        "SELECT substr(e.date, 1, 7) AS month, COALESCE(p.type, '') AS type, COALESCE(TRIM(p.cost_kind), '') AS cost,"
        "       SUM(CASE WHEN e.spent > 0 THEN e.spent ELSE 0 END) AS out_, SUM(CASE WHEN e.spent < 0 THEN -e.spent ELSE 0 END) AS in_,"
        "       COUNT(*) AS n"
        " FROM entry e JOIN project p ON p.id = e.project_id"
        f" WHERE e.spent IS NOT NULL AND COALESCE(p.no_effect, 0) = 0 {clause}"
        " GROUP BY month, type, cost ORDER BY month",
        params,
    ).fetchall()
    months: dict[str, dict[str, Any]] = {}
    if year:
        for m in range(1, 13):
            months[f"{year}-{m:02d}"] = {"month": f"{year}-{m:02d}", "spent": 0.0, "income": 0.0, "entries": 0, "by_type": {}, "by_cost": {}}
    types: set[str] = set()
    costs: set[str] = set()
    for row in rows:
        item = months.setdefault(row["month"], {"month": row["month"], "spent": 0.0, "income": 0.0, "entries": 0, "by_type": {}, "by_cost": {}})
        net = (row["out_"] or 0) - (row["in_"] or 0)
        item["spent"] += row["out_"] or 0
        item["income"] += row["in_"] or 0
        item["entries"] += row["n"]
        type_key = row["type"] or "none"
        cost_key = row["cost"] or "none"
        item["by_type"][type_key] = item["by_type"].get(type_key, 0) + net
        item["by_cost"][cost_key] = item["by_cost"].get(cost_key, 0) + net
        types.add(type_key)
        costs.add(cost_key)
    out = sorted(months.values(), key=lambda item: item["month"])
    for item in out:
        item["spent"] = round(item["spent"], 2)
        item["income"] = round(item["income"], 2)
        item["by_type"] = {k: round(v, 2) for k, v in item["by_type"].items()}
        item["by_cost"] = {k: round(v, 2) for k, v in item["by_cost"].items()}
    type_order = [item["key"] for item in settings_service.project_types()]
    cost_order = settings_service.classifications()["cost_kind"]
    return {
        "months": out,
        "types": sorted(types, key=lambda k: (type_order.index(k) if k in type_order else len(type_order), k)),
        "costs": sorted(costs, key=lambda k: (cost_order.index(k) if k in cost_order else len(cost_order), k)),
        "total": round(sum(item["spent"] for item in out), 2),
        "income": round(sum(item["income"] for item in out), 2),
    }


def _types(conn: sqlite3.Connection, year: str | None) -> list[dict]:
    """속성별 일의 수와 금액. 상부 정리에서 자주 요구되는 절단면이다."""
    source, params = period_service.scope(year)
    rows = {
        (row["type"] or ""): row
        for row in conn.execute(
            "SELECT type, COUNT(*) AS n,"
            "       COALESCE(SUM(y_ee), 0) AS ee,"
            "       COALESCE(SUM(y_ev), 0) AS ev"
            f" FROM {source} GROUP BY type",
            params,
        )
    }
    statuses = _by_status(
        conn.execute(
            "SELECT COALESCE(type, '') AS type, y_status AS status, COUNT(*) AS n"
            f" FROM {source} GROUP BY type, y_status",
            params,
        ).fetchall(),
        "type",
    )
    out = []
    # 속성 목록은 설정에서 온다 — 화면·거르기·대시보드가 모두 같은 목록을 본다 (TODO 100).
    types = [(item["key"], item["label"]) for item in settings_service.project_types()]
    for key, label in [*types, ("none", "미지정")]:
        stored = "" if key == "none" else key
        row = rows.get(stored)
        if not row:
            continue
        by_status = _full(statuses.get(stored))
        out.append(
            {
                "key": key,
                "label": label,
                "count": row["n"],
                # 구성원별과 같은 모양이다. 한 화면에서 같은 것을 다르게 세지 않는다.
                "by_status": by_status,
                "done": by_status[_DONE],
                "effect_expected": round(row["ee"] or 0, 2),
                "effect_verified": round(row["ev"] or 0, 2),
            }
        )
    return out


def _groups(conn: sqlite3.Connection, year: str | None) -> list[dict]:
    """그룹별 일의 수와 금액 (TODO 90).

    속성(R&D·투자…)은 일의 *성격*이고 그룹(차세대전지·소재…)은 *주제*다.
    목록에는 그룹 필터가 있는데 홈에만 이 축이 없어서, "올해 차세대전지 쪽이 어땠나"를
    볼 자리가 없었다. 표 모양은 속성별과 같게 둔다 — 같은 화면에서 같은 것을
    다르게 세지 않기 위해서다.

    **그룹은 자유 입력이라 수가 늘 수 있다.** 화면이 접어서 보여 준다.
    """
    source, params = period_service.scope(year)
    rows = conn.execute(
        "SELECT COALESCE(NULLIF(TRIM(grp), ''), '') AS g, COUNT(*) AS n,"
        "       COALESCE(SUM(y_ee), 0) AS ee,"
        "       COALESCE(SUM(y_ev), 0) AS ev"
        f" FROM {source} GROUP BY g",
        params,
    ).fetchall()
    statuses = _by_status(
        conn.execute(
            "SELECT COALESCE(NULLIF(TRIM(grp), ''), '') AS g, y_status AS status, COUNT(*) AS n"
            f" FROM {source} GROUP BY g, y_status",
            params,
        ).fetchall(),
        "g",
    )
    out = []
    for row in rows:
        by_status = _full(statuses.get(row["g"]))
        out.append(
            {
                # 빈 그룹도 세고, 눌러서 거를 수 있게 키를 준다 (속성별과 같은 규칙).
                "key": row["g"] or "none",
                "label": row["g"] or "미지정",
                "count": row["n"],
                "by_status": by_status,
                "done": by_status[_DONE],
                "effect_expected": round(row["ee"] or 0, 2),
                "effect_verified": round(row["ev"] or 0, 2),
            }
        )
    # 많은 것부터. 이름순은 "어디가 큰가"를 묻는 자리에서 쓸모가 없다.
    # **미지정은 언제나 맨 아래.** 속성별 표와 같은 규칙이라 두 표가 같게 읽힌다.
    out.sort(key=lambda item: (item["key"] == "none", -item["count"], item["label"]))
    return out


def _classified(conn: sqlite3.Connection, year: str | None, column: str) -> list[dict]:
    """일의 분류(성격·분류)별 일의 수와 금액 (TODO 136). 속성별 표와 같은 모양이다.

    **세는 곳과 거르는 곳이 같아야 한다** (DESIGN 5.8). 값이 있는 줄은 속성과 무관하게 그 값을
    가진 일 전부를 세고, *미지정* 줄은 **분류를 쓰는 속성(스마트과제)인데 비어 있는 것**만 센다 —
    기획보고·유지보수가 미지정에 쌓이면 그 줄은 늘 가장 크고 아무 뜻이 없다.
    그래서 줄마다 목록으로 이어 줄 거르기 조건(`filter`)을 함께 보낸다.
    """
    if column not in CLASSIFICATION_KEYS:
        raise ValueError(column)
    source, params = period_service.scope(year)
    value = f"COALESCE(NULLIF(TRIM(p.{column}), ''), '')"
    classified = settings_service.classified_type()
    # 가정용 TODO 12 — 스마트일의 속성이 없으면 분류 칸은 모든 일의 칸: 미지정도 모든 일에서 센다
    scope = f"(p.type = ? OR {value} <> '')" if classified else "1 = 1"
    extra = (classified,) if classified else ()
    rows = {
        row["v"]: row
        for row in conn.execute(
            f"SELECT {value} AS v, COUNT(*) AS n,"
            "       COALESCE(SUM(y_ee), 0) AS ee,"
            "       COALESCE(SUM(y_ev), 0) AS ev"
            f" FROM {source} WHERE {scope} GROUP BY v",
            (*params, *extra),
        )
    }
    statuses = _by_status(
        conn.execute(
            f"SELECT {value} AS v, y_status AS status, COUNT(*) AS n"
            f" FROM {source} WHERE {scope} GROUP BY v, y_status",
            (*params, *extra),
        ).fetchall(),
        "v",
    )
    listed = settings_service.classifications()[column]
    # 목록 순서 → 목록에 없는 값(예전 이름) → 미지정
    order = [*listed, *sorted(v for v in rows if v and v not in listed), ""]
    out = []
    for key in order:
        row = rows.get(key)
        if not row:
            continue
        by_status = _full(statuses.get(key))
        out.append({
            "key": key or "none",
            "label": key or "미지정",
            "listed": key in listed,
            "count": row["n"],
            "by_status": by_status,
            "done": by_status[_DONE],
            "effect_expected": round(row["ee"] or 0, 2),
            "effect_verified": round(row["ev"] or 0, 2),
            "filter": {column: key} if key else {column: "none", **({"type": classified} if classified else {})},
        })
    return out


def _effect_by_cost(conn: sqlite3.Connection, year: str | None) -> list[dict]:
    """예산을 비용구분(고정비·변동비·혼합)으로 나눠 본다 (TODO 136). 적힌 일만."""
    source, params = period_service.scope(year)
    rows = conn.execute(
        "SELECT TRIM(cost_kind) AS k, COUNT(*) AS n,"
        "       COALESCE(SUM(y_ee), 0) AS ee,"
        "       COALESCE(SUM(y_ev), 0) AS ev"
        f" FROM {source} WHERE cost_kind IS NOT NULL AND TRIM(cost_kind) <> ''"
        " GROUP BY k",
        params,
    ).fetchall()
    listed = settings_service.classifications()["cost_kind"]
    rank = {name: index for index, name in enumerate(listed)}
    out = [
        {"key": row["k"], "count": row["n"],
         "effect_expected": round(row["ee"] or 0, 2), "effect_verified": round(row["ev"] or 0, 2)}
        for row in rows
    ]
    out.sort(key=lambda item: (rank.get(item["key"], len(rank)), item["key"]))
    return out


def _compare(conn: sqlite3.Connection) -> list[dict]:
    """일이 있는 **모든 해**를 나란히 — 지난해 · 올해 · 내년 이후 (TODO 228). 한 해만 보면 흐름을 알 수 없다.

    처음(181)에는 아직 오지 않은 해를 세우지 않고 최근 다섯 해만 보였다 — "내년에는 일이 얼마나 있지" 를 홈에서 알 수 없었다.
    미래 해의 수도 연도 규칙(181, `period`) 그대로 **그 해에 수행기간이 걸친 일**다 — 이어지는 다년도 일과 그 해에 시작할 일.
    목록을 그 해로 거르면 같은 수가 나온다. `when` 은 화면의 색(과거 회색 · 올해 파랑 · 미래 초록).
    """
    this_year = str(clock.today().year)
    return [
        {"year": year, "when": "past" if year < this_year else "current" if year == this_year else "future",
         **{k: v for k, v in _team(conn, year).items()}}
        for year in years(conn)
    ][::-1]  # 화면에는 왼쪽이 과거


def _classified_outside(conn: sqlite3.Connection, year: str | None) -> dict[str, int]:
    """스마트과제가 아닌데 성격 · 분류가 적힌 일의 수 (TODO 229) — 성격별 · 분류별 합이 스마트과제 수보다 큰 까닭."""
    source, params = period_service.scope(year)
    out: dict[str, int] = {}
    if not settings_service.classified_type():
        return {"nature": 0, "category": 0}   # 가정용 TODO 12 — 모든 일이 분류 칸을 가지면 '밖' 이 없다
    for column in ("nature", "category"):
        row = conn.execute(
            f"SELECT COUNT(*) AS n FROM {source} WHERE COALESCE(p.type, '') <> ? AND COALESCE(NULLIF(TRIM(p.{column}), ''), '') <> ''",
            (*params, settings_service.classified_type()),
        ).fetchone()
        out[column] = int(row["n"] or 0)
    return out


def _stale(candidates: list[dict], limit: int = STALE_LIMIT) -> tuple[list[dict], int]:
    cycle = settings_service.report_cycle_days()
    """오래 방치된 일과 **자르기 전 수**. 함께 돌아볼 일과 겹쳐 보이지만 뜻이 다르다 —
    저쪽은 *이번 주에 할 일*, 이쪽은 *이미 새어 나간 것*.

    앞의 몇 건만 세우되 전체 수를 함께 준다 (TODO 103-B). 세 건만 세워 놓고 잘렸다고
    말하지 않으면 세 건만 있는 줄 안다 — TODO 82 와 같은 결함이 같은 카드에 남아 있었다.
    """
    items = [
        item
        for item in candidates  # summary 가 한 번 센 것을 받는다 — 두 번 세지 않는다 (TODO 190)
        # 369 — 정리 기준 주기(설정, 기본 7일)를 넘긴 것만. 예전에는 하루만 지나도 섰다
        if not item["not_started"] and (item["days_since_report"] or 0) > cycle
    ]
    return items[:limit], len(items)


# 홈에 세우는 '다음 할 일' 줄 수. 그 위는 일 화면가 맡는다.
PLAN_LIMIT = 6


OWNER_GAP_LIMIT = 6


OPEN_TASKS_SHOWN = 60


def _open_tasks(conn: sqlite3.Connection) -> dict[str, Any]:
    from . import open_tasks

    # 가정용 TODO 107 — 홈에서 그 자리에서 체크하므로 남은 것을 모두 보낸다(전에는 5건 — 나머지는 볼 수도 체크할 수도 없었다)
    data = open_tasks.summary(conn, limit=OPEN_TASKS_SHOWN)
    return {"total": data["total"], "projects": len(data["by_project"]), "items": data["items"]}


BUDGET_ALERT = 0.8


def _budget_alerts(conn: sqlite3.Connection, limit: int = 5) -> dict[str, Any]:
    """가정용 TODO 13 — 끝나지 않은 일 가운데 쓴 돈이 예산의 80% 를 넘은 것. 많이 쓴 비율 먼저."""
    unfinished = ",".join("?" for _ in FINISHED_STATUSES)
    rows = conn.execute(
        "SELECT id, title, effect_expected, effect_verified, effect_verified * 1.0 / effect_expected AS ratio FROM project"
        f" WHERE status NOT IN ({unfinished}) AND COALESCE(no_effect, 0) = 0"
        "   AND effect_expected > 0 AND effect_verified IS NOT NULL AND effect_verified >= effect_expected * ?"
        " ORDER BY ratio DESC, id", (*FINISHED_STATUSES, BUDGET_ALERT)).fetchall()
    return {"total": len(rows), "items": [
        {"id": row["id"], "title": row["title"], "effect_expected": row["effect_expected"],
         "effect_verified": row["effect_verified"], "percent": round(row["ratio"] * 100)}
        for row in rows[:limit]]}


UPCOMING_DAYS = 30


def _upcoming(conn: sqlite3.Connection, limit: int = 20) -> dict[str, Any]:
    """가정용 TODO 20 — 앞으로 30일 안에 **마감**인 끝나지 않은 일과 **시작**하는 예정 일. 날짜가 가까운 것 먼저.

    반복 일이 만든 다음 번 일(예정)가 여기서 미리 보인다 — "다음 달 보험 갱신". 연도를 따르지 않는다.
    오늘 마감도 든다(지난 것은 [날짜가 지난 일] 에). 한 일이 마감과 시작 둘 다 걸리면 마감 한 줄만.
    """
    unfinished = ",".join("?" for _ in FINISHED_STATUSES)
    window = f"BETWEEN app_today() AND DATE(app_today(), '+{UPCOMING_DAYS} day')"
    due_rows = conn.execute(
        "SELECT id, title, due_date AS day, repeat, CAST(julianday(due_date) - julianday(app_today()) AS INTEGER) AS days"
        f" FROM project WHERE due_date IS NOT NULL AND due_date {window} AND status NOT IN ({unfinished})",
        FINISHED_STATUSES).fetchall()
    seen = {row["id"] for row in due_rows}
    start_rows = conn.execute(
        "SELECT id, title, start_date AS day, repeat, CAST(julianday(start_date) - julianday(app_today()) AS INTEGER) AS days"
        f" FROM project WHERE status = 'planned' AND start_date IS NOT NULL AND start_date {window}").fetchall()
    items = [{"id": row["id"], "title": row["title"], "date": row["day"], "days": row["days"], "kind": "due",
              "repeat": row["repeat"] or ""} for row in due_rows]
    items += [{"id": row["id"], "title": row["title"], "date": row["day"], "days": row["days"], "kind": "start",
               "repeat": row["repeat"] or ""} for row in start_rows if row["id"] not in seen]
    items.sort(key=lambda item: (item["date"], item["kind"] != "due", item["id"]))
    return {"total": len(items), "week": sum(1 for item in items if item["days"] <= 7), "days": UPCOMING_DAYS,
            "items": items[:limit]}


def _hold_review(conn: sqlite3.Connection, limit: int = 5) -> dict[str, Any]:
    """347 — 보류 중이고 재검토일이 오늘이거나 지난 일. 오래 지난 것 먼저."""
    rows = conn.execute(
        "SELECT id, title, review_on, hold_reason FROM project"
        " WHERE status = 'on_hold' AND review_on IS NOT NULL AND review_on <= app_today()"
        " ORDER BY review_on, id").fetchall()
    return {"total": len(rows), "items": [
        {"id": row["id"], "title": row["title"], "review_on": row["review_on"], "hold_reason": row["hold_reason"] or ""}
        for row in rows[:limit]]}


def _start_due(conn: sqlite3.Connection, limit: int = 30) -> dict[str, Any]:
    """가정용 TODO 82 (기업용 513) — 시작일이 지났는데 아직 '예정'인 일(시작일 다음 날부터). 상태는 자동으로 바꾸지 않는다 — 대표가 확인하고
    [진행 중으로] 또는 [시작일 미루기]. 연도를 따르지 않는다(지난해 일라도 아직 예정이면 오늘 정할 일). 오래 지난 것 먼저."""
    rows = conn.execute(
        "SELECT id, title, start_date, CAST(julianday(app_today()) - julianday(start_date) AS INTEGER) AS days FROM project"
        " WHERE status = 'planned' AND start_date IS NOT NULL AND start_date <> '' AND start_date < app_today()"
        " ORDER BY start_date, id").fetchall()
    items = []
    for row in rows[:limit]:
        owners = [o["name"] for o in conn.execute("SELECT name FROM project_owner WHERE project_id = ? ORDER BY position, name", (row["id"],))]
        items.append({"id": row["id"], "title": row["title"], "start_date": row["start_date"], "days": row["days"], "owners": owners})
    return {"total": len(rows), "items": items}


def _owner_gaps(conn: sqlite3.Connection) -> tuple[list[dict], int]:
    """떠난 담당자가 그대로 남아 있는 **끝나지 않은** 일 (TODO 122).

    연도를 따르지 않는다 — 지난해 일이라도 아직 안 끝났으면 오늘 정해야 할 일이다
    (쓰다 만 정리와 같은 규칙, TODO 101).
    """
    left = {person["name"]: person for person in settings_service.left_people()}
    if not left:
        return [], 0
    marks = ",".join("?" for _ in left)
    unfinished = ",".join("?" for _ in FINISHED_STATUSES)
    rows = conn.execute(
        "SELECT p.id, p.title, p.status, po.name AS owner"
        " FROM project p JOIN project_owner po ON po.project_id = p.id"
        f" WHERE p.status NOT IN ({unfinished}) AND po.name IN ({marks})"
        " ORDER BY p.id",
        (*FINISHED_STATUSES, *left),
    ).fetchall()
    items = [
        {
            "id": row["id"],
            "title": row["title"],
            "status": row["status"],
            "owner": row["owner"],
            "left_reason": left[row["owner"]]["left_reason"],
            "left_on": left[row["owner"]]["left_on"],
        }
        for row in rows
    ]
    # 한 일에 떠난 사람이 둘이면 줄이 둘이 된다. 건수는 **일의 수**로 센다.
    total = len({item["id"] for item in items})
    return items[:OWNER_GAP_LIMIT], total


def _plans(conn: sqlite3.Connection) -> tuple[list[dict], int]:
    """마지막 진행일지에 계획을 적어 둔 **진행 중인** 일 (TODO 112). 최근 기록 순.

    ☐ 로 적은 계획은 뺀다 (가정용 TODO 93) — "일지 속 남은 할 일" 이 체크할 때까지 세워 둔다. 계획이 모두 ☐ 인 일은 여기 없다.
    """
    from .entries import PLAN_LOOKBACK, latest_plan_from_rows

    active = {key for key, _, candidate in STATUSES if candidate}
    # 일마다 최근 기록을 따로 묻지 않는다 (TODO 190) — 일마다 최근 N건을 창 함수 한 문장으로 모아 같은 규칙으로 고른다.
    recent: dict[str, list[sqlite3.Row]] = {}
    for row in conn.execute(
        "SELECT project_id, id, date, title, body FROM ("
        "  SELECT project_id, id, date, title, body,"
        "         ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY date DESC, COALESCE(created_at, '') DESC, id DESC) AS rn FROM entry)"
        " WHERE rn <= ? ORDER BY project_id, rn",
        (PLAN_LOOKBACK,),
    ):
        recent.setdefault(row["project_id"], []).append(row)
    found = []
    for project in conn.execute("SELECT id, title, status FROM project ORDER BY updated_at DESC"):
        if project["status"] not in active:
            continue
        plan = latest_plan_from_rows(recent.get(project["id"], []), tasks=False)
        if plan:
            found.append({
                "project_id": project["id"],
                "project_title": project["title"],
                "entry_id": plan["entry_id"],
                "date": plan["date"],
                # 첫 줄만 — 홈은 훑는 자리다. 전부는 일 화면에서.
                "text": plan["text"].splitlines()[0],
            })
    found.sort(key=lambda item: item["date"], reverse=True)
    return found[:PLAN_LIMIT], len(found)


def _member_requests(conn: sqlite3.Connection) -> list[dict]:
    from . import member_requests

    return member_requests.pending(conn)


def summary(conn: sqlite3.Connection, year: str | None = None, period: str | None = None) -> dict:
    available = years(conn)
    if period not in PERIODS:
        period = None

    placeholders = ",".join("?" * len(FINISHED_STATUSES))
    clause, params = _year_clause(year)
    overdue = conn.execute(
        "SELECT COUNT(*) AS n FROM project p"
        " WHERE due_date IS NOT NULL AND due_date < app_today()"
        f"   AND status NOT IN ({placeholders}){clause}",
        (*FINISHED_STATUSES, *params),
    ).fetchone()["n"]
    due_soon = conn.execute(
        "SELECT COUNT(*) AS n FROM project p"
        " WHERE due_date IS NOT NULL AND due_date >= app_today()"
        "   AND due_date <= DATE(app_today(), '+7 day')"
        f"   AND status NOT IN ({placeholders}){clause}",
        (*FINISHED_STATUSES, *params),
    ).fetchone()["n"]

    candidates = reports_service.candidates(conn)
    # 쓰다 만 정리는 정리일이 지나도 사라지지 않고 조용히 쌓인다 (TODO 101).
    # 배너(TODO 91)는 정리하는 날에만 뜨므로, 지난주에 쓰다 만 것은 다음 정리일까지
    # 아무 데도 보이지 않았다. [이번 주 할 일]이 그것을 계속 들고 있는다.
    drafts = reports_service.unfinished_drafts(conn)
    stale, stale_total = _stale(candidates)
    plans, plans_total = _plans(conn)
    owner_gaps, owner_gaps_total = _owner_gaps(conn)
    return {
        "year": year,
        "period": period,
        "years": available,
        "today": clock.today().isoformat(),
        "this_week": {
            "report_date": reports_service.default_report_date(),
            "candidates": len(candidates),
            "due_soon": due_soon,
            "overdue": overdue,
            "stale": stale,
            "stale_total": stale_total,
            # 마무리하지 않은 정리 — 날짜를 가리지 않는다.
            # 건수는 자르기 전 수고, 목록은 앞의 몇 건이다 (TODO 82 와 같은 규칙).
            "drafts": drafts["total"],
            "drafts_overdue": drafts["overdue"],
            "draft_items": drafts["items"],
            # 마지막 진행일지에 적어 둔 계획 (TODO 112). 표시만 한다.
            "plans": plans,
            "plans_total": plans_total,
            # 떠난 담당자가 남아 있는 끝나지 않은 일 (TODO 122). 건수는 **일의 수**다.
            "owner_gaps": owner_gaps,
            "owner_gaps_total": owner_gaps_total,
            # 334 — 답하지 않은 지시사항(정리 이력에서 거르기를 켜야만 보이던 것)
            "feedback_open": reports_service.open_feedback_list(conn),
            # 345 — 일지 속 남은 할 일(끝나지 않은 일)
            "open_tasks": _open_tasks(conn),
            # 347 — 재검토일이 지난 보류 일
            "hold_review": _hold_review(conn),
            # 가정용 TODO 82 (기업용 513) — 시작일이 지난 예정 일(자동으로 바꾸지 않고 [진행 중으로] · [시작일 미루기])
            "start_due": _start_due(conn),
            # 가정용 TODO 13 — 예산의 80% 를 넘게 쓴 끝나지 않은 일
            "budget_alerts": _budget_alerts(conn),
            # 가정용 TODO 20 — 30일 안에 마감 · 시작하는 일
            "upcoming": _upcoming(conn),
            # 365 — 답하지 않은 구성원의 완료 · 보류 요청
            "member_requests": _member_requests(conn),
        },
        "team": _team(conn, year, period),
        "compare": _compare(conn),
        "members": _members(conn, year, period),
        "types": _types(conn, year),
        # 가정용 TODO 18 — 달별 쓴 돈(진행일지의 쓴 돈)
        "spent_by_month": _spent_by_month(conn, year),
        "groups": _groups(conn, year),
        # 일의 분류 넷 중 표로 세우는 둘 · 예산의 비용구분 (TODO 136)
        "natures": _classified(conn, year, "nature"),
        "categories": _classified(conn, year, "category"),
        # 가정용 TODO 53 — '하는 방법'(직접 · 맡김 …)도 같은 모양의 표로. 적어만 두고 머리 줄 · 목록 거르기에만 쓰이던 값
        "deliveries": _classified(conn, year, "delivery"),
        # 스마트과제가 아닌데 성격 · 분류가 적힌 일의 수 (TODO 229)
        "classified_outside": _classified_outside(conn, year),
        "effect_by_cost": _effect_by_cost(conn, year),
    }


__all__ = ["summary", "years", "STALE_LIMIT"]

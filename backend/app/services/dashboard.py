"""메인 화면 상단 대시보드.

한눈에 "지금 무엇을 봐야 하는가"만 답한다. 지표를 늘리지 않는다 —
숫자가 많아지면 대시보드가 아니라 또 하나의 표가 된다.

담는 것은 넷뿐이다.
  · 상태별 일의 수      — 눌러서 그 상태로 거른다
  · 속성별 일의 수      — 눌러서 그 속성으로 거른다
  · 담당자별 일의 수    — 지금 누가 몇 개를 들고 있나
  · 이번 주 함께 돌아볼 일   — 상위 몇 건. 누르면 그 일 화면으로 간다
  · 곧 다가오는 일 / 날짜가 지난 일 — 작게. 있을 때만 눈에 띈다
  · 정리 리마인더       — 선정일·정리일에만. 매일 뜨면 곧 안 보게 된다
"""
from __future__ import annotations

import sqlite3

from ..config import FINISHED_STATUSES, STATUSES
from . import settings as settings_service
from . import reports as reports_service
from . import period as period_service

# 대시보드에 세우는 함께 돌아볼 일 후보 수. 주간 회의에서 훑을 만큼만 보여 준다.
CANDIDATE_LIMIT = 5
# "곧 다가오는 일"으로 볼 잔여 일수
DUE_SOON_DAYS = 7


def _year_filter(year: str | None) -> tuple[str, list]:
    """연도 조건 — 수행기간이 그 해와 겹치는 일 (TODO 181). 목록 · 홈과 **같은 기준**이어야 수가 어긋나지 않는다 (5.8)."""
    return period_service.overlap(year)


def _counts(conn: sqlite3.Connection, column: str, year: str | None) -> dict[str, int]:
    # 상태는 **그 해의 상태**로 센다 — 그 해 뒤에 끝난 일은 그 해에 진행중이었다 (TODO 181)
    source, params = period_service.scope(year)
    key = "y_status" if column == "status" else column
    rows = conn.execute(
        f"SELECT {key} AS key, COUNT(*) AS n FROM {source} GROUP BY {key}",
        params,
    )
    return {(row["key"] or ""): row["n"] for row in rows}


def _owner_counts(conn: sqlite3.Connection, year: str | None = None) -> list[dict]:
    """담당자별 일의 수. 많이 맡은 사람부터, 같으면 이름순.

    한 일에 담당자가 여러 명일 수 있어 이 수들의 합은 전체 일 수보다 클 수 있다.
    화면에서 그 사실을 알려 주도록, 합이 다른지는 보는 쪽이 판단한다.
    상태·속성 칸과 마찬가지로 끝난 일도 포함한다 — 기준이 섞이면
    "N건"을 눌렀을 때 나오는 수와 어긋난다(5.8).
    """
    clause, params = _year_filter(year)
    owners = [
        {"key": row["name"], "label": row["name"], "count": row["n"]}
        for row in conn.execute(
            "SELECT po.name AS name, COUNT(*) AS n FROM project_owner po"
            f" JOIN project p ON p.id = po.project_id WHERE 1=1{clause}"
            " GROUP BY po.name ORDER BY n DESC, po.name",
            params,
        )
    ]
    unassigned = conn.execute(
        "SELECT COUNT(*) AS n FROM project p"
        " WHERE NOT EXISTS (SELECT 1 FROM project_owner po WHERE po.project_id = p.id)"
        f"{clause}",
        params,
    ).fetchone()["n"]
    if unassigned:
        owners.append({"key": "none", "label": "미지정", "count": unassigned})
    return owners


def summary(conn: sqlite3.Connection, limit: int = CANDIDATE_LIMIT, year: str | None = None) -> dict:
    status_counts = _counts(conn, "status", year)
    type_counts = _counts(conn, "type", year)
    year_clause, year_params = _year_filter(year)

    placeholders = ",".join("?" * len(FINISHED_STATUSES))
    # 끝난 일은 마감 경고에서 뺀다. 보류는 멈춰 있을 뿐이라 그대로 센다.
    overdue = conn.execute(
        f"SELECT COUNT(*) AS n FROM project p"
        f" WHERE due_date IS NOT NULL AND due_date < app_today()"
        f"   AND status NOT IN ({placeholders}){year_clause}",
        (*FINISHED_STATUSES, *year_params),
    ).fetchone()["n"]
    due_soon = conn.execute(
        f"SELECT COUNT(*) AS n FROM project p"
        f" WHERE due_date IS NOT NULL"
        f"   AND due_date >= app_today()"
        f"   AND due_date <= DATE(app_today(), '+{DUE_SOON_DAYS} day')"
        f"   AND status NOT IN ({placeholders}){year_clause}",
        (*FINISHED_STATUSES, *year_params),
    ).fetchone()["n"]

    # 화면에는 상위 몇 건만 세우지만, **몇 건 중의 몇 건인지**는 함께 보낸다 (TODO 82).
    # 자른 길이를 그대로 "함께 돌아볼 일 N건" 이라 적으면 눌렀을 때 다른 수가 나온다 (5.8).
    all_candidates = reports_service.candidates(conn)
    candidates = all_candidates[:limit]

    return {
        "total": conn.execute(
            f"SELECT COUNT(*) AS n FROM project p WHERE 1=1{year_clause}", year_params
        ).fetchone()["n"],
        "year": year,
        # 지난해 번호인데 아직 끝나지 않은 일 — 연도를 번호로 가르던 때(95)의 빈틈 안내였다.
        # 이제 수행기간으로 가르므로(181) 그 일들이 그 해에 보인다. 화면이 옛 값을 기다리지 않게 0 을 둔다.
        "other_year_active": 0,
        # 0건인 칸은 보내지 않는다. 빈 칸이 늘어나면 눈이 갈 곳을 잃는다.
        "statuses": [
            {"key": key, "label": label, "count": status_counts[key]}
            for key, label, _ in STATUSES
            if status_counts.get(key)
        ],
        "types": [
            {"key": key, "label": label, "count": type_counts[key]}
            for key, label in _types()
            if type_counts.get(key)
        ]
        # 속성을 안 정한 일도 세고, 눌러서 거를 수 있게 키를 준다.
        + ([{"key": "none", "label": "미지정", "count": type_counts[""]}] if type_counts.get("") else []),
        "owners": _owner_counts(conn, year),
        "due_soon": due_soon,
        "due_soon_days": DUE_SOON_DAYS,
        "overdue": overdue,
        "report_date": reports_service.default_report_date(),
        # 오늘이 선정일도 정리일도 아니면 None 이다. 화면은 그때 배너를 접는다.
        "reminder": reports_service.reminder(conn),
        "candidates": candidates,
        "candidate_total": len(all_candidates),
    }


def _types() -> list[tuple[str, str]]:
    """대시보드가 세는 속성 — 설정 목록 그대로다 (TODO 100)."""
    return [(item["key"], item["label"]) for item in settings_service.project_types()]


__all__ = ["summary", "CANDIDATE_LIMIT", "DUE_SOON_DAYS", "TYPE_LABELS"]

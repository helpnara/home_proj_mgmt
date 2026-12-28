from __future__ import annotations

import sqlite3
from typing import Any

from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..config import CLASSIFICATION_KEYS, FINISHED_STATUSES, STATUS_KEYS, get_settings
from .. import schemas as rules
from ..deps import get_db
from ..vault.markdown import ExternalChangeError
from ..vault.paths import FileInUseError
from ..services import period as period_service
from ..services import projects as svc
from ..services import renumber as renumber_service
from ..services import search as search_svc
from ..services import settings as settings_service
from ..schemas import ContributionUpdate, ProjectCreate, ProjectUpdate
from .. import permissions, who
from ..services import conflicts
from ..services import my_work as my_work_service

router = APIRouter(prefix="/api/projects", tags=["projects"])

def year_clause() -> str:
    """번호의 연도(= 착수년도) — 우리집일의 [신규 착수만] 거르기가 쓴다 (TODO 181).

    연도 거르기 자체는 **수행기간**으로 바뀌었다(`period` — 다년도 일은 해마다 보인다).
    """
    return "SUBSTR(p.id, 1, 4) = ?"


def _flip(clause: str, order: str) -> str:
    """정렬 구문의 방향을 바꾼다.

    빈 값을 뒤로 보내는 `CASE WHEN … THEN 1 ELSE 0 END` 항은 **건드리지 않는다.**
    오름차순일 때만 빈 줄이 위로 오면, 같은 열을 두 번 눌렀을 때 빈 줄이 위아래로 튀어
    예측이 안 된다. 빈 값은 어느 방향에서나 뒤에 있어야 한다.
    """
    parts = []
    for piece in _split_terms(clause):
        if piece.upper().startswith("CASE"):
            parts.append(piece)
            continue
        base = piece.removesuffix(" DESC").removesuffix(" ASC").rstrip()
        parts.append(f"{base} {'DESC' if order == 'desc' else 'ASC'}")
    return ", ".join(parts)


def _split_terms(clause: str) -> list[str]:
    """정렬 구문을 항 단위로 나눈다. **괄호 안의 쉼표는 건드리지 않는다** —
    `COALESCE(a, b)` 나 `ORDER BY x, y LIMIT 1` 같은 것이 반으로 잘리면 SQL 이 깨진다.
    """
    terms, depth, start = [], 0, 0
    for index, char in enumerate(clause):
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif char == "," and depth == 0:
            terms.append(clause[start:index].strip())
            start = index + 1
    terms.append(clause[start:].strip())
    return [term for term in terms if term]


SORTS = {
    "updated": "p.updated_at DESC",
    # 마지막 정리가 오래된 일부터. 정리한 적 없는 일이 맨 앞에 온다.
    "reported": "CASE WHEN p.last_reported_at IS NULL THEN 0 ELSE 1 END, p.last_reported_at ASC",
    "due": "CASE WHEN p.due_date IS NULL THEN 1 ELSE 0 END, p.due_date ASC",
    "title": "p.title ASC",
    "created": "p.created_at DESC",
    # 예산이 큰 일부터. 쓴 돈이 있으면 그것을, 없으면 예산을 기준으로 본다.
    # 예산을 안 적은 일은 맨 뒤로 보낸다 (0으로 취급하면 실제 0원 일과 섞인다).
    "effect": (
        "CASE WHEN COALESCE(p.effect_verified, p.effect_expected) IS NULL THEN 1 ELSE 0 END,"
        " COALESCE(p.effect_verified, p.effect_expected) DESC, p.title ASC"
    ),
    # ── 열 머리글로 고르는 정렬 (TODO 57) ───────────────────────────────
    # 빈 값은 어느 방향에서나 뒤로 간다 (_flip 주석 참고).
    "id": "p.id ASC",
    # 연도를 고르면 **그 해의 상태**로 줄을 세운다 — 화면의 상태 칸이 그것을 보인다 (TODO 184).
    # 전체(연도 없음)에서는 y_status = status 다.
    "status": "p.y_status ASC, p.title ASC",
    "type": "CASE WHEN p.type IS NULL OR p.type = '' THEN 1 ELSE 0 END, p.type ASC, p.title ASC",
    "group": "CASE WHEN p.grp IS NULL OR p.grp = '' THEN 1 ELSE 0 END, p.grp ASC, p.title ASC",
    # 담당자·태그는 여러 개일 수 있다. **맨 앞 하나**를 기준으로 삼는다 —
    # 개수로 세면 "김현우"를 찾는 사람에게 아무 도움이 안 된다.
    "owner": (
        "CASE WHEN (SELECT po.name FROM project_owner po WHERE po.project_id = p.id"
        "           ORDER BY po.position, po.name LIMIT 1) IS NULL THEN 1 ELSE 0 END,"
        " (SELECT po.name FROM project_owner po WHERE po.project_id = p.id"
        "  ORDER BY po.position, po.name LIMIT 1) ASC, p.title ASC"
    ),
    "tag": (
        "CASE WHEN (SELECT t.name FROM tag t JOIN project_tag pt ON pt.tag_id = t.id"
        "           WHERE pt.project_id = p.id ORDER BY t.name LIMIT 1) IS NULL THEN 1 ELSE 0 END,"
        " (SELECT t.name FROM tag t JOIN project_tag pt ON pt.tag_id = t.id"
        "  WHERE pt.project_id = p.id ORDER BY t.name LIMIT 1) ASC, p.title ASC"
    ),
    "entries": "(SELECT COUNT(*) FROM entry e WHERE e.project_id = p.id) DESC, p.title ASC",
}


def _nature_order() -> tuple[str, list[str]]:
    """성격 열의 정렬 (TODO 159). 글자순이 아니라 **설정 목록의 순서**다 —
    연구과제/PoC → 현장적용 → 확대전개 처럼 목록 자체가 흐름이기 때문이다.
    목록에 없는 값(손으로 고친 파일)은 목록 뒤에 글자순으로, 빈 값은 어느 방향에서나 맨 뒤.

    이름은 물음표로 넘긴다 — 설정에 적힌 말에 따옴표·쉼표가 들어 있어도 SQL 이 깨지지 않는다.
    """
    names = settings_service.classifications().get("nature", [])
    when = " ".join("WHEN ? THEN %d" % index for index in range(len(names)))
    position = f"(CASE p.nature {when} ELSE {len(names)} END)" if names else "0"
    clause = (
        "CASE WHEN p.nature IS NULL OR p.nature = '' THEN 1 ELSE 0 END, "
        f"{position} ASC, p.nature ASC, p.title ASC"
    )
    return clause, list(names)


def _tags(conn: sqlite3.Connection, project_id: str) -> list[str]:
    rows = conn.execute(
        "SELECT t.name FROM tag t JOIN project_tag pt ON pt.tag_id = t.id WHERE pt.project_id = ? ORDER BY t.name",
        (project_id,),
    ).fetchall()
    return [row["name"] for row in rows]


def _owners(conn: sqlite3.Connection, project_id: str) -> list[str]:
    return [
        row["name"]
        for row in conn.execute(
            "SELECT name FROM project_owner WHERE project_id = ? ORDER BY position, name",
            (project_id,),
        )
    ]


def _partners(conn: sqlite3.Connection, project_id: str) -> list[dict]:
    """함께하는 곳을 가족 단위로 묶어 돌려준다 (TODO 92).

    저장은 (가족, 사람) 한 쌍이 한 줄이지만, 화면과 문서는 **가족 하나에 사람 여럿**으로 본다.
    담당자가 없는 가족은 `person` 이 빈 줄 하나로 들어 있으므로 사람 목록이 비어 나간다.
    """
    grouped: dict[str, dict] = {}
    for row in conn.execute(
        "SELECT team, person FROM project_partner WHERE project_id = ? ORDER BY position, team",
        (project_id,),
    ):
        entry = grouped.setdefault(row["team"], {"team": row["team"], "people": []})
        if row["person"]:
            entry["people"].append(row["person"])
    return list(grouped.values())


class _Batch:
    """목록을 그릴 때 **일마다 묻지 않고** 한 번에 모아 둔 것 (TODO 190).

    담당자 · 함께하는 곳 · 태그 · 앞선 일 · 기록 수 — 일 200건이면 1,000 문장이 5 문장이 된다.
    한 건만 그릴 때(`_serialize(conn, row)`)는 쓰지 않고 그 일만 묻는다.
    """

    def __init__(self, conn: sqlite3.Connection) -> None:
        self.owners: dict[str, list[str]] = {}
        for r in conn.execute("SELECT project_id, name FROM project_owner ORDER BY project_id, position, name"):
            self.owners.setdefault(r["project_id"], []).append(r["name"])
        self.partners: dict[str, dict[str, dict]] = {}
        for r in conn.execute("SELECT project_id, team, person FROM project_partner ORDER BY project_id, position, team"):
            entry = self.partners.setdefault(r["project_id"], {}).setdefault(r["team"], {"team": r["team"], "people": []})
            if r["person"]:
                entry["people"].append(r["person"])
        self.tags: dict[str, list[str]] = {}
        for r in conn.execute(
            "SELECT pt.project_id, t.name FROM tag t JOIN project_tag pt ON pt.tag_id = t.id ORDER BY pt.project_id, t.name"
        ):
            self.tags.setdefault(r["project_id"], []).append(r["name"])
        self.predecessors: dict[str, list[str]] = {}
        for r in conn.execute("SELECT project_id, predecessor_id FROM project_predecessor ORDER BY project_id, predecessor_id"):
            self.predecessors.setdefault(r["project_id"], []).append(r["predecessor_id"])
        self.entry_counts: dict[str, int] = {
            r["project_id"]: r["n"] for r in conn.execute("SELECT project_id, COUNT(*) AS n FROM entry GROUP BY project_id")
        }


def _serialize(
    conn: sqlite3.Connection, row: sqlite3.Row, stages: dict[str, int] | None = None, batch: _Batch | None = None
) -> dict:
    # 여러 일을 한 번에 그릴 때는 단계를 미리 세어 넘긴다 (TODO 175)
    if stages is None:
        stages = svc.stage_map(conn)
    pid = row["id"]
    return {
        "id": row["id"],
        "title": row["title"],
        "status": row["status"],
        "type": row["type"],
        "group": row["grp"],
        "owners": batch.owners.get(pid, []) if batch else _owners(conn, pid),
        # 함께 일하는 가족과 그쪽 담당자 (TODO 92)
        "partners": list(batch.partners.get(pid, {}).values()) if batch else _partners(conn, pid),
        "start_date": row["start_date"],
        "due_date": row["due_date"],
        # 346 · 347 — 처음 마감일 · 보류 사유 · 재검토일
        "due_date_original": row["due_date_original"],
        "hold_reason": row["hold_reason"],
        "review_on": row["review_on"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "last_reported_at": row["last_reported_at"],
        # 금액 (만원). 쓴 돈은 일이 끝나야 나오므로 대개 비어 있다.
        "effect_expected": row["effect_expected"],
        "effect_verified": row["effect_verified"],
        # 가정용 TODO 13 — 일지 쓴 돈이 있으면 effect_verified 는 그 합. 파일에 손으로 적은 값 · 합에 든 일지 수
        "effect_verified_file": row["effect_verified_file"] if "effect_verified_file" in row.keys() else row["effect_verified"],
        "spent_entries": row["spent_entries"] if "spent_entries" in row.keys() else 0,
        # 가정용 TODO 18 — 처음 예산(예산을 바꾼 적이 있을 때만)
        "effect_expected_original": row["effect_expected_original"] if "effect_expected_original" in row.keys() else None,
        # 가정용 TODO 20 · 26 — 반복(성격이 정함) · 지난 번 · 다음 번. 삭제 보관함으로 간 일을 가리키면 비운다
        # (지난 회차 숨기기 · 다음 번 링크가 없는 일을 붙잡지 않게)
        "repeat": row["repeat"] if "repeat" in row.keys() else None,
        "repeat_from": row["repeat_from"] if "repeat_from" in row.keys() and svc._alive(conn, row["repeat_from"]) else None,
        "repeat_next": row["repeat_next"] if "repeat_next" in row.keys() and svc._alive(conn, row["repeat_next"]) else None,
        # 금액 아닌 성과 한 줄 (TODO 237 A4)
        "outcome": row["outcome"],
        "completed_at": row["completed_at"],
        # 별도 정리가 필요 없는 일 — 함께 돌아볼 일 후보에서만 빠진다 (TODO 80).
        "no_report": bool(row["no_report"]),
        "no_effect": bool(row["no_effect"]),
        # 일을 등록한 사람 (담당자와 다르다). 로그인이 생기면 자동으로 채워진다.
        "created_by": row["created_by"],
        # 일의 분류 넷 (TODO 136)
        **{key: row[key] for key in CLASSIFICATION_KEYS},
        # 앞선 일들 (TODO 172)
        "predecessors": batch.predecessors.get(pid, []) if batch else svc._predecessors_of(conn, pid),
        # 합계에 드는 예산 (TODO 214 D2 · D3) — 예산 관리 안 함은 0, 실증은 완료한 일만, 연도를 고르면 그 해에 세는 것만.
        # 홈 · 우리집일 합계 줄이 같은 값을 더해야 숫자가 같다(5.8). 목록에서만 온다.
        "effect_counted_expected": row["y_ee"] if "y_ee" in row.keys() else None,
        "effect_counted_verified": row["y_ev"] if "y_ev" in row.keys() else None,
        # 금액을 세는 해 — 끝나는 해 (TODO 181). 목록(연도 거르기)에서만 온다.
        "effect_year": row["y_effect_year"] if "y_effect_year" in row.keys() else None,
        # 그 해의 상태 (TODO 184) — 목록(연도 거르기)에서만 온다. 2025~2026 일을 2025 에서 보면 진행중.
        # 세고 거르는 곳(홈 · 대시보드 · [진행중] 거르기)이 모두 이것을 쓰므로 상태 칸도 이것을 보여야
        # 숫자를 눌러 나온 줄의 딱지가 그 숫자와 같다(DESIGN 5.8). `status` 는 **지금 상태** 그대로 둔다 —
        # 마감 경고 · 상세 화면 · 상태 바꾸기는 지금을 본다.
        "year_status": row["y_status"] if "y_status" in row.keys() else None,
        # 다년도 일의 단계 — 이어진 일이 없으면 null (TODO 175)
        "stage": stages.get(row["id"]),
        "tags": batch.tags.get(pid, []) if batch else _tags(conn, pid),
        "entry_count": batch.entry_counts.get(pid, 0) if batch else conn.execute(
            "SELECT COUNT(*) AS n FROM entry WHERE project_id = ?", (pid,)
        ).fetchone()["n"],
    }


# 마감 기준 빠른 필터.
# 끝난 일(완료·중단)는 빼 둔다 — 마감이 지났다고 경고할 이유가 없고,
# 무엇보다 대시보드가 세는 수와 이 필터가 거르는 수가 어긋나면 안 된다.
_NOT_FINISHED = f"p.status NOT IN ({','.join(repr(s) for s in FINISHED_STATUSES)})"
_UPCOMING = f"p.due_date IS NOT NULL AND p.due_date >= app_today() AND {_NOT_FINISHED}"
DUE_FILTERS = {
    "overdue": f"p.due_date IS NOT NULL AND p.due_date < app_today() AND {_NOT_FINISHED}",
    "7": f"{_UPCOMING} AND p.due_date <= DATE(app_today(), '+7 day')",
    "14": f"{_UPCOMING} AND p.due_date <= DATE(app_today(), '+14 day')",
    "30": f"{_UPCOMING} AND p.due_date <= DATE(app_today(), '+30 day')",
}


@router.get("")
def list_projects(
    conn: sqlite3.Connection = Depends(get_db),
    status: str | None = None,
    type: str | None = None,
    group: str | None = None,
    tag: str | None = None,
    owner: str | None = None,
    partner: str | None = None,
    q: str | None = None,
    # 339 — 우리집일의 "번호 · 이름" 칸: 번호 · 제목에만(본문까지 보는 q 와 다르다)
    find: str | None = Query(None, max_length=100),
    due: str | None = None,
    # 연도 — 수행기간이 그 해와 겹치는 일 (TODO 181). 비우면 전체. 상태 · 예산 거르기도 **그 해 기준**이 된다.
    year: str | None = Query(None, pattern=r"^(\d{4})?$"),
    # 그 해에 새로 착수한 일만 — 번호의 연도 (TODO 181). 홈의 "신규 N" 이 이리로 이어 준다.
    new: str | None = Query(None, pattern="^(1)?$"),
    # **완료일**의 연도 (TODO 104). 홈의 "올해 끝낸 일" 가 이리로 이어 준다.
    done_year: str | None = Query(None, pattern=r"^(\d{4})?$"),
    # 완료했는데 쓴 돈을 안 적은 일만 (TODO 106-C). "none" 하나만 받는다.
    verified: str | None = Query(None, pattern="^(none)?$"),
    # 금액이 적힌 일만 (TODO 124). 홈의 "기대 N건 · 실증 N건에 입력됨" 이 이리로 온다.
    effect: str | None = Query(None, pattern="^(expected|verified)?$"),
    # 예산 관리 안 함만/빼고 (TODO 125). "none" 은 비대상만, "only" 는 대상만.
    no_effect: str | None = Query(None, pattern="^(none|only)?$"),
    # 떠난 담당자가 남아 있는 **끝나지 않은** 일만 (TODO 122). 홈이 이리로 이어 준다.
    owner_left: str | None = Query(None, pattern="^(1)?$"),
    # 일의 분류 넷 (TODO 136). "none" 은 비어 있는 일 — 홈의 '미지정' 줄이 쓴다.
    nature: str | None = None,
    category: str | None = None,
    delivery: str | None = None,
    cost_kind: str | None = None,
    sort: str = Query("updated"),
    # 열 머리글을 눌러 방향을 뒤집는다 (TODO 57). 정렬 키는 SORTS 가 정의한다.
    order: str | None = Query(None, pattern="^(asc|desc)$"),
) -> list[dict]:
    where, params = [], []
    # 그 해의 일 · 그 해의 상태 · 그 해에 세는 예산 (TODO 181) — 홈 · 대시보드와 같은 모듈
    source, source_params = period_service.scope(year or None)
    if effect == "expected":
        # 홈의 분모(ee_n)와 **같은 조건**이어야 한다 — 세는 수와 거르는 수가 같아야 한다.
        where.append("COALESCE(p.y_ee, 0) > 0")
    elif effect == "verified":
        where.append("COALESCE(p.y_ev, 0) > 0")
    if no_effect == "none":
        where.append("p.no_effect = 1")  # 비대상만
    elif no_effect == "only":
        where.append("p.no_effect = 0")  # 관리 대상만
    if owner_left:
        names = [person["name"] for person in settings_service.left_people()]
        if not names:
            return []  # 떠난 사람이 없으면 조건에 맞는 일도 없다
        marks = ",".join("?" for _ in names)
        unfinished = ",".join("?" for _ in FINISHED_STATUSES)
        where.append(
            f"p.status NOT IN ({unfinished})"
            f" AND p.id IN (SELECT po.project_id FROM project_owner po WHERE po.name IN ({marks}))"
        )
        params.extend(FINISHED_STATUSES)
        params.extend(names)
    for column, value in (("nature", nature), ("category", category),
                          ("delivery", delivery), ("cost_kind", cost_kind)):
        # 세는 곳(홈)과 거르는 곳(여기)이 같은 조건을 써야 한다 (DESIGN 5.8).
        if value == "none":
            where.append(f"(p.{column} IS NULL OR TRIM(p.{column}) = '')")
        elif value:
            where.append(f"TRIM(p.{column}) = ?")
            params.append(value)
    if status:
        where.append("p.y_status = ?")
        params.append(status)
    if type == "none":
        # 속성을 아직 안 정한 일만. 대시보드의 '미지정' 칸이 이 값을 쓴다.
        where.append("(p.type IS NULL OR p.type = '')")
    elif type:
        where.append("p.type = ?")
        params.append(type)
    if partner:
        # 가족 이름으로도, 그쪽 담당자 이름으로도 걸린다 — 어느 쪽을 기억하고 있든 찾힌다.
        where.append(
            "p.id IN (SELECT pp.project_id FROM project_partner pp"
            "          WHERE pp.team = ? OR pp.person = ?)"
        )
        params.extend([partner, partner])
    if group == "none":
        # 그룹을 아직 안 정한 일만. 홈의 그룹별 표 '미지정' 줄이 이 값을 쓴다 (TODO 90).
        # 세는 수와 거르는 수는 같아야 한다 (DESIGN 5.8).
        where.append("(p.grp IS NULL OR TRIM(p.grp) = '')")
    elif group:
        where.append("TRIM(p.grp) = ?")
        params.append(group)
    if tag:
        where.append(
            "p.id IN (SELECT pt.project_id FROM project_tag pt JOIN tag t ON t.id = pt.tag_id WHERE t.name = ?)"
        )
        params.append(tag)
    if owner == "none":
        # 담당자를 아직 안 정한 일만. 대시보드의 '미지정' 칸이 이 값을 쓴다.
        where.append("NOT EXISTS (SELECT 1 FROM project_owner po WHERE po.project_id = p.id)")
    elif owner:
        where.append("p.id IN (SELECT po.project_id FROM project_owner po WHERE po.name = ?)")
        params.append(owner)
    if due in DUE_FILTERS:
        where.append(DUE_FILTERS[due])
    if year and new:
        where.append(year_clause())
        params.append(year)
    if done_year:
        where.append("p.status = 'done' AND SUBSTR(p.completed_at, 1, 4) = ?")
        params.append(done_year)
    if verified == "none":
        # 홈의 done_unverified 와 같은 조건 — 그 해에 끝낸 일 중 실증 미입력 (181: 그 해의 상태)
        # 예산 관리 안 함은 뺀다 — 홈의 done_unverified 가 빼고 세므로 눌렀을 때 같은 수여야 한다 (TODO 214 · 5.8)
        where.append("p.y_status = 'done' AND p.no_effect = 0 AND (p.effect_verified IS NULL OR p.effect_verified <= 0)")
    if find and find.strip():
        where.append("(LOWER(p.id) LIKE '%' || LOWER(?) || '%' OR LOWER(p.title) LIKE '%' || LOWER(?) || '%')")
        params.extend([find.strip(), find.strip()])
    if q and q.strip():
        # 일 본문뿐 아니라 진행일지·첨부 파일명에 걸려도 그 일을 남긴다.
        matched = search_svc.project_ids_matching(conn, q.strip())
        if not matched:
            return []
        where.append(f"p.id IN ({','.join('?' * len(matched))})")
        params.extend(matched)

    clause = f"WHERE {' AND '.join(where)}" if where else ""
    order_params: list[str] = []
    if sort == "nature":
        clause_order, order_params = _nature_order()
    else:
        clause_order = SORTS.get(sort, SORTS["updated"])
    if order is not None:
        clause_order = _flip(clause_order, order)
    rows = conn.execute(
        f"SELECT p.* FROM {source} {clause} ORDER BY {clause_order}", [*source_params, *params, *order_params]
    ).fetchall()
    stages = svc.stage_map(conn)
    batch = _Batch(conn)  # 줄마다 묻지 않는다 (TODO 190)
    return [_serialize(conn, row, stages, batch) for row in rows]


@router.post("", status_code=201)
def create_project(payload: ProjectCreate, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    # 같은 이름의 일이 이미 있으면 막지 않고 알린다 (TODO 205 ㉞) — 해마다 같은 이름으로 도는 일이 있다.
    same = svc.same_title_ids(conn, payload.title)
    warnings: list[str] = []
    data_in = payload.model_dump()
    user = who.of(request)
    # 가정용 TODO 38 — 구성원은 담당인 일만 고친다. 만든 사람이 담당에 없으면 넣는다(안 그러면 만들자마자 못 고친다)
    if user.role == who.FAMILY and user.name and user.name not in (data_in.get("owners") or []):
        data_in["owners"] = [user.name, *(data_in.get("owners") or [])]
    try:
        project_id = svc.create_project(conn, data_in, warnings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    # 가정용 TODO 32 — 새 일도 우리 가족 최근 소식에(다른 PC 에서 이름으로 로그인한 사람이 만든 것). 서버 PC 는 소식의 "보는 쪽" 이라 남기지 않는다
    if user.role in who.NAMED and user.name:
        from ..services import edits as edits_service

        edits_service.record(user.name, user.role, "새 일 추가", project_id)
    row = conn.execute("SELECT * FROM project WHERE id = ?", (project_id,)).fetchone()
    data = _serialize(conn, row)
    data["warnings"] = ([f"같은 이름의 일이 이미 있습니다: {', '.join(same)}"] if same else []) + warnings
    return data


@router.get("/retro-due")
def retro_due(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """회고를 적을 일 (TODO 237 A3) — **내 것**, 끝난 지 1년 안, 회고(내가 한 일 · 결과)가 모두 빈 것. 홈 [할 일] 이 그린다.

    나 = 구성원 PC 면 그 사람, 서버 PC 면 구성원 목록의 대표(없으면 설정의 작성자). 읽기 전용(누군지 모름)은 빈 목록.
    """
    name = _me(request)
    if not name:
        return {"name": "", "items": []}
    return {"name": name, "items": my_work_service.retro_due(conn, name)}


def _me(request: Request) -> str:
    """나 = 구성원 PC 면 그 사람, 서버 PC 면 구성원 목록의 대표(없으면 설정의 작성자), 읽기 전용은 아무도 아님."""
    user = who.of(request)
    if user.author:
        return user.author
    if user.role in (who.VIEWER, who.GUEST):
        return user.name      # 가정용 TODO 5 — 로그인한 '보기만' 은 그 사람(내 일 보기)
    return settings_service.current_author("")


class BulkChange(BaseModel):
    """353 — 우리집일에서 여러 개를 골라 한꺼번에. 보낸 칸만 바꾼다."""
    ids: list[str]
    status: str | None = None
    group: str | None = None          # "" 이면 비운다
    add_tags: list[str] | None = None
    remove_tags: list[str] | None = None
    no_report: bool | None = None
    archive: bool = False             # 삭제 보관함으로(다른 칸과 함께 보내지 않는다)


@router.post("/bulk")
def bulk_change(payload: BulkChange, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """353 — 일마다 보통의 저장 길로 하나씩(상태를 바꾸면 일마다 진행일지 줄이 남는다). 실패한 일은 이유와 함께 돌려준다."""
    ids = list(dict.fromkeys(i for i in payload.ids if i))
    if not ids:
        raise HTTPException(status_code=400, detail="일을 하나 이상 고르세요.")
    if len(ids) > 500:
        raise HTTPException(status_code=400, detail="한 번에 500개까지 바꿀 수 있습니다.")
    done: list[str] = []
    failed: list[dict[str, str]] = []
    for project_id in ids:
        try:
            if payload.archive:
                svc.archive_project(conn, project_id)
            else:
                changes: dict[str, Any] = {}
                if payload.status is not None:
                    changes["status"] = payload.status
                if payload.group is not None:
                    changes["group"] = payload.group
                if payload.no_report is not None:
                    changes["no_report"] = payload.no_report
                if payload.add_tags or payload.remove_tags:
                    row = conn.execute("SELECT 1 FROM project WHERE id = ?", (project_id,)).fetchone()
                    if row is None:
                        raise KeyError(project_id)
                    current = [r["name"] for r in conn.execute(
                        "SELECT t.name FROM project_tag pt JOIN tag t ON t.id = pt.tag_id WHERE pt.project_id = ? ORDER BY t.name",
                        (project_id,))]
                    drop = {rules.tag_key(t) for t in (payload.remove_tags or [])}
                    tags = [t for t in current if rules.tag_key(t) not in drop]
                    for tag in payload.add_tags or []:
                        if tag.strip() and rules.tag_key(tag) not in {rules.tag_key(t) for t in tags}:
                            tags.append(tag.strip())
                    changes["tags"] = tags
                if not changes:
                    raise HTTPException(status_code=400, detail="바꿀 것을 고르세요.")
                svc.update_project(conn, project_id, changes)
            done.append(project_id)
        except HTTPException:
            raise
        except KeyError:
            failed.append({"id": project_id, "error": "일을 찾을 수 없습니다."})
        except (ValueError, ExternalChangeError, FileInUseError) as exc:
            failed.append({"id": project_id, "error": str(exc)})
    return {"done": done, "failed": failed}


class RepeatTidy(BaseModel):
    """가정용 TODO 22 · 26 — [매년 반복으로 정리]. dry_run 이면 바꿀 계획만 돌려준다."""
    ids: list[str]
    dry_run: bool = False


@router.post("/repeat-tidy")
def repeat_tidy(payload: RepeatTidy, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    ids = list(dict.fromkeys(i for i in payload.ids if i))
    if not ids:
        raise HTTPException(status_code=400, detail="일을 하나 이상 고르세요.")
    if len(ids) > 200:
        raise HTTPException(status_code=400, detail="한 번에 200개까지 정리할 수 있습니다.")
    try:
        if payload.dry_run:
            return {"plan": svc.repeat_tidy_plan(conn, ids), "done": [], "failed": []}
        return svc.repeat_tidy(conn, ids)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"일을 찾을 수 없습니다: {exc.args[0]}") from exc


class MemberRequest(BaseModel):
    kind: str
    note: str = ""


class RequestClose(BaseModel):
    note: str = ""


@router.get("/requests/pending")
def pending_requests(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """365 (D7) — 답하지 않은 구성원의 완료 · 보류 요청. 대표 홈이 쓴다."""
    from ..services import member_requests

    return {"items": member_requests.pending(conn)}


@router.post("/{project_id}/request", status_code=201)
def make_request(project_id: str, payload: MemberRequest, request: Request,
                 conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """365 (D7) — 구성원이 [완료 요청] · [보류 요청]. 결재가 아니라 진행일지 한 줄 + 대표 홈 표시."""
    from ..services import member_requests

    user = who.of(request)
    author = user.author or None
    try:
        entry_id = member_requests.create(conn, project_id, payload.kind, payload.note, author)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"entry_id": entry_id}


@router.post("/{project_id}/request/close")
def close_request(project_id: str, payload: RequestClose, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """365 — 대표가 [그대로 두기]. 상태를 바꾸면 이것 없이도 저절로 내려간다."""
    from ..services import member_requests

    try:
        member_requests.close(conn, project_id, payload.note)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}


@router.get("/my-work")
def my_work(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """내 할 일 (TODO 242 C1 · C3) — 내 진행 중인 일(마지막 일지 · 마감) · 회고를 적을 일 · 대표의 인정 한 줄. 구성원 PC 의 홈 [할 일] 이 그린다."""
    name = _me(request)
    if not name:
        return {"name": "", "projects": [], "retro_due": [], "praises": [], "stale_days": my_work_service.STALE_DAYS,
                "recent_done": []}
    return {"name": name, **my_work_service.my_work(conn, name)}


@router.get("/title-check")
def title_check(
    title: str = Query(""), exclude: str | None = Query(None), conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    """같은 이름의 일 (TODO 214 D11) — 화면이 **저장 전에** 묻는다(새 일 · 제목 수정 · 승격 · 이 일로 새 일).
    `/{project_id}` 보다 먼저 서야 한다."""
    return {"same": svc.same_title_projects(conn, title, exclude or None)}


@router.get("/next-id")
def next_id(start_date: str | None = Query(None)) -> dict:
    """이 시작일로 만들면 어떤 번호가 붙는지 (TODO 95).

    화면이 저장 전에 미리 보여 준다 — 번호의 연도가 **등록한 날이 아니라 착수년도**라는
    사실은 적어 두는 것보다 실제 번호를 보여 주는 편이 확실하다.
    `/{project_id}` 보다 **먼저** 서야 한다. 아니면 `next-id` 가 일 번호로 잡힌다.
    """
    year = svc.project_year(start_date)
    return {"id": svc.next_project_id(year), "year": year}


def _praise_visible(user: "who.User", name: str) -> bool:
    """인정 한 줄을 볼 수 있나 (TODO 242 A2) — 관리자 · 대표(247)과 그 사람만. 읽기 전용 · 다른 구성원에게는 빼고 준다."""
    return user.manages or (user.role == who.MEMBER and user.name == name)


def hide_praise(rows: list[dict], user: "who.User") -> list[dict]:
    return [row if _praise_visible(user, row["name"]) else {**row, "praise": "", "praise_at": None} for row in rows]


@router.get("/{project_id}")
def get_project(project_id: str, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = conn.execute("SELECT * FROM project WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.")
    data = _serialize(conn, row)
    data["body"] = row["body"]
    data["body_rev"] = conflicts.rev(row["body"] or "")   # 325 — 개요를 연 때의 지문
    data["dir_name"] = row["dir_name"]
    # 개요가 서식 그대로인지 — 화면이 "아직 작성 전" 을 세운다 (TODO 106-B).
    data["overview_blank"] = svc.overview_is_blank(row["body"])
    # 마지막 진행일지의 계획 절 — 다음 할 일 (TODO 112). 표시만 한다.
    from ..services.entries import latest_plan

    data["next_plan"] = latest_plan(conn, project_id)
    # 상단 요약에 쓸 값 — 펼쳐 보지 않아도 상태를 알 수 있게 한다.
    from ..services.reports import unreported_entries

    data["unreported_entries"] = len(unreported_entries(conn, project_id))
    # 지난 정리에서 받고 아직 답하지 않은 지시 (TODO 107) — 상세 위쪽에 세운다.
    from ..services.reports import open_feedback

    data["open_feedback"] = [
        {"id": row["id"], "report_date": row["report_date"], "audience": row["audience"],
         "feedback": row["feedback"]}
        for row in open_feedback(conn, project_id)
    ]
    data["report_count"] = conn.execute(
        "SELECT COUNT(*) AS n FROM report WHERE project_id = ?", (project_id,)
    ).fetchone()["n"]
    files = conn.execute(
        "SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM attachment WHERE project_id = ?",
        (project_id,),
    ).fetchone()
    data["attachment_count"] = files["n"]
    data["attachment_bytes"] = files["bytes"]
    # 새 진행일지를 빈칸이 아니라 서식에서 시작하도록 함께 실어 보낸다.
    data["entry_template"] = settings_service.entry_template(row["type"])
    # 다년도 일의 줄기 — 앞 단계들 · 다음 단계 · 단계 번호 (TODO 172)
    data["lineage"] = svc.lineage(conn, project_id)
    # 담당과 역할 — 사람마다 역할 · 맡은 부분 · 기술 · 도구 · 담당 기간 · 회고 (TODO 237 · 239)
    contribs = svc.contributions_of(conn, project_id)
    for item in contribs:
        item["rev"] = svc.contribution_rev(item)   # 325 — 인정 한 줄을 가리기 전에 잰다
    data["contributions"] = hide_praise(contribs, who.of(request))
    # 성과 후보 일지 (TODO 243 B3) — 회고 양식 옆에 띄운다
    from .. import contributions as contrib

    data["star_entries"] = contrib.star_entries(conn, project_id)
    # 390 — 다른 일로 옮긴 일지의 흔적(진행일지 위에 한 줄씩)
    from ..services import entry_move

    data["moved_entries"] = entry_move.moved_trail(conn, project_id)
    # 마친 일 (TODO 244 A4) — 완료된 일의 [담당과 역할] 위 띠
    data["done_summary"] = svc.done_summary(conn, project_id) if data["status"] == "done" else None
    # 가족 안에서 쓴 기술 · 도구 — 양식의 골라 넣기 (TODO 239)
    data["known_skills"] = svc.known_skills(conn)
    return data


@router.get("/{project_id}/tasks")
def project_open_tasks(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """345 — 이 일의 남은 할 일(개요 · 진행일지의 빈 체크박스 줄)."""
    from ..services import open_tasks

    if conn.execute("SELECT 1 FROM project WHERE id = ?", (project_id,)).fetchone() is None:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.")
    own = open_tasks.project_tasks(conn, project_id)
    # 389 — 끝난 앞 단계에서 넘어온 할 일(원본은 앞 단계 파일)
    return {"items": own, "carried": open_tasks.carried_tasks(conn, project_id, own)}


class CarriedClose(BaseModel):
    source_project: str
    entry_id: int | None = None
    line: int
    text: str
    action: str = "done"


@router.post("/{project_id}/carried")
def close_carried(project_id: str, payload: CarriedClose, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """389 — 넘어온 할 일 닫기(체크 · 넘기지 않음). 원본(앞 단계 파일) 줄에 적는다."""
    from ..services import open_tasks
    from ..vault.paths import FileInUseError

    try:
        open_tasks.close_carried(conn, project_id, payload.source_project, payload.entry_id, payload.line, payload.text, payload.action)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except open_tasks.CarriedChanged as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    own = open_tasks.project_tasks(conn, project_id)
    return {"items": own, "carried": open_tasks.carried_tasks(conn, project_id, own)}


class OverviewTask(BaseModel):
    line: int
    checked: bool = True
    text: str | None = None


@router.post("/{project_id}/task")
def toggle_overview_task(project_id: str, payload: OverviewTask, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 107 — 개요의 할 일 한 줄의 체크만 바꾼다(☐ ↔ ☑). 담당 · 대표가 홈에서 그 자리에서 체크한다."""
    from ..services import entry_tasks

    try:
        entry_tasks.toggle_overview(conn, project_id, payload.line, payload.checked, payload.text)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc
    except (LookupError, ExternalChangeError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    return {"ok": True}


@router.put("/{project_id}/contributions/{name}")
def update_contribution(
    project_id: str, name: str, payload: ContributionUpdate, request: Request,
    conn: sqlite3.Connection = Depends(get_db),
) -> dict:
    """한 사람의 역할 · 맡은 부분 · 담당 기간 · 회고 (TODO 237). 구성원은 자기 줄만, 기간은 대표만."""
    user = who.of(request)
    current = conn.execute("SELECT updated_at FROM project WHERE id = ?", (project_id,)).fetchone()
    if current is None:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.")
    if payload.base_rev:
        # 325 — 그 사람 줄이 바뀌었을 때만(일의 다른 곳이 바뀐 것은 부딪힘이 아니다)
        row = next((item for item in svc.contributions_of(conn, project_id) if item["name"] == name.strip()), None)
        conflicts.check_rev(payload.base_rev, svc.contribution_rev(row), payload.base_updated_at, project_id, None)
    else:
        conflicts.check(payload.base_updated_at, current["updated_at"], project_id, None)
    try:
        svc.update_contribution(conn, project_id, name.strip(), payload.changes(),
                                member=user.name if user.role == who.MEMBER else None)
    except svc.NotYourRowError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_project(project_id, request, conn)


@router.delete("/{project_id}/contributions/{name}")
def remove_contribution(
    project_id: str, name: str, request: Request,
    base_updated_at: str | None = Query(default=None),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict:
    """담당과 역할에서 한 사람을 흔적 없이 뺀다 (가정용 TODO 65). 대표 · 관리자만 — 지금 담당이면 담당자에서도 뺀다."""
    user = who.of(request)
    if user.role not in (who.OWNER, who.LEADER):
        raise HTTPException(status_code=403, detail="담당과 역할의 줄은 대표 · 관리자만 지울 수 있습니다 — 대표에게 말해 주세요.")
    current = conn.execute("SELECT updated_at FROM project WHERE id = ?", (project_id,)).fetchone()
    if current is None:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.")
    conflicts.check(base_updated_at, current["updated_at"], project_id, None)
    try:
        svc.remove_contribution(conn, project_id, name.strip())
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    return get_project(project_id, request, conn)


# 가정용 TODO 80 — 구성원이 직접 바꾸지 못하는 상태(요청으로 대표에게)
FAMILY_STATUS_BY_REQUEST = frozenset({"done", "on_hold", "dropped"})
FAMILY_STATUS_DENIED = "완료 · 보류 · 중단은 대표가 정합니다 — 일 화면의 [상태 요청]에서 완료 요청 · 보류 요청을 남겨 주세요."


@router.patch("/{project_id}")
def update_project(
    project_id: str, payload: ProjectUpdate, request: Request, conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    changes = payload.changes()
    # 구성원은 개요 본문만 (TODO 233 ②) — 담당인지는 미들웨어(permissions.check)가 이미 봤다
    if who.of(request).role == who.MEMBER and not permissions.member_fields_ok(changes):
        raise HTTPException(status_code=403, detail=permissions.PROJECT_FIELDS_DENIED)
    current = conn.execute("SELECT updated_at, body, status FROM project WHERE id = ?", (project_id,)).fetchone()
    # 가정용 TODO 80 — 구성원은 맡은 일이라도 완료 · 보류 · 중단을 직접 정하지 않는다: [완료 요청] · [보류 요청] 으로 대표에게.
    # 계획 → 진행중 같은 시작은 그대로 직접(전과 같다). 이미 그 상태면 막지 않는다(다른 칸만 고친 저장).
    if (who.of(request).role == who.FAMILY and current is not None and changes.get("status") in FAMILY_STATUS_BY_REQUEST
            and changes.get("status") != current["status"]):
        raise HTTPException(status_code=403, detail=FAMILY_STATUS_DENIED)
    if current is not None:
        if payload.base_body_rev and "body" in changes:
            # 325 — 개요 글 자체가 바뀌었을 때만
            conflicts.check_rev(payload.base_body_rev, conflicts.rev(current["body"] or ""), payload.base_updated_at, project_id, None)
        else:
            conflicts.check(payload.base_updated_at, current["updated_at"], project_id, None)
    before = conn.execute("SELECT title FROM project WHERE id = ?", (project_id,)).fetchone()
    try:
        warnings = svc.update_project(conn, project_id, changes) or []
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    data = get_project(project_id, request, conn)
    # 제목을 바꿨으면 같은 이름의 일을 알린다 — 만들 때와 같은 알림 (TODO 214 D11)
    if changes.get("title") and before is not None and data["title"] != before["title"]:
        same = [item["id"] for item in svc.same_title_projects(conn, data["title"], project_id)]
        if same:
            warnings = [f"같은 이름의 일이 이미 있습니다: {', '.join(same)}", *warnings]
    data["warnings"] = warnings
    return data


# ── 일 번호의 연도를 착수년도에 맞추기 (TODO 95) ──────────────────────────
#
# **자동으로 바꾸지 않는다.** 번호는 이미 정리 자리에서 불린 이름이라, 시작일을 고쳤다고
# 소리 없이 따라 움직이면 그 편이 더 위험하다. 화면이 어긋난 사실을 알리고,
# 사용자가 눌렀을 때만 옮긴다. 미리보기와 실행을 나눈 것도 같은 이유다.

@router.get("/{project_id}/year-fix")
def year_fix_plan(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    try:
        return renumber_service.year_plan(conn, project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc


@router.post("/{project_id}/year-fix")
def year_fix_apply(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    try:
        return renumber_service.year_apply(conn, project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc


@router.get("/{project_id}/clone")
def clone_draft(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """이 일을 바탕으로 새 일 (TODO 109) — **미리 채울 값만** 준다. 만들지 않는다 (TODO 173).

    화면이 이 값으로 새 일 칸을 열고, [만들기] 가 `POST /api/projects` 를 부른다 — [취소] 하면
    아무것도 남지 않고 번호도 쓰지 않는다.
    """
    try:
        return svc.clone_draft(conn, project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc


@router.post("/{project_id}/archive", status_code=204)
def archive_project(project_id: str, conn: sqlite3.Connection = Depends(get_db)) -> None:
    try:
        svc.archive_project(conn, project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="일을 찾을 수 없습니다.") from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc

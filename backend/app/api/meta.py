from __future__ import annotations

import sqlite3

import hashlib
import json

from fastapi import APIRouter, Depends, Request, Response

from ..config import (
    CLASSIFICATIONS, COLLAPSED_STATUSES,
    STATUSES, get_settings,
)
from ..deps import get_db
from .. import share, who
from ..services import buildinfo
from ..services import home as home_service
from ..services import settings as settings_service
from ..vault import indexer
from ..vault.indexer import reindex_all

router = APIRouter(prefix="/api", tags=["meta"])


def _accounts() -> list[str]:
    from ..services import auth as auth_service

    return sorted(auth_service.names_with_password())


@router.get("/health")
def health(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    from ..services import attachments as attachments_service
    from ..services import workspace
    from ..vault import versions

    settings = get_settings()
    total_bytes, count = attachments_service.total_usage(conn)
    return {
        "status": "ok",
        "vault": str(settings.vault_dir),
        # 이전 버전을 남기지 못한 문서 (TODO 206 ㉕) — 긴 경로(윈도우 260자) 등. 저장은 됐지만 보관본이 없다.
        "version_keep_failures": versions.keep_failures(),
        # 전체 첨부 용량 · 개수 (TODO 204 · 197 ③) — 일 첨부 + 접수 첨부. 설정 → 점검에 한 줄.
        "attachments_total_bytes": total_bytes,
        "attachments_count": count,
        # 큰 작업 파일(백업 · 되살리기) 자리와 그 드라이브의 남은 자리 (TODO 267)
        "workspace": workspace.status(),
    }


@router.get("/meta")
def meta(request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)):
    """화면이 켤 때마다 받는 묶음(5KB). 내용이 같으면 **304** 로 답한다 — 여러 사람이 함께 볼 때 같은 5KB 를 되풀이하지 않게 (TODO 190)."""
    body = _meta(conn)
    # 읽기 전용 공유 (TODO 191 · 192) — 바깥에는 서버 폴더 경로를 주지 않고 readonly 를, 주인에게는 공유 주소와 오늘 접속 수를
    if getattr(request.state, "readonly", False):
        body["vault"] = ""
        body["readonly"] = True
        body["share"] = None
        # TODO 206 ⑫ — 구성원 목록(/api/people)는 막았는데 메타의 떠난 사람 목록이 사번 · 계정을 그대로 들고 있었다.
        # 바깥에는 화면의 "떠남" 딱지에 필요한 것(이름 · 사유 · 날짜)만.
        body["people_left"] = [
            {"name": person.get("name"), "left_reason": person.get("left_reason"), "left_on": person.get("left_on")}
            for person in body.get("people_left") or []
        ]
    elif who.of(request).role in (who.LEADER, who.FAMILY):
        # 대표 PC (TODO 247) — 쓰기는 열지만 서버 폴더 경로 · 공유 접속 수는 관리자(서버 PC)의 것
        body["readonly"] = False
        body["vault"] = ""
        body["share"] = None
    else:
        body["readonly"] = False
        body["share"] = {"url": share.share_url(request.url.port), **share.visitors_today()} if share.enabled() else None
    tag = '"' + hashlib.sha1(json.dumps(body, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:20] + '"'
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers={"ETag": tag})
    response.headers["ETag"] = tag
    return body


def _meta(conn: sqlite3.Connection) -> dict:
    groups = [
        row["grp"]
        for row in conn.execute(
            "SELECT DISTINCT grp FROM project WHERE grp IS NOT NULL AND grp <> '' ORDER BY grp"
        )
    ]
    # 태그는 **실제로 붙어 있는 것만** 준다 (TODO 96).
    #
    # `tag` 표는 한 번 쓴 이름을 지우지 않는다 — 오타로 한 번 친 태그도, 나중에 떼어 낸
    # 태그도 그대로 남는다. 그 표를 그냥 읽으면 거르기 상자에 **골라도 0건인 항목**이 선다.
    # 자동완성용(`tags`)은 일·진행일지 어디든 붙어 있는 것, 우리집일의 거르기 상자용
    # (`project_tags`)은 **일에 붙어 있는 것**이다. 진행일지에만 있는 태그로 일을
    # 거르면 늘 0건이라, 두 자리는 같은 목록일 수 없다.
    tags = [
        row["name"]
        for row in conn.execute(
            "SELECT DISTINCT t.name FROM tag t"
            " WHERE EXISTS (SELECT 1 FROM project_tag pt WHERE pt.tag_id = t.id)"
            "    OR EXISTS (SELECT 1 FROM entry_tag et WHERE et.tag_id = t.id)"
            " ORDER BY t.name"
        )
    ]
    project_tags = [
        row["name"]
        for row in conn.execute(
            "SELECT DISTINCT t.name FROM tag t"
            " JOIN project_tag pt ON pt.tag_id = t.id ORDER BY t.name"
        )
    ]
    owners = [
        row["name"]
        for row in conn.execute("SELECT DISTINCT name FROM project_owner ORDER BY name")
    ]
    # 함께하는 곳 (TODO 92). 지금까지 적어 둔 가족·사람을 모아 자동완성과 거르기에 쓴다.
    partner_teams = [
        row["team"]
        for row in conn.execute(
            "SELECT DISTINCT team FROM project_partner WHERE team <> '' ORDER BY team"
        )
    ]
    partner_people = [
        row["person"]
        for row in conn.execute(
            "SELECT DISTINCT person FROM project_partner WHERE person <> '' ORDER BY person"
        )
    ]
    audiences = [
        row["audience"]
        for row in conn.execute(
            "SELECT DISTINCT audience FROM report WHERE audience IS NOT NULL AND audience <> ''"
            " ORDER BY audience"
        )
    ]
    from .. import schemas as _rules

    return {
        # 364 (E4) — 입력 한도는 서버가 정한다. 화면은 이것을 받아 쓰고, 두 곳이 어긋나면 시험(test_limits_match)이 잡는다
        "limits": {"title": _rules.TITLE_MAX, "name": settings_service.PERSON_NAME_MAX, "group": _rules.GROUP_MAX,
                   "effect_max": _rules.NUMBER_MAX, "year_min": _rules.DAY_MIN_YEAR, "year_max": _rules.DAY_MAX_YEAR},
        "statuses": [
            {"key": key, "label": label, "candidate": candidate, "collapsed": key in COLLAPSED_STATUSES}
            for key, label, candidate in STATUSES
        ],
        # 일의 속성은 설정에서 더하고 빼고 고칠 수 있다 (TODO 100).
        "types": settings_service.project_types(),
        "groups": groups,
        # 일 중 **그룹을 안 적은 것**이 있으면 [미지정] 으로 고를 수 있어야 한다.
        # 홈의 그룹별 표가 이미 그 줄을 세우고 `group=none` 으로 이어 준다 (TODO 90).
        "groups_none": conn.execute(
            "SELECT COUNT(*) AS n FROM project WHERE grp IS NULL OR TRIM(grp) = ''"
        ).fetchone()["n"] > 0,
        "tags": tags,
        # 우리집일의 태그 거르기 상자용 — 일에 실제로 붙어 있는 태그만.
        "project_tags": project_tags,
        # 일이 실제로 있는 해. 거르기 상자는 이것만 세운다 — 없는 해를 고르면 0건이다.
        "years": home_service.years(conn),
        "owners": owners,
        # 함께하는 곳 — 가족과 그쪽 담당자를 나눠 준다. 거르기는 둘 중 어느 쪽으로도 된다.
        "partner_teams": partner_teams,
        "partner_people": partner_people,
        # 지금 돌고 있는 배포본 (TODO 117). 저장소에서 실행하면 None.
        "build": buildinfo.read(),
        "audiences": audiences,
        # 가족 구성원 — 자동완성이 이것을 먼저 쓰고, 없는 이름이면 화면에서 물어본다.
        # **떠난 사람도 여기 남는다** — 빼면 지난해 담당자가 "구성원 목록에 없는 이름" 으로 잡힌다.
        "people": settings_service.known_names(),
        # 가정용 TODO 109 — 로그인 계정이 있는 가족(확인 부탁을 받을 수 있는 사람). 이름뿐이다
        "accounts": _accounts(),
        # 그중 떠난 사람 (TODO 122). 화면이 딱지를 붙이고 자동완성에서 뒤로 민다.
        # 떠난 날이 아직 오지 않은 사람(전배 예정)은 그날까지 여기 없다 (TODO 214 D8)
        "people_left": settings_service.left_people(),
        # 구성원 목록의 대표 (TODO 235) — 화면이 "대표" 딱지를 붙이고 면담 상대에서 뺀다. 이름뿐이라 바깥에 보여도 된다
        "leader": settings_service.leader_name(),
        # 가정용 TODO 38 — 역할이 대표인 사람들. "대표" 딱지는 이것을 따른다(위 leader 는 서버 PC 를 쓰는 사람 = 서버 PC 기록의 작성자)
        "leaders": settings_service.lead_names(),
        "project_code": settings_service.project_code(),
        "vault": str(get_settings().vault_dir),
        "report_cycle_days": settings_service.report_cycle_days(),  # 369 — 설정에서 고친다
        # 가족 주간 정리 요일 (0=월 … 6=일). 화면이 안내 문구에 쓴다.
        "report_weekday": settings_service.report_weekday(),
        # 일의 분류 넷 (TODO 136) — 입력 칸의 목록과 이름표. 분류 칸을 세우는 속성도 함께.
        "classifications": [
            {"key": key, "label": label, "items": lists[key]}
            for key, label, _ in CLASSIFICATIONS
            for lists in [settings_service.classifications()]
        ],
        "classified_type": settings_service.classified_type(),  # 가정용 TODO 12 — 빈 글이면 모든 일
        # 금액 단위 확인 기준선 (TODO 214 D4, 만원) — 한 칸이 이보다 크면 화면이 저장 전에 묻는다. 0 은 묻지 않음
        "effect_confirm_over": settings_service.effect_confirm_over(),
        # 마지막으로 vault 를 훑었을 때 읽지 못한 파일 · 값 (TODO 164) — 홈 · 우리집일이 늘 띄운다
        "problems": [{"path": item.rel_path, "reason": item.reason} for item in indexer.LAST_PROBLEMS],
    }


@router.get("/me")
def me(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """지금 누구인가 (TODO 233). 화면이 머리 띠("가팀원으로 접속") 와 일마다의 [수정] 단추를 정한다.

    `/api/meta` 와 따로 둔다 — meta 는 모두에게 같은 답이라 나눠 쓰고(readcache), 이것은 사람마다 다르다.
    """
    from .. import permissions, who

    user = who.of(request)
    projects = permissions.member_projects(conn, user.name) if user.role == who.MEMBER else []
    # 가정용 TODO 28 (기업용 454) — 이름으로 로그인한 사람의 내 일(담당) · 참여([담당과 역할]에만 이름). 서버 PC · 읽기 전용은 비움
    named = user.role in who.NAMED and bool(user.name)
    mine = permissions.member_projects(conn, user.name) if named else []
    joined = permissions.joined_projects(conn, user.name) if named else []
    # 가정용 TODO 5 — 로그인으로 알아본다. IP 는 보이지 않는다. login: 로그인해서 들어왔나(로그아웃 단추)
    # 가정용 TODO 41 — hosted: 인터넷 서버 모드(서버 PC 가 없다 — 화면이 서버 PC 의 카드를 감추고 대표에게 되살리기를 연다)
    return {"role": user.role, "name": user.name, "projects": projects, "mine": mine, "joined": joined, "ip": "",
            "share": share.enabled(), "login": user.role in (who.LEADER, who.FAMILY, who.VIEWER) and bool(user.name),
            "hosted": share.hosted(),
            # 가정용 TODO 70 — 이 사람의 쓰기가 남는 이름(서버 PC 는 구성원 목록의 대표, 그도 없으면 설정의 작성자). 👍 가 "내 것" 인지 화면이 본다
            "author": user.name if named else ((settings_service.current_author() or "관리자") if user.role == who.OWNER else "")}


@router.post("/reindex")
def reindex(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    from ..services import running

    from .. import heavy

    with running.track("다시 읽기", "reindex"), heavy.line():     # 화면이 진행을 본다(TODO 268) · 가정용 TODO 27 — 무거운 읽기와 한 줄로
        indexed, problems = reindex_all(conn)
    return {
        "indexed": indexed,
        # 읽지 못한 파일은 조용히 넘기지 않고 화면에 알린다.
        "problems": [{"path": item.rel_path, "reason": item.reason} for item in problems],
    }


@router.get("/running")
def running_tasks(key: str = "") -> dict:
    """지금 도는 오래 걸리는 일과 그 진행 (TODO 268) — 화면이 요청을 보낸 뒤 1초마다 본다. 끝난 일은 1분 남는다."""
    from ..services import running

    return {"tasks": running.listing(key)}

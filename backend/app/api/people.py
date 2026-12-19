"""가족 구성원.

담당자는 지금 그냥 문자열이라 `권경락` / `권 경락` / `권경락 책임` 이 따로 쌓인다.
**지금도 문제이고**, 나중에 계정을 붙일 때는 더 큰 문제가 된다.

구성원 목록은 그 앞단계다. 표준 이름을 모아 두고 자동완성이 그것을 쓰게 한다.
사번·계정 칸은 지금 비어 있는 것이 정상이다 — 로그인이 생길 때 채운다.
"""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from ..deps import get_db
from ..services import people as svc
from ..services import settings as settings_service
from ..vault.markdown import ExternalChangeError

router = APIRouter(prefix="/api/people", tags=["people"])


class Person(BaseModel):
    name: str
    employee_id: str = ""
    # 화면에서 뺀 칸 (TODO 126). **보내지 않으면 지우지 않고 그대로 둔다** —
    # 손으로 적어 둔 것이 있을 수 있고, 나중에 사내 인증을 붙이면 칸만 되살리면 된다.
    account: str | None = None
    # 떠난 날과 사유 (TODO 122). 비어 있으면 지금 있는 사람이다.
    left_on: str = ""
    left_reason: str = ""
    # 이 사람의 PC 주소 (TODO 233). **보내지 않으면 지금 값을 물려준다** — IP 칸이 없는 옛 화면이 저장해도 지워지지 않게
    ips: list[str] | None = None
    # 대표 (TODO 235) — 한 명. 보내지 않으면 지금 값을 물려준다
    leader: bool | None = None
    # 275 — 화면에서 이름 칸을 고쳤으면 옛 이름. 계정 · PC 주소 · 대표 표시를 옛 이름으로 찾아 물려준다(예전엔 새 이름으로 찾아 잃었다)
    former: str | None = None
    # 가정용 TODO 5 — admin · member · viewer. 보내지 않으면 지금 값을 물려준다
    role: str | None = None


class PeopleUpdate(BaseModel):
    people: list[Person]


class AddPerson(BaseModel):
    name: str


class Rename(BaseModel):
    old: str
    new: str


class Handover(BaseModel):
    old: str
    # 받을 사람 — 352: 일마다 다르게 주면(`assignments`) 그쪽이 먼저, 여기는 접수 일리더 · 나머지의 기본
    new: str = ""
    # 끝난 일까지 바꿀지. 기본은 **바꾸지 않는다** — 지난 성과는 사실이다.
    include_finished: bool = False
    # 352 — 일 번호 → 받을 사람. 빈 값이면 그 일은 넘기지 않는다
    assignments: dict[str, str] | None = None
    # 352 — 인수인계 메모(선택). 넘긴 일마다 진행일지 "(담당) A → B" 줄에 함께 남는다
    memo: str | None = None


@router.get("")
def list_people(conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return svc.overview(conn)


# 설정 파일을 쓰는 끝점은 쓰기 잠금 안에서 (TODO 202 ㉓) — `get_db` 가 쓰기 요청의 차례를 세운다.
# 잠금 밖이면 구성원 목록 저장과 기록 추가(구성원 목록에 이름을 더한다)가 겹칠 때 한쪽이 사라졌다.

@router.put("")
def replace_people(payload: PeopleUpdate, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    # 화면이 안 보내는 칸(account, TODO 126 · ips, TODO 233)은 지금 값을 물려준다.
    current = {person["name"]: person for person in settings_service.people()}
    rows = []
    renamed: list[tuple[str, str]] = []
    for person in payload.people:
        row = person.model_dump()
        former = (row.pop("former", None) or "").strip()
        kept = current.get(former or row["name"].strip(), {}) or current.get(row["name"].strip(), {})
        if row.get("account") is None:
            row["account"] = kept.get("account", "")
        if row.get("ips") is None:
            row["ips"] = list(kept.get("ips") or [])
        if row.get("leader") is None:
            row["leader"] = bool(kept.get("leader"))
        if row.get("role") is None:
            row["role"] = kept.get("role") or ""
        if former and former != row["name"].strip():
            renamed.append((former, row["name"].strip()))
        rows.append(row)
    # 대표 PC 에서는 대표 지정 · 대표 PC 주소 · 대표의 떠난 날을 바꾸지 않는다 (TODO 247) — 관리자(서버 PC)의 일
    from .. import permissions, who

    if who.of(request).role == who.LEADER and \
            permissions.leader_signature(rows) != permissions.leader_signature(settings_service.people()):
        raise HTTPException(status_code=403, detail=permissions.ADMIN_ONLY_DETAIL)
    user = who.of(request)
    if user.role == who.LEADER and user.name and (current.get(user.name) or {}).get("role") == "admin":
        # 가정용 TODO 5 — 로그인한 관리자가 자기를 관리자에서 내리면 그 자리에서 잠긴다
        mine = next((row for row in rows if row["name"].strip() == user.name), None)
        if mine is None or (mine.get("role") or "admin") != "admin" or str(mine.get("left_on") or "").strip():
            raise HTTPException(status_code=403, detail="로그인한 자기 자신을 관리자에서 빼거나 구성원 목록에서 지울 수 없습니다 — 서버 PC 나 다른 관리자가 합니다.")
    try:
        saved = settings_service.save({"people": rows})["people"]
    except ValueError as exc:  # 틀린 떠난 날 · 겹친 이름 (TODO 205)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    from ..services import auth

    for old, new in renamed:
        auth.rename(old, new)
    return {"people": _with_password(saved)}


def _with_password(people: list[dict]) -> list[dict]:
    """구성원 목록 줄마다 비밀번호를 정했는지만 (가정용 TODO 5) — 해시는 내보내지 않는다."""
    from ..services import auth

    have = auth.names_with_password()
    return [{**person, "has_password": person["name"] in have} for person in people]


class PasswordIn(BaseModel):
    name: str
    password: str | None = None      # 비우면 비밀번호를 지운다(그 사람은 로그인할 수 없다)


@router.post("/password")
def set_password(payload: PasswordIn, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """가정용 TODO 5 — 관리자가 구성원의 비밀번호를 정한다 · 지운다. 바꾸면 그 사람의 다른 기기는 로그아웃된다."""
    from ..services import auth

    name = payload.name.strip()
    if name not in {person["name"] for person in settings_service.people()}:
        raise HTTPException(status_code=404, detail="구성원 목록에 없는 이름입니다.")
    if payload.password:
        try:
            auth.set_password(name, payload.password)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"name": name, "has_password": True}
    from .. import share

    if share.hosted():
        # 가정용 TODO 41 — 인터넷 서버에는 서버 PC 가 없다: 로그인할 수 있는 대표가 하나도 남지 않으면 아무도 못 들어온다
        # (그때는 설치 열쇠로 다시 정해야 한다). 마지막 대표의 비밀번호는 지우지 못하게 한다
        people = {person["name"]: person for person in settings_service.people()}
        others = [other for other in auth.names_with_password() if other != name and (people.get(other) or {}).get("role") == "admin"
                  and not settings_service.has_left(people[other])]
        if (people.get(name) or {}).get("role") == "admin" and auth.has_password(name) and not others:
            raise HTTPException(status_code=400, detail="로그인할 수 있는 대표가 한 명은 있어야 합니다 — 다른 대표의 비밀번호를 먼저 정한 뒤 지워 주세요.")
    auth.clear_password(name)
    return {"name": name, "has_password": False}


@router.get("/visitors")
def visitors() -> dict:
    """오늘 바깥에서 접속한 주소 · 누구로 알아봤는지 (TODO 233) — 설정 → 구성원 목록에서 등록 안 된 주소를 사람에게 붙인다.

    `/api/people` 아래라 바깥(구성원 · 읽기)에는 막혀 있다(share.BLOCKED_PREFIXES).
    """
    from .. import share, who

    mapping = who.ip_map()
    items = []
    for item in share.visitor_list():
        try:
            ip = who.normalize_ip(item["ip"])
        except ValueError:
            continue
        items.append({**item, "ip": ip, "name": mapping.get(ip, "")})
    return {"items": items}


@router.post("", status_code=201)
def add_person(payload: AddPerson, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """화면에서 "구성원 목록에 없는 이름입니다 — 추가할까요?" 에 예를 눌렀을 때."""
    try:
        return {"people": settings_service.add_person(payload.name)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/handover")
def handover_targets(old: str, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """352 — 넘기기 창에 보일 끝나지 않은 일."""
    return {"projects": svc.handover_targets(conn, old)}


@router.post("/handover")
def handover(payload: Handover, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """담당자를 넘긴다 (TODO 122). 표기 통일(`/rename`)과 뜻이 다르다."""
    try:
        return svc.handover(
            conn, payload.old, payload.new, include_finished=payload.include_finished,
            assignments=payload.assignments, memo=payload.memo or "",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/rename")
def rename(payload: Rename, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """이미 쓰인 표기를 한 번에 바꾼다 (일 파일까지 반영)."""
    try:
        return svc.rename_owner(conn, payload.old, payload.new)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalChangeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

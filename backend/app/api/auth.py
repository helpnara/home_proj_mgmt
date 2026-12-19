"""로그인 · 로그아웃 (가정용 TODO 5). 서버 PC 는 로그인 없이 관리자라 이 끝점을 쓰지 않는다."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from .. import share, who
from ..services import auth
from ..services import logins
from ..services import settings as settings_service

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginIn(BaseModel):
    name: str
    password: str


def _people_who_can_log_in() -> list[dict]:
    have = auth.names_with_password()
    return [p for p in settings_service.people() if p["name"] in have and not settings_service.has_left(p)]


@router.get("/names")
def names() -> dict:
    """로그인 화면의 이름 고르기 — 비밀번호를 정한 지금 있는 사람만. 가족끼리 쓰는 도구라 이름은 보여 준다(사용자 결정).

    가정용 TODO 41 — **인터넷 서버에서는 내주지 않는다**(누구나 여는 주소다 — 이름은 직접 적는다). `typed` 로 화면이 안다."""
    if share.hosted():
        return {"names": [], "typed": True, "min_length": auth.min_length()}
    return {"names": [p["name"] for p in _people_who_can_log_in()], "typed": False, "min_length": auth.min_length()}


def set_login_cookie(response: Response, name: str) -> None:
    # 인터넷 서버는 https 뿐이다 — 쿠키도 https 로만 보내게(Secure). 집 PC 판은 http 라 붙이면 로그인이 안 된다
    response.set_cookie(auth.COOKIE, auth.make_token(name), max_age=auth.MAX_AGE, httponly=True, samesite="lax", path="/",
                        secure=share.hosted())


def _loose(text: str) -> str:
    """띄어쓰기 · 영문 대소문자를 뺀 이름 — 손으로 적는 로그인에서 "권 경락" · "KIM"처럼 적어도 같은 사람으로 본다."""
    return "".join(text.split()).casefold()


def _find(name: str) -> dict | None:
    """가정용 TODO 42 — 적은 이름의 사람. 글자 그대로 맞는 사람이 먼저고, 없으면 띄어쓰기 · 대소문자만 다른 **한 사람**.
    둘 이상이 걸리면(이름이 그만큼 비슷한 가족) 아무도 아니다 — 엉뚱한 사람의 틀린 횟수를 올리지 않게."""
    people = _people_who_can_log_in()
    exact = next((p for p in people if p["name"] == name), None)
    if exact is not None:
        return exact
    key = _loose(name)
    near = [p for p in people if key and _loose(p["name"]) == key]
    return near[0] if len(near) == 1 else None


def _check(name: str, password: str, request: Request) -> dict:
    """이름 · 비밀번호가 맞으면 그 사람(구성원 목록의 줄 — 쿠키 · 답에는 **그 줄의 이름**을 쓴다). 틀리면 401, 잠겼으면 429."""
    ip = share.client_ip(request)
    person = _find(name)
    known = person["name"] if person is not None else ""
    agent = request.headers.get("user-agent")
    try:
        # 없는 이름 · 비밀번호를 안 정한 이름도 틀린 시도로 센다(이름 찾기 막기)
        auth.verify(known, password, ip)
    except PermissionError as exc:
        logins.record("locked", known, ip, agent)   # 가정용 TODO 48 — 로그인 기록(적어 넣은 이름은 목록에 있을 때만 적는다)
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except ValueError as exc:
        logins.record("fail", known, ip, agent)
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    return person  # type: ignore[return-value]


@router.post("/login")
def login(payload: LoginIn, request: Request, response: Response) -> dict:
    person = _check(payload.name.strip(), payload.password, request)
    name = person["name"]
    if auth.below_rule(payload.password):
        # 가정용 TODO 41 · 45 — 지금 규칙에 맞지 않는 비밀번호(집 PC 판의 짧은 것 · 규칙이 생기기 전에 정한 것)로는 들어오지 못한다.
        # 맞기는 하므로 그 자리에서 새로 정하게 한다(`/api/auth/password` — 지금 비밀번호를 한 번 더 확인한다). 규칙에 맞으면 평소처럼
        logins.record("change", name, share.client_ip(request), request.headers.get("user-agent"))
        return {"name": name, "change": True, "min_length": auth.min_length()}
    set_login_cookie(response, name)
    logins.record("ok", name, share.client_ip(request), request.headers.get("user-agent"))
    role = who.ROLE_OF.get(person.get("role") or "member", who.FAMILY)
    return {"name": name, "role": role}


class PasswordChangeIn(BaseModel):
    name: str = ""          # 로그인한 사람은 비워도 된다(자기 것만 바꾼다)
    current: str
    new: str


@router.post("/password")
def change_password(payload: PasswordChangeIn, request: Request, response: Response) -> dict:
    """가정용 TODO 41 — **본인이** 비밀번호를 바꾼다(지금 비밀번호를 알아야 한다). 바꾸면 다른 기기는 모두 로그아웃되고
    이 기기는 새 쿠키로 이어진다. 로그인 전(짧은 비밀번호를 새로 정할 때)에도 쓴다 — 그래서 이름을 받는다."""
    user = who.of(request)
    name = user.name if user.role in who.NAMED and user.name else payload.name.strip()
    person = _check(name, payload.current, request)
    name = person["name"]
    if payload.new == payload.current:
        raise HTTPException(status_code=400, detail="지금 비밀번호와 다른 것으로 정해 주세요.")
    try:
        auth.set_password(name, payload.new)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    set_login_cookie(response, name)
    logins.record("password", name, share.client_ip(request), request.headers.get("user-agent"))
    return {"name": name, "role": who.ROLE_OF.get(person.get("role") or "member", who.FAMILY)}


@router.post("/logout-all")
def logout_all(request: Request, response: Response) -> dict:
    """가정용 TODO 41 — 내 모든 기기에서 로그아웃(잃어버린 휴대폰 · 남의 PC 에 남긴 로그인). 비밀번호는 그대로다."""
    user = who.of(request)
    if user.role not in who.NAMED or not user.name:
        raise HTTPException(status_code=401, detail="로그인한 사람만 할 수 있습니다.")
    auth.bump_stamp(user.name)
    logins.record("logout-all", user.name, share.client_ip(request), request.headers.get("user-agent"))
    response.delete_cookie(auth.COOKIE, path="/", secure=share.hosted(), httponly=True, samesite="lax")
    return {"ok": True}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    # 가정용 TODO 48 — 쿠키만 지우면 같은 값(베껴 간 쿠키)은 만료일까지 통한다. 이 기기의 표를 서버에서도 버린다
    auth.revoke(request.cookies.get(auth.COOKIE))
    response.delete_cookie(auth.COOKIE, path="/", secure=share.hosted(), httponly=True, samesite="lax")
    return {"ok": True}


# ── 로그인 기록 (가정용 TODO 48) — `/api/auth/` 는 로그인 전에도 열려 있어 따로 둔다 ─────────────────
logins_router = APIRouter(prefix="/api/logins", tags=["auth"])


@logins_router.get("")
def recent_logins(request: Request) -> dict:
    """최근 로그인 기록 — 대표(인터넷 서버) · 관리자(서버 PC)만. 길목(`main.readonly_share`)이 구성원 · 보기만 · 로그인 전을 먼저 막는다."""
    user = who.of(request)
    if user.role not in (who.OWNER, who.LEADER):
        raise HTTPException(status_code=403, detail="대표만 볼 수 있습니다.")
    return {"items": logins.recent(50)}

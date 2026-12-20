"""로그인 · 로그아웃 (가정용 TODO 5). 서버 PC 는 로그인 없이 관리자라 이 끝점을 쓰지 않는다."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from .. import share, who
from ..services import auth
from ..services import logins
from ..services import second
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


def _role(person: dict) -> str:
    return who.ROLE_OF.get(person.get("role") or "member", who.FAMILY)


def _trust_cookie(response: Response, name: str) -> None:
    """가정용 TODO 58 — "이 기기에서는 30일 동안 묻지 않기". 로그인 길(`/api/auth/`)에만 실어 보낸다."""
    token = second.make_trust(name)
    if token:
        response.set_cookie(second.COOKIE, token, max_age=second.TRUST_AGE, httponly=True, samesite="lax", path="/api/auth",
                            secure=share.hosted())


@router.post("/login")
def login(payload: LoginIn, request: Request, response: Response) -> dict:
    person = _check(payload.name.strip(), payload.password, request)
    name = person["name"]
    change = auth.below_rule(payload.password)
    if second.available():
        # 가정용 TODO 58 — 비밀번호가 맞아도 여기서 쿠키를 주지 않는다. 화면이 표를 들고 다음 걸음(코드 · 켜기)으로 간다
        if second.enabled(name):
            if not second.trusted(name, request.cookies.get(second.COOKIE)):
                return {"name": name, "step": "code", "ticket": second.make_ticket("login", name, {"c": change})}
        elif second.required(person):
            secret = second.new_secret()
            return {"name": name, "step": "setup", "secret": secret, "uri": second.uri(secret, name),
                    "ticket": second.make_ticket("enroll", name, {"t": secret, "c": change, "l": True})}
    if change:
        # 가정용 TODO 41 · 45 — 지금 규칙에 맞지 않는 비밀번호(집 PC 판의 짧은 것 · 규칙이 생기기 전에 정한 것)로는 들어오지 못한다.
        # 맞기는 하므로 그 자리에서 새로 정하게 한다(`/api/auth/password` — 지금 비밀번호를 한 번 더 확인한다). 규칙에 맞으면 평소처럼
        logins.record("change", name, share.client_ip(request), request.headers.get("user-agent"))
        return {"name": name, "change": True, "min_length": auth.min_length()}
    set_login_cookie(response, name)
    logins.record("ok", name, share.client_ip(request), request.headers.get("user-agent"))
    return {"name": name, "role": _role(person)}


# ── 2단계 인증 (가정용 TODO 58) ───────────────────────────────────────────────
class CodeIn(BaseModel):
    ticket: str
    code: str
    remember: bool = False


def _ticket(token: str, kind: str) -> tuple[dict, dict]:
    """표가 맞으면 (표의 내용, 그 사람). 낡았거나 그 사람이 로그인할 수 없게 됐으면 401."""
    opened = second.open_ticket(token, kind) if second.available() else None
    person = next((p for p in _people_who_can_log_in() if p["name"] == opened["n"]), None) if opened else None
    if opened is None or person is None:
        raise HTTPException(status_code=401, detail=second.STALE)
    return opened, person


def _guard(name: str, request: Request) -> tuple[str, str | None]:
    """코드를 받기 전에 — 이 주소 · 이 사람이 잠겨 있으면 429. (주소, 기기)를 돌려준다."""
    ip, agent = share.client_ip(request), request.headers.get("user-agent")
    if auth.is_locked(name, ip):
        logins.record("locked", name, ip, agent)
        raise HTTPException(status_code=429, detail=auth.LOCKED)
    return ip, agent


def _wrong_code(name: str, ip: str, agent: str | None) -> HTTPException:
    auth.note_failure(name, ip)
    logins.record("second-fail", name, ip, agent)
    return HTTPException(status_code=401, detail=second.WRONG_CODE)


def _finish(opened: dict, person: dict, payload: CodeIn, request: Request, response: Response, extra: dict | None = None) -> dict:
    """두 걸음을 모두 지났다 — 로그인 쿠키를 준다. 비밀번호가 규칙에 못 미치면 쿠키 대신 "새로 정하기"로 보낸다."""
    name = person["name"]
    ip, agent = share.client_ip(request), request.headers.get("user-agent")
    if payload.remember:
        _trust_cookie(response, name)
    if opened.get("c"):
        logins.record("change", name, ip, agent)
        return {"name": name, "change": True, "min_length": auth.min_length(), "passed": second.make_ticket("passed", name), **(extra or {})}
    set_login_cookie(response, name)
    logins.record("ok", name, ip, agent)
    return {"name": name, "role": _role(person), **(extra or {})}


@router.post("/login/code")
def login_code(payload: CodeIn, request: Request, response: Response) -> dict:
    """둘째 걸음 — 인증 앱의 6자리(또는 복구 코드). 맞으면 로그인된다."""
    opened, person = _ticket(payload.ticket, "login")
    name = person["name"]
    ip, agent = _guard(name, request)
    used = second.check_code(name, payload.code)
    if used is None:
        raise _wrong_code(name, ip, agent)
    extra = {}
    if used == "recovery":
        logins.record("second-recovery", name, ip, agent)
        extra = {"recovery_left": second.status(name)["recovery_left"]}
    return _finish(opened, person, payload, request, response, extra)


@router.post("/login/setup")
def login_setup(payload: CodeIn, request: Request, response: Response) -> dict:
    """대표가 로그인하다가 그 자리에서 2단계를 켠다 — 인증 앱에 넣은 열쇠로 만든 6자리가 맞으면 켜지고 로그인된다."""
    opened, person = _ticket(payload.ticket, "enroll")
    name = person["name"]
    if not opened.get("l") or second.enabled(name):
        raise HTTPException(status_code=401, detail=second.STALE)
    ip, agent = _guard(name, request)
    step = second.matching_step(str(opened.get("t") or ""), payload.code)
    if step is None:
        raise _wrong_code(name, ip, agent)
    codes = second.enable(name, str(opened["t"]), step)
    logins.record("second-on", name, ip, agent)
    return _finish(opened, person, payload, request, response, {"recovery": codes})


def _me(request: Request) -> dict:
    """로그인한 사람(구성원 목록의 줄). 아니면 401. 인터넷 서버가 아니면 404 — 집 PC 판에는 2단계가 없다."""
    if not second.available():
        raise HTTPException(status_code=404, detail="2단계 인증은 인터넷 서버에서만 씁니다.")
    user = who.of(request)
    person = next((p for p in _people_who_can_log_in() if p["name"] == user.name), None) if user.role in who.NAMED and user.name else None
    if person is None:
        raise HTTPException(status_code=401, detail="로그인한 사람만 할 수 있습니다.")
    return person


@router.get("/second")
def second_status(request: Request) -> dict:
    user = who.of(request)
    if not second.available() or user.role not in who.NAMED or not user.name:
        return {"available": False, "enabled": False, "required": False, "recovery_left": 0, "trusted": 0, "since": ""}
    person = next((p for p in _people_who_can_log_in() if p["name"] == user.name), None)
    return {"available": True, "required": second.required(person), **second.status(user.name)}


class SecondStartIn(BaseModel):
    password: str


@router.post("/second/start")
def second_start(payload: SecondStartIn, request: Request) -> dict:
    """켜기(또는 새 휴대폰으로 다시 등록)를 시작한다 — 비밀번호를 한 번 더 확인하고 인증 앱에 넣을 열쇠를 준다. 아직 켜진 것은 아니다."""
    name = _me(request)["name"]
    _check(name, payload.password, request)
    secret = second.new_secret()
    return {"secret": secret, "uri": second.uri(secret, name), "ticket": second.make_ticket("enroll", name, {"t": secret})}


class SecondCodeIn(BaseModel):
    ticket: str = ""
    code: str
    password: str = ""


@router.post("/second/enable")
def second_enable(payload: SecondCodeIn, request: Request) -> dict:
    name = _me(request)["name"]
    opened = second.open_ticket(payload.ticket, "enroll")
    if opened is None or opened.get("n") != name:
        raise HTTPException(status_code=401, detail="시간이 지났습니다 — [2단계 인증 켜기]부터 다시 해 주세요.")
    ip, agent = _guard(name, request)
    step = second.matching_step(str(opened.get("t") or ""), payload.code)
    if step is None:
        raise _wrong_code(name, ip, agent)
    codes = second.enable(name, str(opened["t"]), step)
    logins.record("second-on", name, ip, agent)
    return {"recovery": codes, **second.status(name)}


@router.post("/second/disable")
def second_disable(payload: SecondCodeIn, request: Request, response: Response) -> dict:
    """끈다 — 비밀번호와 지금 코드(또는 복구 코드)가 모두 맞아야 한다. 대표는 끌 수 없다(다시 등록은 된다)."""
    person = _me(request)
    name = person["name"]
    if second.required(person):
        raise HTTPException(status_code=400, detail="대표는 2단계 인증을 끌 수 없습니다 — 휴대폰을 바꿨으면 [다시 등록]을 해 주세요.")
    _check(name, payload.password, request)
    ip, agent = _guard(name, request)
    if second.check_code(name, payload.code) is None:
        raise _wrong_code(name, ip, agent)
    second.disable(name)
    logins.record("second-off", name, ip, agent)
    response.delete_cookie(second.COOKIE, path="/api/auth", secure=share.hosted(), httponly=True, samesite="lax")
    return {"ok": True, **second.status(name)}


@router.post("/second/recovery")
def second_recovery(payload: SecondCodeIn, request: Request) -> dict:
    """복구 코드를 새로 만든다(옛 것은 모두 못 쓴다) — 지금 6자리가 맞아야 한다."""
    name = _me(request)["name"]
    ip, agent = _guard(name, request)
    if second.check_code(name, payload.code, allow_recovery=False) is None:
        raise _wrong_code(name, ip, agent)
    return {"recovery": second.new_recovery(name), **second.status(name)}


@router.post("/second/forget-devices")
def second_forget(request: Request, response: Response) -> dict:
    """기억해 둔 기기를 모두 잊는다 — 다음 로그인부터 어느 기기든 코드를 묻는다."""
    name = _me(request)["name"]
    second.forget_devices(name)
    response.delete_cookie(second.COOKIE, path="/api/auth", secure=share.hosted(), httponly=True, samesite="lax")
    return {"ok": True, **second.status(name)}


class SecondResetIn(BaseModel):
    name: str


@router.post("/second/reset")
def second_reset(payload: SecondResetIn, request: Request) -> dict:
    """대표가 다른 사람의 2단계를 꺼 준다(휴대폰을 잃었을 때). 자기 것은 여기서 끄지 못한다."""
    me = _me(request)
    if who.of(request).role != who.LEADER:
        raise HTTPException(status_code=403, detail="대표만 할 수 있습니다.")
    name = payload.name.strip()
    if name == me["name"]:
        raise HTTPException(status_code=400, detail="자기 것은 [비밀번호] 창에서 다시 등록해 주세요.")
    if not second.disable(name):
        raise HTTPException(status_code=404, detail="2단계 인증을 켠 사람이 아닙니다.")
    logins.record("second-reset", name, share.client_ip(request), request.headers.get("user-agent"))
    return {"name": name, "has_second": False}


class PasswordChangeIn(BaseModel):
    name: str = ""          # 로그인한 사람은 비워도 된다(자기 것만 바꾼다)
    current: str
    new: str
    passed: str = ""        # 가정용 TODO 58 — 로그인 전에 바꿀 때: 둘째 걸음을 지났다는 표


@router.post("/password")
def change_password(payload: PasswordChangeIn, request: Request, response: Response) -> dict:
    """가정용 TODO 41 — **본인이** 비밀번호를 바꾼다(지금 비밀번호를 알아야 한다). 바꾸면 다른 기기는 모두 로그아웃되고
    이 기기는 새 쿠키로 이어진다. 로그인 전(짧은 비밀번호를 새로 정할 때)에도 쓴다 — 그래서 이름을 받는다."""
    user = who.of(request)
    name = user.name if user.role in who.NAMED and user.name else payload.name.strip()
    person = _check(name, payload.current, request)
    name = person["name"]
    if second.available() and not (user.role in who.NAMED and user.name == name):
        # 가정용 TODO 58 — 로그인 전에 비밀번호를 바꾸면 그 자리에서 쿠키를 받는다. 2단계를 건너뛰는 길이 되지 않게:
        # 켠 사람(그리고 반드시 켜야 하는 대표)은 둘째 걸음을 지났다는 표나 기억한 기기가 있어야 한다
        passed = second.open_ticket(payload.passed, "passed")
        cleared = (passed is not None and passed.get("n") == name) or second.trusted(name, request.cookies.get(second.COOKIE))
        if (second.enabled(name) or second.required(person)) and not cleared:
            raise HTTPException(status_code=401, detail="2단계 인증이 필요합니다 — 로그인 화면에서 처음부터 다시 해 주세요.")
    if payload.new == payload.current:
        raise HTTPException(status_code=400, detail="지금 비밀번호와 다른 것으로 정해 주세요.")
    try:
        auth.set_password(name, payload.new)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    set_login_cookie(response, name)
    logins.record("password", name, share.client_ip(request), request.headers.get("user-agent"))
    return {"name": name, "role": _role(person)}


@router.post("/logout-all")
def logout_all(request: Request, response: Response) -> dict:
    """가정용 TODO 41 — 내 모든 기기에서 로그아웃(잃어버린 휴대폰 · 남의 PC 에 남긴 로그인). 비밀번호는 그대로다."""
    user = who.of(request)
    if user.role not in who.NAMED or not user.name:
        raise HTTPException(status_code=401, detail="로그인한 사람만 할 수 있습니다.")
    auth.bump_stamp(user.name)
    second.forget_devices(user.name)   # 가정용 TODO 58 — 기억해 둔 기기도 모두 잊는다(도장이 바뀌어 어차피 못 쓴다)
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

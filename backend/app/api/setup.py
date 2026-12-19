"""처음 설정 · 대표 비밀번호 되찾기 (가정용 TODO 41 — 인터넷 서버 모드에서만, `services/setup.py`)."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from .. import share, who
from ..deps import get_db
from ..services import setup as svc

router = APIRouter(prefix="/api/setup", tags=["setup"])


def _hosted() -> None:
    if not share.hosted():
        raise HTTPException(status_code=404, detail="이 서버에는 처음 설정이 없습니다 — 집 PC 판은 서버 PC 에서 설정합니다.")


def _unlocked(request: Request) -> None:
    _hosted()
    if who.of(request).role != who.SETUP:
        raise HTTPException(status_code=403, detail="설치 열쇠를 먼저 넣어 주세요(2시간이 지나면 다시 넣습니다).")


@router.get("/state")
def state(request: Request) -> dict:
    """화면이 무엇을 보일지 — 인터넷 서버인가 · 처음 설정이 남았나 · 설치 열쇠를 넣었나. 이름 같은 자료는 주지 않는다."""
    hosted = share.hosted()
    return {"hosted": hosted, "needed": svc.needed(), "available": svc.available(),
            "unlocked": hosted and who.of(request).role == who.SETUP}


class KeyIn(BaseModel):
    key: str


@router.post("/unlock")
def unlock(payload: KeyIn, request: Request, response: Response) -> dict:
    _hosted()
    from ..services import logins

    ip, agent = share.client_ip(request), request.headers.get("user-agent")
    try:
        token = svc.unlock(payload.key, ip)
    except LookupError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except PermissionError as exc:
        logins.record("setup-fail", "", ip, agent)   # 가정용 TODO 48 — 설치 열쇠를 두드린 것도 로그인 기록에
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except ValueError as exc:
        logins.record("setup-fail", "", ip, agent)
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    logins.record("setup-ok", "", ip, agent)
    response.set_cookie(svc.COOKIE, token, max_age=svc.MAX_AGE, httponly=True, samesite="strict", path="/", secure=True)
    return {"unlocked": True, "needed": svc.needed()}


@router.get("/people")
def people(request: Request) -> dict:
    """대표로 정할 사람 고르기 — 백업을 올렸으면 그 구성원 목록."""
    _unlocked(request)
    from ..services import auth

    return {"people": svc.candidates(), "needed": svc.needed(), "min_length": auth.min_length()}


class LeaderIn(BaseModel):
    name: str
    password: str


@router.post("/leader")
def leader(payload: LeaderIn, request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """대표를 정한다(이름 + 비밀번호) — 끝나면 그 대표로 로그인되고 설정 쿠키는 지운다."""
    _unlocked(request)
    try:
        name = svc.set_leader(payload.name, payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    from .auth import set_login_cookie

    set_login_cookie(response, name)
    response.delete_cookie(svc.COOKIE, path="/", secure=True, httponly=True, samesite="strict")
    return {"name": name, "role": who.LEADER}


@router.post("/lock")
def lock(response: Response) -> dict:
    """설정을 그만둔다 — 설정 쿠키를 지운다."""
    response.delete_cookie(svc.COOKIE, path="/", secure=True, httponly=True, samesite="strict")
    return {"ok": True}

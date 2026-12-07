"""로그인 · 로그아웃 (가정용 TODO 5). 서버 PC 는 로그인 없이 관리자라 이 끝점을 쓰지 않는다."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from .. import who
from ..services import auth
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
    """로그인 화면의 이름 고르기 — 비밀번호를 정한 지금 있는 사람만. 가족끼리 쓰는 도구라 이름은 보여 준다(사용자 결정)."""
    return {"names": [p["name"] for p in _people_who_can_log_in()]}


@router.post("/login")
def login(payload: LoginIn, request: Request, response: Response) -> dict:
    name = payload.name.strip()
    ip = request.client.host if request.client else "?"
    person = next((p for p in _people_who_can_log_in() if p["name"] == name), None)
    try:
        if person is None:
            auth.login("", payload.password, ip)   # 없는 이름도 틀린 시도로 센다(이름 찾기 막기)
        token = auth.login(name, payload.password, ip)
    except PermissionError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    response.set_cookie(auth.COOKIE, token, max_age=auth.MAX_AGE, httponly=True, samesite="lax", path="/")
    role = who.ROLE_OF.get(person.get("role") or "member", who.FAMILY)  # type: ignore[union-attr]
    return {"name": name, "role": role}


@router.post("/logout")
def logout(response: Response) -> dict:
    response.delete_cookie(auth.COOKIE, path="/")
    return {"ok": True}


"""휴대폰 알림(웹 푸시) — 이 기기에서 켜고 끄기 · 받을 종류 · 시험 알림 (가정용 TODO 109)."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .. import who
from ..services import push as svc

router = APIRouter(prefix="/api/push", tags=["push"])

NEED_NAME = "이름으로 로그인한 뒤에 알림을 켤 수 있습니다."


def _name(request: Request) -> str:
    user = who.of(request)
    return user.name if user.role in who.NAMED and user.name else ""


@router.get("")
def state(request: Request, endpoint: str = "") -> dict:
    """알림을 쓸 수 있나 · 서버 공개 열쇠 · 내 기기 수 · 받을 종류. `endpoint` 를 주면 이 기기가 적혀 있는지도."""
    name = _name(request)
    if not svc.available() or not name:
        return {"available": False, "reason": "" if svc.available() else "server", "key": "", "devices": 0, "here": False, "prefs": dict(svc.PREFS)}
    mine = svc.devices(name)
    return {"available": True, "reason": "", "key": svc.public_key(), "devices": len(mine),
            "here": bool(endpoint) and any(item["endpoint"] == endpoint for item in mine), "prefs": svc.prefs(name),
            "digest_hour": svc.DIGEST_HOUR}


class Keys(BaseModel):
    p256dh: str = Field(max_length=200)
    auth: str = Field(max_length=100)


class SubscribeIn(BaseModel):
    endpoint: str = Field(max_length=1000)
    keys: Keys
    ua: str = Field(default="", max_length=300)


@router.post("/subscribe")
def subscribe(payload: SubscribeIn, request: Request) -> dict:
    name = _name(request)
    if not name:
        raise HTTPException(status_code=400, detail=NEED_NAME)
    if not svc.available():
        raise HTTPException(status_code=503, detail="이 서버에는 알림 부품이 없습니다.")
    try:
        count = svc.subscribe(name, payload.endpoint, payload.keys.p256dh, payload.keys.auth, payload.ua, request.headers.get("origin") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"devices": count}


class EndpointIn(BaseModel):
    endpoint: str = Field(max_length=1000)


@router.post("/unsubscribe")
def unsubscribe(payload: EndpointIn, request: Request) -> dict:
    name = _name(request)
    if not name:
        raise HTTPException(status_code=400, detail=NEED_NAME)
    return {"devices": svc.unsubscribe(name, payload.endpoint)}


class PrefsIn(BaseModel):
    now: bool | None = None
    mine: bool | None = None
    digest: bool | None = None


@router.put("/prefs")
def set_prefs(payload: PrefsIn, request: Request) -> dict:
    name = _name(request)
    if not name:
        raise HTTPException(status_code=400, detail=NEED_NAME)
    return {"prefs": svc.set_prefs(name, payload.model_dump())}


@router.post("/test")
def test(request: Request) -> dict:
    """내 기기들에 시험 알림을 보낸다 — 켠 뒤 실제로 오는지 바로 본다."""
    name = _name(request)
    if not name:
        raise HTTPException(status_code=400, detail=NEED_NAME)
    svc.remember_contact(request.headers.get("origin") or "")
    return svc.send(name, "느린 가족", f"{name} 님, 알림이 잘 옵니다.", "/#/", "test")

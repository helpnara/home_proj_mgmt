"""팀원 면담 (TODO 182). 역량 이력과 다른 표 · 다른 폴더 — 통합 검색 · AI 요약 · 내보내기에 넣지 않는다."""
from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from ..deps import RowId, get_db
from ..services import meetings as svc
from .. import who
from ..vault.paths import FileInUseError, InvalidDateError

router = APIRouter(prefix="/api/meetings", tags=["meetings"])


class MeetingIn(BaseModel):
    person: str | None = None
    date: str | None = None
    kind: str | None = None
    summary: str | None = None
    # 하기로 한 것 — [{"text": "…", "done": "2026-10-03" | null}]
    followups: list[Any] | None = None
    next_date: str | None = None
    body: str | None = None

    # 348 — 연 때의 수정 시각. 그 뒤 다른 창 · 사람이 먼저 고쳤으면 409(말없이 덮지 않게)
    base_updated_at: str | None = None

    def changes(self) -> dict:
        return self.model_dump(exclude_unset=True, exclude={"base_updated_at"})


@router.get("")
def list_meetings(
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    person: str | None = None,
    year: str | None = Query(None, pattern=r"^(\d{4})?$"),
) -> dict:
    user = who.of(request)
    if user.role == who.MEMBER:
        # 팀원은 **자기 면담만** (TODO 233 ⑤ — 182 · 191 의 "팀장만" 을 본인에게는 연다). 다른 사람을 물어도 자기 것만 준다
        return {
            "items": svc.listing(conn, person=user.name, year=year or None),
            "open_followups": [item for item in svc.open_followups(conn) if item["person"] == user.name],
        }
    return {
        "items": svc.listing(conn, person=person or None, year=year or None),
        # 팀 전체의 아직 닫지 않은 "하기로 한 것" — 사람을 고르지 않았을 때 화면이 세운다
        "open_followups": svc.open_followups(conn),
    }


@router.post("", status_code=201)
def create_meeting(payload: MeetingIn, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    notes: list[str] = []
    try:
        # warnings — 명부에 없는 이름 · 떠난 사람 · 미래 면담일 (TODO 214, 막지 않는다)
        return {"id": svc.create(conn, payload.model_dump(), notes), "warnings": notes}
    except (InvalidDateError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/{meeting_id}")
def update_meeting(meeting_id: RowId, payload: MeetingIn, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    notes: list[str] = []
    if payload.base_updated_at:
        current = conn.execute("SELECT updated_at FROM meeting WHERE id = ?", (meeting_id,)).fetchone()
        if current is not None and current["updated_at"] and current["updated_at"] != payload.base_updated_at:
            raise HTTPException(status_code=409, detail="이 기록을 연 뒤 다른 곳에서 먼저 고쳤습니다. 쓴 내용을 복사해 두고 다시 연 뒤 합쳐 주세요.")
    try:
        svc.update(conn, meeting_id, payload.changes(), notes)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="면담 기록을 찾을 수 없습니다.") from exc
    except (InvalidDateError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, "warnings": notes}


@router.delete("/{meeting_id}", status_code=204)
def delete_meeting(meeting_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> None:
    try:
        svc.delete(conn, meeting_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="면담 기록을 찾을 수 없습니다.") from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

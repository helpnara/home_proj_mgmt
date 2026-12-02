"""팀원 역량 이력 (TODO 72). 과제와 이어지지 않는 별개의 기록이다."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..deps import get_db, RowId
from ..services import activities as svc
from .. import who
from ..vault.paths import FileInUseError, InvalidDateError

router = APIRouter(prefix="/api/activities", tags=["activities"])


class ActivityIn(BaseModel):
    # 추가할 때는 "권경락, 김현우" 처럼 여러 명을 받는다. 서버가 사람 수만큼 나눠 만든다.
    person: str | None = None
    date: str | None = None
    # 여러 날에 걸친 교육의 종료일. 하루짜리면 비운다.
    end_date: str | None = None
    kind: str | None = None
    title: str | None = None
    host: str | None = None
    place: str | None = None
    # 시간·비용은 옵션이다. 비워 두는 것이 정상이므로 None 과 "" 를 모두 받는다.
    hours: float | str | None = None
    cost: float | str | None = None
    takeaway: str | None = None
    link: str | None = None
    tags: list[str] | None = None
    # 관련 역량 (TODO 292 E) — 교육 수요 · 효과
    skills: list[str] | str | None = None
    # 배운 보유 기술 (TODO 310 D)
    tools: list[str] | str | None = None
    body: str | None = None

    # 348 — 연 때의 수정 시각. 그 뒤 먼저 고친 곳이 있으면 409
    base_updated_at: str | None = None
    # 391 — 같은 행사의 다른 기록에도 행사 칸(날짜 · 구분 · 제목 · 주최 · 장소 · 시간 · 자료 위치 · 역량 · 기술)을 함께
    apply_to_event: bool | None = None

    def changes(self) -> dict:
        return self.model_dump(exclude_unset=True, exclude={"base_updated_at", "apply_to_event"})


@router.get("")
def list_activities(
    conn: sqlite3.Connection = Depends(get_db),
    person: str | None = None,
    kind: str | None = None,
    year: str | None = Query(None, pattern=r"^(\d{4})?$"),
    q: str | None = None,
    # 예정만 · 지난 것만 (TODO 221). 비우면 모두
    when: str | None = Query(None, pattern=r"^(planned|past)?$"),
) -> list[dict]:
    return svc.listing(conn, person=person or None, kind=kind or None,
                       year=year or None, q=(q or "").strip() or None, when=when or None)


@router.get("/summary")
def summary(
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    year: str | None = Query(None, pattern=r"^(\d{4})?$"),
) -> dict:
    data = svc.summary(conn, year=year or None)
    if getattr(request.state, "readonly", False):
        # 읽기 전용 공유 (TODO 191) — 면담은 팀장만 본다(182). 사람 줄의 면담 칸을 비운다.
        # 팀원은 **자기 줄의 면담 칸만** 남는다 (TODO 233 ⑤)
        user = who.of(request)
        for item in data["people"]:
            if user.role == who.MEMBER and item["name"] == user.name:
                item["meeting_due"] = False  # "면담할 때가 지났다" 는 팀장의 일정이다
                continue
            item.update({"meetings": 0, "last_meeting": None, "meeting_days_since": None, "open_followups": 0,
                         "next_meeting": None, "meeting_due": False})
    elif who.of(request).manages:
        # 292 C — 육성 목표(올해) 칸: 목표 수 · 시작한 수. 팀장 화면만(민감 자료)
        from ..services import team_plans

        counts = team_plans.growth_counts([item["name"] for item in data["people"] if not item.get("left")],
                                          (year or None) if year and year.isdigit() else None)
        for item in data["people"]:
            if item["name"] in counts:
                item["growth"] = counts[item["name"]]
    return data


@router.post("", status_code=201)
def create_activity(payload: ActivityIn, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """여러 명을 한 번에 받는다 — **사람 수만큼 기록이 생긴다** (TODO 74)."""
    try:
        ids = svc.create(conn, payload.model_dump())
    except InvalidDateError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    # id 하나만 보던 예전 화면이 있어도 깨지지 않게 첫 건을 함께 준다.
    # warnings — 명부에 없는 이름 (TODO 214 D6, 막지 않는다 — 명부에 넣는 것은 화면이 물어본 뒤 POST /api/people)
    return {"ids": ids, "count": len(ids), "id": ids[0],
            "warnings": svc.warnings(svc.split_people(payload.person))}


@router.patch("/{activity_id}")
def update_activity(
    activity_id: RowId, payload: ActivityIn, conn: sqlite3.Connection = Depends(get_db)
) -> dict:
    changes = payload.changes()
    if payload.base_updated_at:
        current = conn.execute("SELECT updated_at FROM activity WHERE id = ?", (activity_id,)).fetchone()
        if current is not None and current["updated_at"] and current["updated_at"] != payload.base_updated_at:
            raise HTTPException(status_code=409, detail="이 기록을 연 뒤 다른 곳에서 먼저 고쳤습니다. 쓴 내용을 복사해 두고 다시 연 뒤 합쳐 주세요.")
    together: list[int] = []
    try:
        if payload.apply_to_event:
            together = svc.update_event(conn, activity_id, changes)
        else:
            svc.update(conn, activity_id, changes)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="기록을 찾을 수 없습니다.") from exc
    except InvalidDateError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # 사람을 바꾼 때만 — 명부에 없는 이름 (TODO 214 D6)
    return {"ok": True, "together": len(together),
            "warnings": svc.warnings(svc.split_people(changes["person"])) if changes.get("person") else []}


@router.delete("/{activity_id}", status_code=204)
def delete_activity(activity_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> None:
    try:
        svc.delete(conn, activity_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="기록을 찾을 수 없습니다.") from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/{activity_id}/plan-check")
def check_plan(activity_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """홈 "지난 예정 확인" 의 [다녀옴] — 확인한 날만 적는다 (TODO 231)."""
    try:
        return {"plan_checked": svc.check_plan(conn, activity_id)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="기록을 찾을 수 없습니다.") from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


# ── 386 첨부 — 올리기 · 지우기는 팀장 · 관리자(팀원 PC 는 허용 목록에 없어 403), 보기는 기록을 보는 모두 ──
def _file_errors(call):
    from ..services.attachments import TooLargeError

    try:
        return call()
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="기록을 찾을 수 없습니다.") from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="첨부를 찾을 수 없습니다 — 다른 곳에서 먼저 지웠을 수 있습니다.") from exc
    except TooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except FileInUseError as exc:
        raise HTTPException(status_code=423, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=507, detail=f"첨부를 저장하지 못했습니다 — {exc}") from exc


@router.get("/{activity_id}/attachments")
def list_files(activity_id: RowId, conn: sqlite3.Connection = Depends(get_db)) -> list[dict]:
    from ..services import activity_files

    return _file_errors(lambda: activity_files.list_files(conn, activity_id))


@router.post("/{activity_id}/attachments", status_code=201)
def upload_file(activity_id: RowId, file: UploadFile = File(...), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    from ..services import activity_files

    return _file_errors(lambda: activity_files.save(conn, activity_id, file.filename or "attachment", file.file))


@router.delete("/{activity_id}/attachments", status_code=204)
def delete_file(activity_id: RowId, path: str = Query(...), conn: sqlite3.Connection = Depends(get_db)) -> None:
    from ..services import activity_files

    _file_errors(lambda: activity_files.delete(conn, activity_id, path))


@router.get("/{activity_id}/files/{rel_path:path}")
def serve_file(activity_id: RowId, rel_path: str, conn: sqlite3.Connection = Depends(get_db)) -> FileResponse:
    from ..services import activity_files
    from .attachments import file_response

    return file_response(_file_errors(lambda: activity_files.file_path(conn, activity_id, rel_path)))

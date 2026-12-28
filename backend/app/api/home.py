from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, Query, Request

from .. import heavy
from ..deps import get_db
from ..services import home as svc

router = APIRouter(prefix="/api", tags=["home"])


@router.get("/home")
def home(
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
    # 비우면 전체. 목록·대시보드와 같은 규칙이다 (연도는 일 번호 앞 네 자리).
    year: str | None = Query(None, pattern=r"^(\d{4})?$"),
    # 반기·분기 (TODO 110). 날짜가 있는 수치(정리 횟수·끝낸 일·역량 이력)에만 듣는다.
    period: str | None = Query(None, pattern="^(H1|H2|Q1|Q2|Q3|Q4|M(0[1-9]|1[0-2]))?$"),
) -> dict:
    with heavy.line():   # 가정용 TODO 27
        data = svc.summary(conn, year=year or None, period=period or None)
    if getattr(request.state, "readonly", False):
        # TODO 206 ⑫ — 읽기 전용 공유에는 떠난 담당자의 사유 · 날짜를 주지 않는다 (구성원 목록 끝점은 막혀 있다).
        # 화면은 사유가 없으면 "떠남" 으로 그린다.
        gaps = data.get("this_week", {}).get("owner_gaps") or []
        data["this_week"]["owner_gaps"] = [
            {key: value for key, value in item.items() if key not in ("left_reason", "left_on")} for item in gaps
        ]
    # 가정용 TODO 107 — 남은 할 일을 홈에서 체크: 이 사람이 체크해도 되는 줄에만 체크박스를 세운다(담당 또는 쓴 사람 · 대표는 모두).
    # 끝난 앞 단계에서 넘어온 것은 **이 일(뒤 단계)의 담당**이 닫는다(일 화면의 [체크] 와 같은 길)
    from .. import permissions, who

    user = who.of(request)
    tasks = (data.get("this_week") or {}).get("open_tasks")
    if tasks and tasks.get("items"):
        readonly = bool(getattr(request.state, "readonly", False))
        data["this_week"] = {**data["this_week"], "open_tasks": {**tasks, "items": [
            {**{key: value for key, value in item.items() if key != "author"},
             "can_check": (not readonly and permissions.may_check_task(
                 conn, user, item["project_id"], item.get("author"), overview=item.get("entry_id") is None or bool(item.get("from_project")))),
             # 가정용 TODO 108 — 내 것(내가 담당이거나 내가 쓴 일지) — 홈의 "내 차례" 쪽에 세운다. 대표는 남의 것도 체크하므로 can_check 와 따로 본다
             "mine": bool(user.name) and user.role in who.NAMED and (
                 permissions.owns(conn, item["project_id"], user.name)
                 or (not item.get("from_project") and item.get("entry_id") is not None and (item.get("author") or "") == user.name))}
            for item in tasks["items"]]}}
    return data

"""누가 무엇을 고쳤나 — 대표 홈의 "구성원이 고친 것 — 최근 7일" (TODO 233 ⑥). 바깥(구성원 · 읽기)에는 막혀 있다(share.BLOCKED_PREFIXES)."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, Query, Request

from ..deps import get_db
from ..services import edits as svc

router = APIRouter(prefix="/api/edits", tags=["edits"])


# 가정용 TODO 31 — 기업용은 팀원(member)의 쓰기만 보였다. 가정용 로그인은 구성원(family) · 관리자(leader)라 엄마(구성원)가 쓴 일지가
# 아빠(관리자) 홈에 뜨지 않았다(v119 사용자 확인). 이름으로 로그인한 가족의 쓰기를 모두, 보는 사람 **자신이 고친 것만 빼고**.
# (기업용에서 갈아탄 집의 옛 member 기록도 그대로 보인다)
EDITOR_ROLES = ("family", "leader", "member")


@router.get("/recent")
def recent(request: Request, conn: sqlite3.Connection = Depends(get_db), days: int = Query(7, ge=1, le=60)) -> dict:
    from .. import who

    user = who.of(request)
    me = user.name if user.role in who.NAMED and user.name else ""
    items = [item for item in svc.recent(conn, days=days, role=EDITOR_ROLES) if not me or item.get("name") != me]
    if me:
        # 가정용 TODO 70 — 내가 쓴 일지 · 메모에 남이 누른 👍 — 글쓴이의 소식에만(다른 가족에게는 뜨지 않는다)
        from datetime import timedelta

        from .. import clock
        from ..services import entry_likes

        since = (clock.now() - timedelta(days=days)).isoformat(timespec="seconds")
        for like in entry_likes.received(conn, me, since):
            items.append({**like, "leader": False, "count": 1, "first_at": like["at"], "first_real": "", "first_base": "",
                          "key": "|".join(str(like.get(k) or "") for k in ("name", "project_id", "entry_id", "action", "at")),
                          "entries": [like["entry"]]})
        items.sort(key=lambda item: item.get("at", ""), reverse=True)
    return {"days": days, "items": items}


@router.get("/diff")
def diff(project: str, action: str, since: str = "", person: str = "", entry: int | None = None,
         first_at: str = "", last_at: str = "", base: str = "", conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """구성원이 고친 곳 (TODO 305) — 고치기 전 보관본 ↔ 지금. 대표 홈 · 일 화면이 부른다(바깥에는 막혀 있다)."""
    from ..services import edit_diff

    return edit_diff.diff(conn, project, entry, action, since, person, first_at, last_at, base)

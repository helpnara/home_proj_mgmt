"""하루 한 번 묶음 알림 — 아직 확인하지 않은 가족 소식이 있으면 저녁에 한 줄 (가정용 TODO 109).

바로 알리는 것(확인 부탁 · 내 글의 메모 · 답)과 달리, 새 일지 · 고침 같은 나머지 소식은 시끄럽지 않게 하루에 한 번만.
"""
from __future__ import annotations

import sqlite3
import threading
import time

from . import push

EVERY = 10 * 60
_started = False


def tick(conn: sqlite3.Connection, now=None) -> list[str]:
    """보낼 때가 된 사람에게 묶음 알림을 보낸다. 보낸 사람들을 돌려준다."""
    from ..api.edits import EDITOR_ROLES
    from . import edits, news_seen

    sent: list[str] = []
    for name in push.subscribed_names():
        if not push.digest_due(name, now):
            continue
        seen = news_seen.seen(name)
        fresh = [item for item in edits.recent(conn, days=1, role=EDITOR_ROLES)
                 if item.get("name") != name and item.get("key") not in seen and item.get("action") not in ("답 고치기", "답 지우기")]
        push.digest_sent(name, now)   # 소식이 없어도 오늘은 끝 — 밤새 다시 세지 않는다
        if not fresh:
            continue
        people = list(dict.fromkeys(str(item.get("name") or "") for item in fresh if item.get("name")))
        push.send(name, "느린 가족", f"오늘 가족 소식 {len(fresh)}건 — {' · '.join(people[:3])}{' 외' if len(people) > 3 else ''}", "/#/", "digest")
        sent.append(name)
    return sent


def start() -> None:
    """서버가 켜질 때 한 번 — 뒤에서 10분마다 본다."""
    global _started
    if _started or not push.available():
        return
    _started = True

    def loop() -> None:
        from ..db import connect

        while True:
            time.sleep(EVERY)
            try:
                conn = connect()
                try:
                    tick(conn)
                finally:
                    conn.close()
            except Exception:   # noqa: BLE001 — 알림이 안 가도 서버는 돈다
                pass

    threading.Thread(target=loop, daemon=True).start()

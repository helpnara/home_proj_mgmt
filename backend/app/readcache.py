"""무거운 읽기의 답을 잠깐 나눠 쓴다 (TODO 190).

열 사람이 같은 순간 첫 화면을 열면 홈 · 대시보드 · 우리집일을 **열 번** 계산했다 — 답은 열 번 다 같은데. 한 프로세스에서는 그 계산이
GIL 을 두고 줄을 서서, 일마다 묻던 질의를 묶은 뒤에도 10명 p95 가 3초였다. 여기서는 같은 요청의 답을 **한 번 계산해 모두에게** 준다.

* 무엇을: 목록 · 집계 끝점(`CACHEABLE`) 의 GET. 일 하나 · 기록 하나처럼 가벼운 것은 그냥 계산한다.
* 언제까지: **쓰기가 한 번이라도 지나가면 전부 버린다**(미들웨어가 쓰기 요청이 끝날 때 판을 올린다) — 그래서 "저장했는데 홈이 옛날" 은 없다.
  오늘 날짜에 기대는 값(곧 다가오는 일 · 경과일)을 위해 **5초**도 넘기지 않는다.
* 열쇠: 경로 + 물음표 뒤 + 읽기 전용인가(바깥에는 다른 답을 주는 끝점이 있다 — meta · 구성원역량 요약).
"""
from __future__ import annotations

import threading
import time

CACHEABLE = frozenset({
    "/api/home", "/api/dashboard", "/api/projects", "/api/report-candidates", "/api/meta", "/api/roadmap",
    "/api/reports",
})
TTL_SECONDS = 5.0

_lock = threading.Lock()
_version = 0
_entries: dict[tuple, tuple[int, float, int, bytes, dict[str, str]]] = {}


def version() -> int:
    return _version


def bump() -> None:
    """쓰기가 지나갔다 — 들고 있던 답은 전부 옛것이다."""
    global _version
    with _lock:
        _version += 1
        _entries.clear()


# TODO 450 C — 뒤에서 도는 알림은 나눠 쓰는 답을 버리지 않는다. "고치는 중" 알림(편집기마다 15초) · 떠남 · 쓰다 만 글 · 화면 오류 보고는
# 홈 · 우리집일 같은 답에 쓰이지 않는데, 쓰기로 셈해 판을 올리느라 편집기를 열어 두기만 해도 매번 새로 계산했다.
QUIET_WRITE_PREFIXES = ("/api/presence/", "/api/drafts", "/api/errors/client")


def quiet_write(path: str) -> bool:
    return path.startswith(QUIET_WRITE_PREFIXES)


def cacheable(path: str) -> bool:
    return path in CACHEABLE


def get(key: tuple):
    now = time.monotonic()
    with _lock:
        found = _entries.get(key)
        if found is None:
            return None
        ver, at, status, body, headers = found
        if ver != _version or now - at > TTL_SECONDS:
            _entries.pop(key, None)
            return None
        return status, body, headers


MAX_ENTRIES = 256   # 가정용 TODO 27 — 쓰기가 없으면 비워지지 않아, 오래 켜 두고 거르기를 여러 가지로 바꾸면 쌓였다


def put(key: tuple, ver: int, status: int, body: bytes, headers: dict[str, str]) -> None:
    with _lock:
        if ver == _version:  # 계산하는 동안 쓰기가 지나갔으면 넣지 않는다
            now = time.monotonic()
            if len(_entries) >= MAX_ENTRIES:
                # 시간이 지난 것부터 버리고, 그래도 넘치면 오래 넣은 것부터
                for old in [k for k, v in _entries.items() if now - v[1] > TTL_SECONDS]:
                    _entries.pop(old, None)
                while len(_entries) >= MAX_ENTRIES:
                    _entries.pop(next(iter(_entries)))
            _entries[key] = (ver, now, status, body, headers)


def stats() -> dict[str, int]:
    with _lock:
        return {"version": _version, "entries": len(_entries)}

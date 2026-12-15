"""가정용 TODO 27 — 무거운 계산은 한 줄로(한 번에 하나씩).

파이썬은 한 번에 한 스레드만 계산한다(GIL). 찾기 · 함께 돌아볼 일 · 홈 · 한 해 돌아보기 · [다시 읽기]처럼 DB 의 수백 줄을
파이썬으로 훑는 계산이 여러 개 겹치면, 줄마다 잠금을 주고받느라 서로를 크게 늦췄다(호송 — 찾기 1번 63ms, 동시 10번 7.1초,
다시 읽기 혼자 1.5초가 읽기와 겹치면 16 ~ 37초. 2026-12-11 실측). 줄을 세우면 각자 제 시간만 쓴다(찾기 10번 0.25초).
가벼운 요청(일 하나 · 설정 · 메타)은 줄을 서지 않는다. 같은 스레드가 다시 들어와도 되게 RLock.
"""
from __future__ import annotations

import contextlib
import threading
from collections.abc import Iterator

_LOCK = threading.RLock()


@contextlib.contextmanager
def line() -> Iterator[None]:
    with _LOCK:
        yield

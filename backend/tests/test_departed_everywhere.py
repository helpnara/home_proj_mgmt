"""떠난 사람(전배 · 퇴사)을 화면마다 같은 기준으로 (TODO 323).

떠난 날이 **오늘이거나 지났을 때만** 떠난 사람이다 — 앞날이면 그날까지 지금 사람(214 D8).
"""
from __future__ import annotations

from datetime import timedelta

from app import clock

TODAY = clock.today()


def day(offset: int) -> str:
    return (TODAY + timedelta(days=offset)).isoformat()


def roster(client):
    response = client.put("/api/people", json={"people": [
        {"name": "권경락"},
        {"name": "떠난이", "left_on": day(-30), "left_reason": "퇴사"},
        {"name": "갈사람", "left_on": day(30), "left_reason": "전배"},
    ]})
    assert response.status_code == 200, response.text

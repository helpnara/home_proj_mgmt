"""사람 이름 나누기 — 과제 담당 · 구성원 목록 · 색인이 함께 쓴다 (가정용 TODO 2 — 원래 역량 이력 모듈에 있었다)."""
from __future__ import annotations

import re

_PEOPLE_SPLIT = re.compile(r"[,;\n]+")


def split_people(value: object) -> list[str]:
    """`"권경락, 김현우"` → `["권경락", "김현우"]`. 순서를 지키고 중복은 버린다."""
    names: list[str] = []
    for chunk in _PEOPLE_SPLIT.split(str(value or "")):
        name = chunk.strip()
        if name and name not in names:
            names.append(name)
    return names

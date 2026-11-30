"""364 (E4) — 화면(inputRules.ts)의 한도와 서버의 한도가 같다. 서버는 `/api/meta` 로 알려 준다."""
from __future__ import annotations

import re
from pathlib import Path

RULES = Path(__file__).resolve().parents[2] / "frontend" / "src" / "inputRules.ts"


def _num(pattern: str, text: str) -> int:
    found = re.search(pattern, text)
    assert found, pattern
    return int(found.group(1).replace("_", ""))


def test_frontend_limits_match_server(client):
    text = RULES.read_text(encoding="utf-8")
    limits = client.get("/api/meta").json()["limits"]
    assert _num(r"title: (\d+), name", text) == limits["title"]
    assert _num(r"name: (\d+), group", text) == limits["name"]
    assert _num(r"group: (\d+) \}", text) == limits["group"]
    assert _num(r"YEAR_MIN = (\d+)", text) == limits["year_min"]
    assert _num(r"YEAR_MAX = (\d+)", text) == limits["year_max"]
    assert _num(r"EFFECT_MAX = ([\d_]+)", text) == int(limits["effect_max"])

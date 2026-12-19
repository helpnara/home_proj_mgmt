"""가정용 TODO 56 — 아이폰 · 아이패드의 날짜 칸 규칙이 빠지지 않게 지킨다.

아이폰 · 아이패드의 Safari 는 날짜 칸을 기기 기본 모양으로 그릴 때 폭을 스스로 고정하고 여백을 폭 밖에 더해(content-box),
칸이 제 자리보다 넓어져 옆 칸을 덮는다. 이 환경(크롬)에서는 그 동작을 그려 볼 수 없으므로 — 규칙이 **폭과 상관없이**
그 기기에 걸려 있는지를 글자로 지킨다(TODO 49 는 휴대폰 폭에만 넣어 아이패드가 빠졌었다).
"""
from __future__ import annotations

import re
from pathlib import Path

CSS = (Path(__file__).resolve().parents[2] / "frontend" / "src" / "styles.css").read_text(encoding="utf-8")


def _block(start: str) -> str:
    at = CSS.index(start)
    depth, i = 0, CSS.index("{", at)
    for j in range(i, len(CSS)):
        depth += CSS[j] == "{"
        depth -= CSS[j] == "}"
        if depth == 0:
            return CSS[at:j + 1]
    raise AssertionError("닫히지 않은 묶음")


def test_ios_date_inputs_drop_native_look_at_every_width():
    block = _block("@supports (-webkit-touch-callout: none)")
    assert "@media" not in block, "폭 조건 없이 걸려야 한다 — 아이패드는 넓은 화면 배치다"
    for kind in ("date", "month", "time", "datetime-local"):
        assert f'[type="{kind}"]' in block
    assert re.search(r"-webkit-appearance:\s*none", block) and re.search(r"box-sizing:\s*border-box", block)
    assert "max-width: 100%" in block


def test_built_css_keeps_the_ios_rule():
    """빌드 도구가 이 묶음을 버리지 않았는지 — 실제로 나가는 파일에서."""
    assets = Path(__file__).resolve().parents[2] / "frontend" / "dist" / "assets"
    built = "".join(path.read_text(encoding="utf-8") for path in assets.glob("*.css"))
    assert "-webkit-touch-callout" in built and "appearance:none" in built.replace(" ", "")

"""한 줄 발췌의 마크다운 사진 · 링크 다듬기 — 가정용 TODO 73.

사용자 — "소식에 보면 상세 내용에 사진 링크가 드러나 있는데 이 부분은 사진1장과 같이 표시방법을 바꾸면 좋을 것 같아.
다른 텍스트가 있으면 지금처럼 일부를 보여주면 되고."

본문 한 줄을 보이는 곳(가족 소식 · 찾기 · 정리 이력의 발췌 · 성과 후보 일지)이 사진 마크다운 `![이름](../assets/…)` 과
링크 `[글](주소)` 를 그대로 보여 주소가 드러났다. 사진은 글에서 빼고 세기만 하고, 링크는 글(없으면 파일 이름)만 남긴다.
"""
from __future__ import annotations

import re

IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
LINK = re.compile(r"\[([^\]]*)\]\(([^)]*)\)")


def _link_text(found: re.Match[str]) -> str:
    text = found.group(1).strip()
    if text:
        return text
    target = found.group(2).strip().split()[0] if found.group(2).strip() else ""
    return target.rstrip("/").rsplit("/", 1)[-1]


def inline(text: str) -> tuple[str, int]:
    """한 줄에서 사진을 빼고(그 수를 돌려준다) 링크는 글만 남긴다."""
    count = len(IMAGE.findall(text or ""))
    text = IMAGE.sub(" ", text or "")
    text = LINK.sub(_link_text, text)
    return " ".join(text.split()), count


def photos_label(count: int) -> str:
    return f"📷 사진 {count}장" if count else ""

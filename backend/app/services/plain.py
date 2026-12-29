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


# 가정용 TODO 110 — 형광펜 `==글==`: 한 줄 발췌 · 평문에서는 표시를 떼고 글만 남긴다(화면의 규칙과 같다 — 안쪽 끝이 빈칸이면 형광펜이 아니다)
MARK = re.compile(r"==(?!\s)([^=\n]+?)(?<!\s)==")


def strip_marks(text: str) -> str:
    return MARK.sub(r"\1", text or "")


def inline(text: str) -> tuple[str, int]:
    """한 줄에서 사진을 빼고(그 수를 돌려준다) 링크는 글만 남긴다."""
    count = len(IMAGE.findall(text or ""))
    text = IMAGE.sub(" ", text or "")
    text = LINK.sub(_link_text, text)
    return " ".join(text.split()), count


# 가정용 TODO 84 — 맨 주소(https://…)를 "youtu.be 링크" 로. 주소에 바로 붙은 한글(「a.com에서」)은 글로 남긴다.
BARE_URL = re.compile(r"<?(?:https?://|www\.)([^\s/<>?#가-힣]+)((?:[/?#][^\s<>]*)?)>?", re.I)


def short_urls(text: str) -> str:
    """맨 주소를 짧게 — 사이트 이름만 남긴다. 주소 끝에 딸려 온 마침표 · 닫는 괄호는 글에 돌려준다."""
    def short(found: re.Match[str]) -> str:
        whole = (found.group(1) + found.group(2)).rstrip(".,);!")
        tail = (found.group(1) + found.group(2))[len(whole):]
        host = re.sub(r"^(?:www|m)\.", "", re.split(r"[/?#]", whole)[0].split(":")[0], flags=re.I)
        return f"{host} 링크{tail}"

    return BARE_URL.sub(short, text or "")


_BULLET = re.compile(r"^(?:[-*+•]\s+|\d+[.)]\s+)")
_CHECK = re.compile(r"^\[([ xX])\]\s*")
_FILE_LINK = re.compile(r"(?<!!)\[[^\]]*\]\([^)]*assets/[^)]*\)")
# 주소 · 사진에 붙이는 이름표일 뿐, 그것만으로는 할 일이 아닌 낱말
_LABELS = {"링크", "주소", "참고", "참조", "출처", "영상", "동영상", "유튜브", "사진", "파일", "첨부", "url", "link", "youtube", "video"}


def todo_lines(lines: list[str]) -> list[str]:
    """계획 칸의 줄들에서 **할 일로 읽히는 줄만**, 서식 기호와 긴 주소를 걷어 내고 (가정용 TODO 84).

    링크 · 사진 · 첨부만 있는 줄과 그 이름표("링크", "참고 영상")만 있는 줄, 이미 체크한 할 일은 뺀다.
    이름표 줄은 계획 칸에 링크 · 사진이 하나라도 있을 때만 뺀다 — 이름표와 주소를 두 줄로 나눠 적기도 한다.
    """
    kept: list[tuple[str, bool]] = []
    linked = False
    for raw in lines:
        text = _BULLET.sub("", raw.strip(), count=1)
        check = _CHECK.match(text)
        if check:
            if check.group(1) != " ":
                continue
            text = text[check.end():]
        bare = inline(_FILE_LINK.sub(" ", text))[0]
        words = re.findall(r"\w+", BARE_URL.sub(" ", bare).replace("_", " "))
        linked = linked or bool(IMAGE.search(text) or LINK.search(text) or BARE_URL.search(text))
        if not words:
            continue
        shown = short_urls(inline(text)[0])
        shown = strip_marks(re.sub(r"\*\*|__|`", "", shown))
        shown = re.sub(r"(?<![*\w])\*([^*\s][^*]*)\*(?![*\w])", r"\1", shown)
        kept.append((" ".join(shown.split()), all(word.lower() in _LABELS for word in words)))
    return [text for text, label in kept if not (label and linked)]


def photos_label(count: int) -> str:
    return f"📷 사진 {count}장" if count else ""

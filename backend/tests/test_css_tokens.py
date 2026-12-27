"""화면 CSS 의 값은 변수로 모여 있다 (가정용 TODO 35 D6).

색 · 그림자 · 여백을 한 곳(`:root`)에서 고치면 온 화면이 따라 바뀌도록, 글자값이 다시 흩어지지 않게 지킨다.
"""
import re
from pathlib import Path

CSS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "styles.css"
SPACE_SCALE = {2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32}     # --sp-N = N × 2px
SPACE_PROP = re.compile(r"^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$")


def _declarations():
    """(속성, 값) — 주석을 걷고 선언만. 변수 정의(`--이름`)도 함께 준다."""
    text = re.sub(r"/\*.*?\*/", "", CSS.read_text(encoding="utf-8"), flags=re.S)
    for body in re.findall(r"\{([^{}]*)\}", text):
        for part in body.split(";"):
            if ":" not in part:
                continue
            prop, value = part.split(":", 1)
            yield prop.strip(), value.strip()


def _outside_brackets(value):
    """괄호 밖의 낱말만 — calc( ) · var( ) 안은 보지 않는다."""
    depth, word, words = 0, "", []
    for ch in value:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif ch.isspace() and depth == 0:
            words.append(word)
            word = ""
            continue
        if depth == 0 and ch != ")":
            word += ch
    words.append(word)
    return [w for w in words if w]


def test_colors_live_in_variables():
    """색 글자값(#… · rgb( ))은 변수 정의에만 — 가림막(mask)의 #000 은 색이 아니라 불투명도라 둔다."""
    stray = []
    for prop, value in _declarations():
        if prop.startswith("--") or "mask" in prop:
            continue
        if re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(", value):
            stray.append(f"{prop}: {value}")
    assert stray == [], f"변수 밖에 적힌 색 — :root 의 변수로 옮긴다: {stray[:5]}"


def test_spacing_uses_the_scale():
    """padding · margin · gap 의 눈금 값(2 · 4 · 6 … px)은 `var(--sp-N)` 으로 적는다."""
    stray = []
    for prop, value in _declarations():
        if not SPACE_PROP.match(prop):
            continue
        for word in _outside_brackets(value.replace("!important", "")):
            found = re.fullmatch(r"(\d+)px", word)
            if found and int(found.group(1)) in SPACE_SCALE:
                stray.append(f"{prop}: {value}")
                break
    assert stray == [], f"여백 눈금을 글자값으로 적은 곳 — var(--sp-N) 으로(N = px ÷ 2): {stray[:5]}"


def test_every_variable_is_defined():
    """쓰는 변수는 모두 정의돼 있다 — `--header-h`(App.tsx) · `--md-top`(MdToolbar.tsx, 가정용 TODO 87) · `--ar` · `--w`(markdown.ts · photos.ts — 사진의 가로세로 비 · 원본 폭, 가정용 TODO 94 · 100)만 화면이 넣어 준다."""
    declarations = list(_declarations())
    defined = {prop for prop, _ in declarations if prop.startswith("--")} | {"--header-h", "--md-top", "--ar", "--w"}
    used = {name for _, value in declarations for name in re.findall(r"var\(\s*(--[\w-]+)", value)}
    assert used - defined == set()


def test_space_scale_matches_its_name():
    """--sp-N 은 이름대로 N × 2px."""
    scale = {prop: value for prop, value in _declarations() if prop.startswith("--sp-")}
    assert scale, "여백 눈금이 없다"
    for prop, value in scale.items():
        assert value == f"{int(prop[5:]) * 2}px", f"{prop}: {value}"
    assert {int(value[:-2]) for value in scale.values()} == SPACE_SCALE

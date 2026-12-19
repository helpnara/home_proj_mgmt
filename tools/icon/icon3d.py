#!/usr/bin/env python3
"""(느린 가족 — 느린 부자 저장소 `Tools/icon3d.py` 를 그대로 옮겨 온 것. 고치면 네 저장소에 함께 복사한다)

느린 시리즈 앱 아이콘을 입체로 그린다 (2026-12-04 · 12-13 크기 78%).

**2026-12-13 부터 앱 아이콘 원본은 같은 폴더의 `icon_medal.py`(둥근 창 판)가 그린다.** 이 파일은 그 모양 · 틀 함수를
빌려 주는 곳이고, 아래 설명은 그 전 입체판(78%) 기록이다.

    python3 tools/icon/icon3d.py                 # 이 앱의 원본(Tools/icon-source.png)을 다시 그린다
    python3 tools/icon/icon3d.py <asset|notes|people> [출력경로]

그다음 `Tools/make-icon.py` 가 원본을 `App/Assets.xcassets/AppIcon.appiconset/icon-1024.png` 로 굽는다.

세 앱(느린 부자 `asset` · 느린 여백 `notes` · 느린 인연 `people`)이 **같은 스크립트**를 쓴다 —
새싹 두 잎이 셋에 공통이라 한 곳에서 그려야 셋이 같다. 고치면 세 저장소에 함께 복사한다.

평면 아이콘(크림 바탕 · 새싹 두 잎 · 앱마다 한 가지 그림)의 **모양 · 좌표 · 색은 그대로** 두고
입체감만 더한다. 좌표 · 색은 평면 아이콘(보관 폴더의 옛 원본)에서 재서 옮겼다 — 잎은 원본과 92~96% 겹친다.

· 모양마다 둘레가 둥글게 솟은 높이를 주고(사분원 경사), 왼쪽 위에서 빛을 비춰 음영을 계산한다
· 반사광(하이라이트) — 윤기
· 위에 놓인 모양이 아래 모양 · 바탕에 부드러운 그림자를 드리운다
· 바탕은 크림색 그대로, 가운데 위가 아주 조금 밝다
· 그림은 긴 쪽이 캔버스의 78% 가 되게 키운다(FILL · 2026-12-13) — 바탕의 명암은 키우지 않는다
· 잎맥 한 줄 — 큰 크기(스토어 · 설정)에서만 읽히고 홈 화면 60pt 에서는 사라진다

모양은 거리장(SDF)으로 정의하고 2배 크기(2048)로 그린 뒤 1024 로 줄인다.
결과는 1024×1024 · RGB(알파 없음) · 모서리 안 깎음 — iOS 가 깎는다.
의존성: Pillow · numpy
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

SIZE = 1024
SS = 2                      # 슈퍼샘플 배율
N = SIZE * SS

CREAM = (247, 242, 232)
LEAF_DARK = (78, 143, 63)
LEAF_LIGHT = (125, 191, 102)
GOLD = (226, 179, 62)
PAPER = (255, 255, 255)
TAN = (201, 180, 138)
SAGE = (185, 201, 166)
CORAL = (232, 135, 106)
PINE = (47, 107, 82)

LIGHT = np.array([-0.42, -0.62, 0.66])
LIGHT = LIGHT / np.linalg.norm(LIGHT)
HALF = LIGHT + np.array([0, 0, 1.0])
HALF = HALF / np.linalg.norm(HALF)

SCALE = 1.0                 # 그림 배율 — 화면 좌표 = 가운데 + (논리 좌표 - 그림 중심) × 배율
CENTER = (512.0, 512.0)     # 그림 중심(논리 좌표) — 이 점이 화면 가운데(512, 512)에 온다
PX = SS * SCALE             # 논리 단위 하나가 차지하는 화소


def set_frame(scale, center):
    global SCALE, CENTER, PX, X, Y, SX, SY
    SCALE, CENTER, PX = scale, center, SS * scale
    _s = (np.arange(N) + 0.5) / SS                  # 화면 좌표(1024 기준)
    SX, SY = np.meshgrid(_s, _s)
    X = center[0] + (SX - 512) / scale
    Y = center[1] + (SY - 512) / scale


set_frame(SCALE, CENTER)


# ── 거리장 ─────────────────────────────────────────────────────
def circle(cx, cy, r):
    return np.hypot(X - cx, Y - cy) - r


def segment(ax, ay, bx, by, r):
    px, py, dx, dy = X - ax, Y - ay, bx - ax, by - ay
    t = np.clip((px * dx + py * dy) / (dx * dx + dy * dy), 0, 1)
    return np.hypot(px - t * dx, py - t * dy) - r


def rbox(x0, y0, x1, y1, r):
    cx, cy, hx, hy = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 - r, (y1 - y0) / 2 - r
    qx, qy = np.abs(X - cx) - hx, np.abs(Y - cy) - hy
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r


def _arc_side(P, Q, s):
    P, Q = np.array(P, float), np.array(Q, float)
    M, d = (P + Q) / 2, Q - P
    L = np.hypot(*d)
    n = np.array([-d[1], d[0]]) / L
    R = (L * L / 4 + s * s) / (2 * s)
    c = M + n * (R - s)
    return np.hypot(X - c[0], Y - c[1]) - R


def leaf(P, Q, s1, s2):
    """두 원호로 된 잎. P · Q 가 뾰족한 두 끝, s1 · s2 가 양쪽으로 부푼 정도."""
    return np.maximum(_arc_side(P, Q, s1), _arc_side(Q, P, s2))


# ── 그리기 ─────────────────────────────────────────────────────
def coverage(d):
    return np.clip(0.5 - d * PX, 0, 1)


def blur(a, radius):
    img = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    return np.asarray(img.filter(ImageFilter.GaussianBlur(radius * PX)), float) / 255


def shift(a, dx, dy):
    dx, dy = int(round(dx * PX)), int(round(dy * PX))
    out = np.zeros_like(a)
    ys, yd = (slice(0, N - dy), slice(dy, N)) if dy >= 0 else (slice(-dy, N), slice(0, N + dy))
    xs, xd = (slice(0, N - dx), slice(dx, N)) if dx >= 0 else (slice(-dx, N), slice(0, N + dx))
    out[yd, xd] = a[ys, xs]
    return out


def background():
    img = np.empty((N, N, 3))
    img[:] = CREAM
    # 가운데 위가 아주 조금 밝고 둘레가 조금 어둡다 — 평평한 종이가 아니라 빛이 닿은 종이
    r = np.hypot(SX - 470, SY - 420) / 760   # 바탕은 화면 좌표 — 그림을 키워도 그대로
    img *= (1.035 - 0.07 * np.clip(r, 0, 1.3) ** 2)[..., None]
    return img


class Layer:
    def __init__(self, sdf, color, bevel, shadow=(8, 16, 22, 0.20), gloss=0.35,
                 sheen=0.10, engraved=False, clip=None):
        self.sdf, self.color, self.bevel = sdf, np.array(color, float), bevel
        self.shadow, self.gloss, self.sheen, self.engraved, self.clip = shadow, gloss, sheen, engraved, clip


def shade(layer):
    d = layer.sdf
    t = np.clip(-d / layer.bevel, 0, 1)
    h = layer.bevel * np.sqrt(1 - (1 - t) ** 2)       # 둘레가 둥근 경사 (사분원)
    if layer.engraved:
        h = -h
    gy, gx = np.gradient(h, 1 / PX)
    n = np.dstack([-gx, -gy, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    diff = n @ LIGHT
    spec = np.clip(n @ HALF, 0, 1) ** 36
    flat = LIGHT[2]
    k = 1 + 0.55 * (diff - flat)
    # 면 위쪽이 조금 밝다 — 둥근 덩어리처럼
    inside = d < 0
    if inside.any():
        ys = Y[inside]
        y0, y1 = ys.min(), ys.max()
        v = np.clip((Y - y0) / max(y1 - y0, 1), 0, 1)
        k = k * (1 + layer.sheen * (0.5 - v))
    col = layer.color[None, None, :] * k[..., None]
    col = col + 255 * layer.gloss * spec[..., None]
    return np.clip(col, 0, 255)


def render(layers):
    img = background()
    for L in layers:
        cov = coverage(L.sdf)
        if L.clip is not None:
            cov = cov * coverage(L.clip)
        if L.shadow:
            dx, dy, r, a = L.shadow
            sh = blur(shift(cov, dx, dy), r) * a
            # 접촉 그림자 — 짧고 진하게
            sh = np.maximum(sh, blur(shift(cov, dx * 0.25, dy * 0.25), r * 0.25) * a * 0.9)
            img *= (1 - sh)[..., None]
        img = img * (1 - cov[..., None]) + shade(L) * cov[..., None]
    out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")
    return out.resize((SIZE, SIZE), Image.LANCZOS)


# ── 새싹 (세 앱 공통 — 높이만 다르다) ───────────────────────────
def sprout(dy, stem_bottom):
    """원본 느린 부자 기준 좌표에서 dy 만큼 내린 새싹. stem_bottom 은 줄기 아래 끝(원본 좌표)."""
    vein = 4
    stem = Layer(segment(512, 284 + dy, 512, stem_bottom, 14), LEAF_DARK, 14,
                 shadow=(5, 10, 10, 0.20), gloss=0.30)
    left = Layer(leaf((371, 193 + dy), (502, 316 + dy), 48, 48), LEAF_DARK, 40,
                 shadow=(7, 14, 16, 0.20), gloss=0.40, sheen=0.16)
    right = Layer(leaf((645, 152 + dy), (508, 262 + dy), 48, 36), LEAF_LIGHT, 38,
                  shadow=(7, 14, 16, 0.18), gloss=0.40, sheen=0.16)
    # 잎맥 — 큰 크기(스토어 · 설정)에서만 읽히는 가는 골
    lv = Layer(segment(492, 302 + dy, 410, 228 + dy, vein / 2), LEAF_DARK, 3,
               shadow=None, gloss=0.0, sheen=0.0, engraved=True)
    rv = Layer(segment(522, 254 + dy, 610, 182 + dy, vein / 2), LEAF_LIGHT, 3,
               shadow=None, gloss=0.0, sheen=0.0, engraved=True)
    lv.color = np.array(LEAF_DARK) * 0.88
    rv.color = np.array(LEAF_LIGHT) * 0.88
    return [stem, left, lv, right, rv]


# ── 세 아이콘 ──────────────────────────────────────────────────
def asset():
    """느린 부자 — 동전 셋 위의 새싹."""
    coins = []
    # 아래부터 쌓는다: 위 동전이 아래 동전에 그림자를 드리운다
    for y0, y1 in ((664, 760), (568, 664), (472, 568)):
        coins.append(Layer(rbox(292, y0 + 6, 732, y1, 44), GOLD, 30,
                           shadow=(4, 10, 12, 0.24), gloss=0.45, sheen=0.18))
    return coins + sprout(0, 471)


def notes():
    """느린 여백 — 종이 노트 위의 새싹."""
    back = Layer(rbox(272, 328, 723, 803, 52), TAN, 18, shadow=(10, 20, 26, 0.18), gloss=0.15, sheen=0.08)
    card = Layer(rbox(300, 300, 751, 775, 52), PAPER, 18, shadow=(8, 14, 18, 0.20), gloss=0.0, sheen=0.05)
    card.color = np.array((252, 251, 247), float)
    lines = [Layer(segment(395, y, 657, y, 14), SAGE, 9, shadow=None, gloss=0.0, sheen=0.0, engraved=True)
             for y in (574, 650)]
    lines.append(Layer(segment(395, 726, 557, 726, 14), SAGE, 9, shadow=None, gloss=0.0, sheen=0.0, engraved=True))
    return [back, card] + lines + sprout(80, 515)


def people():
    """느린 인연 — 나란히 선 두 사람 사이의 새싹."""
    floor = 767
    def body(x0, x1):
        return rbox(x0, 600, x1, floor + 200, 160)
    cut = Y - floor          # 몸은 아래에서 깨끗하게 잘린다 — 잘린 면에 경사를 주지 않는다
    coral_body = Layer(body(200, 560), CORAL, 70, clip=cut, shadow=(8, 14, 22, 0.16), gloss=0.30, sheen=0.12)
    coral_head = Layer(circle(380, 472, 108), CORAL, 104, shadow=(8, 16, 22, 0.18), gloss=0.45, sheen=0.12)
    pine_body = Layer(body(464, 824), PINE, 70, clip=cut, shadow=(10, 16, 24, 0.24), gloss=0.30, sheen=0.14)
    pine_head = Layer(circle(644, 472, 108), PINE, 104, shadow=(8, 16, 22, 0.18), gloss=0.45, sheen=0.14)
    sp = sprout(128, 598)
    # 원본 차례: 산호 사람 → 새싹 → 초록 사람 (초록 머리가 오른 잎 아래, 초록 몸이 줄기 아래)
    return [coral_body, coral_head, sp[0], pine_body, pine_head] + sp[1:]


SCENES = {"asset": asset, "notes": notes, "people": people}

# 그림이 차지하는 범위(논리 좌표 · 평면 원본에서 잰 것 — 잎 끝 · 동전 · 노트 뒷장 · 몸 아래 끝까지).
# 평면 아이콘을 그대로 옮기면 긴 쪽이 캔버스의 56~61% 라 홈 화면에서 덜 찬 느낌이었다 (2026-12-13 사용자).
# 긴 쪽이 FILL 이 되게 키우고 범위의 가운데를 화면 가운데에 둔다 — 셋을 같은 배율로 키우면
# 크기가 들쭉날쭉해서, 긴 쪽 기준으로 맞춰야 홈 화면에 나란히 놓였을 때 같은 무게로 보인다.
# 86% 는 노트가 iOS 의 둥근 모서리에 닿을 듯해 답답했다. 배율은 부자 1.31 · 여백 1.40 · 인연 1.28.
FILL = 0.78
BOXES = {
    "asset": (292, 151, 731, 760),
    "notes": (272, 231, 751, 803),
    "people": (200, 279, 823, 767),
}


def frame_for(name):
    x0, y0, x1, y1 = BOXES[name]
    return FILL * SIZE / max(x1 - x0, y1 - y0), ((x0 + x1) / 2, (y0 + y1) / 2)


DEFAULT_SCENE = "asset"
DEFAULT_OUTPUT = Path("tools/icon/icon-source.png")


def main():
    # 2026-12-13 부터 앱 아이콘 원본은 `tools/icon/make_icon.py`(둥근 창 판)이 그린다 — 이 파일은 그 모양 · 틀 함수를 빌려 주고,
    # 옛 입체판(78%)은 이름을 주면 그대로 그려 볼 수 있다. 인자 없이 돌려 원본을 옛 판으로 덮어쓰지 않게 막는다.
    if len(sys.argv) < 3:
        raise SystemExit("앱 아이콘 원본은 python3 tools/icon/make_icon.py 로 그립니다. "
                         "옛 입체판을 보려면: python3 tools/icon/icon3d.py <asset|notes|people> 출력경로")
    name = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SCENE
    if name not in SCENES:
        raise SystemExit(f"그림 이름은 {', '.join(SCENES)} 중 하나")
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else DEFAULT_OUTPUT
    set_frame(*frame_for(name))
    img = render(SCENES[name]())
    assert img.mode == "RGB" and img.size == (SIZE, SIZE)
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, "PNG", optimize=True)
    print(out)


if __name__ == "__main__":
    main()

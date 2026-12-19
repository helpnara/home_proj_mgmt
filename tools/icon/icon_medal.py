#!/usr/bin/env python3
"""(느린 가족 — 느린 부자 저장소 `tools/icon/icon_medal.py` 를 그대로 옮겨 온 것. 이 앱의 원본은 `make_icon.py` 가 그린다.
 창 · 새싹 · 재질 · 그림자 규칙이 네 앱에서 같아야 시리즈다 — 고치면 네 저장소에 함께 복사한다)

느린 시리즈 앱 아이콘 — 둥근 창(메달) 판 (2026-12-13 사용자가 고른 다섯째 판).

    python3 tools/icon/icon_medal.py                     # 이 앱의 원본(Tools/icon-source.png)을 그린다
    python3 tools/icon/icon_medal.py <asset|notes|people> [출력경로]

그다음 `tools/icon/make_icon.py` 가 원본을 `App/Assets.xcassets/AppIcon.appiconset/icon-1024.png` 로 굽는다.
모양(새싹 잎 · 동전 · 노트 · 두 사람의 좌표)과 틀 함수는 같은 폴더의 `icon3d.py` 에서 가져온다 —
세 저장소가 이 두 파일을 같은 내용으로 둔다(경로 · 기본 그림만 다름). 고치면 셋에 함께 복사한다.

── 무엇을 그리나 ────────────────────────────────────────────────
크림 바탕을 살짝 눌러 판 **둥근 창**(지름 78%) 안에 앱의 그림. 아래쪽은 창 테두리에서 잘린다.
**새싹은 세 앱이 같은 크기 · 같은 자리** — 나란히 놓였을 때 한 집안으로 읽힌다.

── 고른 까닭 · 거쳐 온 판 (2026-12-13, 견본은 세션 밖) ──────────────
평면 → 입체(12-04) → 78% 로 키움 → 원 아이디어 넷(유리 원판 · 나이테 · 짙은 원 · 둥근 창) 중 둥근 창 →
다듬기 다섯 번. 마지막은 **덜어내기** — 효과가 많을수록 시선이 흩어져서, 색 하나 · 빛 하나 · 모양 하나만 남겼다:
· 테두리 고리 없음 — 원은 눌러 판 자국(위쪽 안그림자 + 아래 가장자리 가는 빛선)으로만
· 창 안은 세 앱 모두 바탕보다 한 톤 짙은 같은 크림(`TONE`) — 색은 물체에만
· 재질을 나눈다 — 동전 금속(반사 띠 하나) · 잎 반광(맥을 따라 접힌 잎) · 사람 무광 도자기 · 종이 무광
· 그림자는 같은 색의 짙은 빛깔로(검정으로 끌어내리지 않는다) · 옅고 넓게
· 줄기 · 잎자루 · 두 잎을 한 덩어리로(부드러운 합집합)
· 넓은 면에 고운 결(띠짐 방지 · 씨앗 고정이라 다시 그려도 같다)

── 함정 ────────────────────────────────────────────────────────
· 높이를 흐릴 때 8비트 그림 흐림을 쓰면 등고선이 선다 — `fblur` 는 소수 그대로 흐린다
· 넓은 둥근 면(사람 몸)은 거리장 안쪽 모서리가 네모 자국으로 비친다 — `smooth` 로 높이를 푼다
· 창 아래 안쪽 빛을 넓게 흐리면 잘린 물체 위로 번져 뿌옇다 — 가장자리 가는 선으로만

결과는 1024×1024 · RGB(알파 없음) · 모서리 안 깎음 — iOS 가 깎는다. 의존성: Pillow · numpy
"""
import colorsys
import importlib.util
import sys

import numpy as np
from PIL import Image, ImageFilter

from pathlib import Path

spec = importlib.util.spec_from_file_location("ic", Path(__file__).with_name("icon3d.py"))
ic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ic)

SS, N, SIZE = ic.SS, ic.N, ic.SIZE
LIGHT, HALF = ic.LIGHT, ic.HALF

# ── 화면 좌표(1024)로 통일한 겹 ─────────────────────────────
class Lay:
    def __init__(self, sdf, color, bevel, shadow=(8, 16, 22, 0.20), gloss=0.30, sheen=0.10,
                 engraved=False, clip=None, mat="plastic"):
        self.sdf, self.bevel, self.shadow = sdf, bevel, shadow
        self.color = np.array(color, float)
        self.gloss, self.sheen, self.engraved, self.clip = gloss, sheen, engraved, clip
        self.mat, self.mul, self.tones = mat, None, None
        self.smooth = 0          # 높이를 풀어 주는 반경(넓은 둥근 면의 모서리 자국을 없앤다)


def cov(d):
    return np.clip(0.5 - d * SS, 0, 1)


def blur(a, r):
    img = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    return np.asarray(img.filter(ImageFilter.GaussianBlur(r * SS)), float) / 255


def _shift(a, dx, dy):
    dx, dy = int(round(dx * SS)), int(round(dy * SS))
    out = np.zeros_like(a)
    ys, yd = (slice(0, N - dy), slice(dy, N)) if dy >= 0 else (slice(-dy, N), slice(0, N + dy))
    xs, xd = (slice(0, N - dx), slice(dx, N)) if dx >= 0 else (slice(-dx, N), slice(0, N + dx))
    out[yd, xd] = a[ys, xs]
    return out


# ── 3. 그림자 · 빛의 빛깔 ─────────────────────────────────────
def tones(rgb):
    """밑색 하나에서 그림자 빛깔(짙고 맑게, 색상을 조금 돌림)과 밝은 빛깔을 만든다."""
    r, g, b = (np.array(rgb, float) / 255).tolist()
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    if s < 0.08:                       # 흰 종이 · 크림 — 그림자는 따뜻한 회갈색
        sh = colorsys.hsv_to_rgb(0.09, 0.22, v * 0.70)
        hi = colorsys.hsv_to_rgb(0.12, 0.04, min(1, v * 1.04))
    else:
        dh = 0.035 if 0.17 < h < 0.55 else -0.025   # 초록 → 청록 쪽 · 금 · 산호 → 붉은 쪽
        sh = colorsys.hsv_to_rgb((h + dh) % 1, min(1, s * 1.15 + 0.05), v * 0.62)
        hi = colorsys.hsv_to_rgb((h - dh * 0.5) % 1, s * 0.62, min(1, v * 1.16 + 0.04))
    return np.array(sh) * 255, np.array(hi) * 255


def fblur(a, r):
    """소수 그대로 흐린다 — 높이를 다루므로 256단계로 끊지 않는다."""
    sig = r * SS
    rad = int(3 * sig)
    x = np.arange(-rad, rad + 1)
    k = np.exp(-x ** 2 / (2 * sig ** 2)); k /= k.sum()
    # 상자 흐림 세 번 대신 정확한 가우스 — 가로 · 세로 따로 (작은 축소판에서 셈하고 키운다: 2048² × 800 은 무겁다)
    f = 4
    small = a.reshape(N // f, f, N // f, f).mean(axis=(1, 3))
    rs = rad // f; xs = np.arange(-rs, rs + 1); ks = np.exp(-xs ** 2 / (2 * (sig / f) ** 2)); ks /= ks.sum()
    pad = np.pad(small, rs, mode="edge")
    tmp = sum(ks[i] * pad[:, i:i + small.shape[1]] for i in range(len(ks)))[rs:-rs]
    pad2 = np.pad(tmp, ((rs, rs), (0, 0)), mode="edge")
    out = sum(ks[i] * pad2[i:i + small.shape[0], :] for i in range(len(ks)))
    # 겹선형으로 키운다(소수 그대로)
    yi = (np.arange(N) + 0.5) / f - 0.5
    y0 = np.clip(np.floor(yi).astype(int), 0, small.shape[0] - 1); y1 = np.clip(y0 + 1, 0, small.shape[0] - 1); wy = np.clip(yi - y0, 0, 1)
    rows = out[y0] * (1 - wy)[:, None] + out[y1] * wy[:, None]
    cols = rows[:, y0] * (1 - wy)[None, :] + rows[:, y1] * wy[None, :]
    return cols


def shade(L):
    d = L.sdf
    t = np.clip(-d / L.bevel, 0, 1)
    if L.smooth:
        t = np.minimum(fblur(t, L.smooth), t)       # 안쪽 모서리만 풀고 둘레는 그대로 (소수 흐림 — 8비트로 끊으면 등고선이 선다)
    if L.mat in ("matte", "satin", "paper"):
        h = L.bevel * (1 - (1 - t) ** 2)          # 8. 포물선 경사 — 부푼 띠가 안 생긴다
    else:
        h = L.bevel * np.sqrt(1 - (1 - t) ** 2)
    if L.engraved:
        h = -h
    gy, gx = np.gradient(h, 1 / SS)
    n = np.dstack([-gx, -gy, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    diff = n @ LIGHT
    amp = {"matte": 0.48, "paper": 0.40, "satin": 0.52, "metal": 0.62}.get(L.mat, 0.55)
    k = amp * (diff - LIGHT[2])
    inside = d < 0
    v = None
    if inside.any():
        ys = ic.SY[inside]
        v = np.clip((ic.SY - ys.min()) / max(ys.max() - ys.min(), 1), 0, 1)
        if L.sheen:
            k = k + L.sheen * (0.5 - v)
    base = L.color if L.color.ndim == 3 else np.broadcast_to(L.color, (N, N, 3))
    if L.tones is None:
        sh, hi = tones(L.color if L.color.ndim == 1 else L.color.reshape(-1, 3).mean(0))
        sh = np.broadcast_to(sh, (N, N, 3)); hi = np.broadcast_to(hi, (N, N, 3))
    else:
        sh, hi = L.tones
    a_dark = (np.clip(-k / 0.55, 0, 1) * 0.9)[..., None]
    a_lite = np.clip(k / 0.30, 0, 1)[..., None]
    col = base * (1 - a_dark) + sh * a_dark
    col = col * (1 - a_lite) + hi * a_lite
    if L.mat == "metal" and v is not None:
        # 7. 금속 — 윗면 쪽 밝은 반사 띠 하나, 그 아래 살짝 어두운 골, 아랫면은 짙은 호박빛
        band = np.exp(-((v - 0.30) / 0.07) ** 2)[..., None]
        trough = np.exp(-((v - 0.62) / 0.16) ** 2)[..., None]
        col = col * (1 - 0.26 * band) + np.array([255, 244, 205]) * 0.26 * band
        col = col * (1 - 0.10 * trough)
        spec = np.clip(n @ HALF, 0, 1) ** 60
        col = col + np.array([255, 248, 225]) * L.gloss * spec[..., None]
    else:
        ex = {"matte": 6, "paper": 4, "satin": 10}.get(L.mat, 14)
        g = {"matte": 0.20, "paper": 0.0, "satin": 0.32}.get(L.mat, 0.40)
        spec = np.clip(n @ HALF, 0, 1) ** ex
        col = col + np.array([255, 250, 236]) * (L.gloss * g) * spec[..., None]
    if L.mat in ("matte", "satin", "paper") and not L.engraved:
        # 8. 빛 받는 가장자리에만 가는 빛선
        nl = np.hypot(LIGHT[0], LIGHT[1])
        facing = np.clip((n[..., 0] * LIGHT[0] + n[..., 1] * LIGHT[1]) / nl / 0.8, 0, 1)
        edge = np.clip(1 - (-d) / 3.0, 0, 1) * (d < 0)
        rl = (edge * facing * 0.45)[..., None]
        col = col * (1 - rl) + np.minimum(hi * 1.06, 255) * rl
    if L.mul is not None:
        col = col * L.mul[..., None]
    return np.clip(col, 0, 255)


def render(layers, post=None):
    # 9. 바깥 바탕 — 위가 밝은 세로 기울기 + 아주 옅은 가장자리 어둡기
    top, bot = np.array([249, 245, 237.0]), np.array([242, 236, 224.0])
    tt = (ic.SY / 1024)[..., None]
    img = top * (1 - tt) + bot * tt
    r = np.hypot(ic.SX - 470, ic.SY - 420) / 760
    img = img * (1.01 - 0.035 * np.clip(r, 0, 1.3) ** 2)[..., None]
    for L in layers:
        if callable(L):              # 그리기 중간에 끼우는 효과(창의 안그림자 등)
            img = L(img); continue
        c = cov(L.sdf)
        if L.clip is not None:
            c = c * cov(L.clip)
        if L.shadow:
            dx, dy, rr, a = L.shadow
            a = a * 0.72; rr = rr * 1.35          # 다섯째 판: 더 옅고 넓게
            s1 = blur(_shift(c, dx, dy), rr) * a
            s1 = np.maximum(s1, blur(_shift(c, dx * .25, dy * .25), rr * .25) * a * .9)
            img *= (1 - s1)[..., None]
        img = img * (1 - c[..., None]) + shade(L) * c[..., None]
    out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB").resize((SIZE, SIZE), Image.LANCZOS)
    # 11. 고운 결 — 넓은 면의 띠짐을 막는다(눈에는 안 보인다)
    a = np.asarray(out, float) + np.random.default_rng(7).normal(0, 0.8, (SIZE, SIZE, 1))
    return Image.fromarray(np.clip(np.round(a), 0, 255).astype(np.uint8), "RGB")


# ── 창 ────────────────────────────────────────────────────────
R, CY = 400, 512
CORAL2, PINE2 = (224, 142, 116), (54, 108, 88)   # 차분한 산호 · 초록
TONE = (233, 225, 209)       # 바탕보다 한 톤 짙은 크림 — 세 앱이 같다
INTERIOR = {"asset": TONE, "notes": TONE, "people": TONE}


def window_sdf():
    ic.set_frame(1.0, (512, 512))
    return ic.circle(512, CY, R)


def window_back(name):
    d = window_sdf()
    L = Lay(d, INTERIOR[name], 6, shadow=None, gloss=0.0, sheen=0.0, engraved=True, mat="paper")
    rr = np.hypot(ic.SX - 512, ic.SY - (CY - 60)) / R          # 9. 그릇 — 가장자리로 갈수록 살짝 어둡게
    L.mul = 1.035 - 0.085 * np.clip(rr, 0, 1.25) ** 2
    return L


def window_depth(img):
    """1. 창 안 위쪽 안그림자 · 아래쪽 안 반사. 창 안의 물체 위에도 드리운다."""
    d = window_sdf()
    inside = cov(d)
    outside = 1 - inside
    sh = blur(_shift(outside, 4, 10), 18) * inside * 0.26
    img = img * (1 - sh)[..., None]
    hl = blur(_shift(outside, -1.5, -3), 1.2) * inside * 0.45   # 파인 면의 아래 가장자리만 가는 빛선 — 물체 위로 번지지 않게
    return img * (1 - hl[..., None]) + 255 * hl[..., None]


# ── 4 · 5. 새싹 — 세 앱이 같은 크기 · 같은 자리 ─────────────────
SPROUT_SCALE, LEAF_TOP = 1.2, 182
LEAF_DARK2, LEAF_LIGHT2 = (66, 126, 62), (140, 188, 106)   # 10. 두 잎 대비를 되살림


def sprout_layer(stem_bottom_screen):
    """줄기 · 두 잎을 한 덩어리로. 색은 가까운 부분을 따라 부드럽게 섞는다."""
    cy = 152 + (512 - LEAF_TOP) / SPROUT_SCALE       # 잎 끝(논리 152)이 화면 LEAF_TOP 에
    ic.set_frame(SPROUT_SCALE, (512, cy))
    s = SPROUT_SCALE
    bottom = cy + (stem_bottom_screen - 512) / s
    stem = ic.segment(512, 290, 512, bottom, 14) * s
    left = ic.leaf((371, 193), (506, 312), 48, 48) * s
    right = ic.leaf((645, 152), (510, 266), 48, 36) * s
    # 잎자루 — 줄기 머리에서 두 잎 밑동으로
    pet_l = ic.segment(512, 300, 500, 312, 8) * s
    pet_r = ic.segment(512, 292, 514, 266, 8) * s
    parts = [stem, pet_l, pet_r, left, right]
    k = 10.0
    e = sum(np.exp(-p / k) for p in parts)
    d = -k * np.log(e)                                # 부드러운 합집합
    # 색: 줄기 · 잎자루 = 짙은 잎, 오른 잎 = 밝은 잎
    w_light = np.exp(-right / 6.0)
    w_dark = np.exp(-np.minimum(np.minimum(stem, left), np.minimum(pet_l, pet_r)) / 6.0)
    a = (w_light / (w_light + w_dark + 1e-9))[..., None]
    dark, light = np.array(LEAF_DARK2, float), np.array(LEAF_LIGHT2, float)
    color = dark * (1 - a) + light * a
    # 10. 접힌 잎 — 맥(밑동 → 끝)을 따라 한쪽 반이 살짝 어둡다
    def fold(ax, ay, bx, by, mask, side):
        cross = ((ic.X - ax) * (by - ay) - (ic.Y - ay) * (bx - ax)) / np.hypot(bx - ax, by - ay) * s
        return 1 - 0.13 * np.clip(0.5 + side * cross / 3.0, 0, 1) * mask
    mul = fold(500, 308, 371, 193, (left < 0) & (left <= right), 1)
    mul = mul * fold(514, 262, 645, 152, (right < 0) & (right < left), -1)
    L = Lay(d, (0, 0, 0), 26, shadow=(7, 14, 16, 0.20), gloss=0.55, sheen=0.12, mat="satin")
    L.color = color
    L.mul = mul
    sd, hd = tones(LEAF_DARK2); sl, hl = tones(LEAF_LIGHT2)
    L.tones = (sd * (1 - a) + sl * a, hd * (1 - a) + hl * a)
    return L


# ── 6. 앱마다 ─────────────────────────────────────────────────
def asset_scene(clip):
    sc = 1.227
    cy = 472 + (512 - 520) / sc                       # 위 동전 윗면이 화면 520
    ic.set_frame(sc, (512, cy))
    out = []
    for y0, y1 in ((664, 760), (568, 664), (472, 568)):
        body = ic.rbox(292, y0 + 6, 732, y1, 44) * sc
        out.append(Lay(body, (218, 176, 80), 30, shadow=(4, 10, 12, 0.24), gloss=0.45, sheen=0.10, clip=clip, mat="metal"))
        # (넷째 판) 동전 안쪽 테 선은 뺐다 — 가장자리 선과 겹쳐 두 줄로 번잡했다
    return out, 528


def rbox_rot(cx, cy, hw, hh, r, deg):
    a = np.radians(deg)
    X, Y = ic.X - cx, ic.Y - cy
    x = X * np.cos(a) + Y * np.sin(a)
    y = -X * np.sin(a) + Y * np.cos(a)
    qx, qy = np.abs(x) - (hw - r), np.abs(y) - (hh - r)
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r


def notes_scene(clip):
    sc = 1.24
    cy = 300 + (512 - 300) / sc                       # 종이 윗변이 화면 300
    ic.set_frame(sc, (525, cy))
    back = rbox_rot(512, 552, 225, 237, 18, -6) * sc
    card = ic.rbox(300, 300, 751, 775, 18) * sc
    out = [Lay(card, (252, 251, 247), 12, shadow=(6, 12, 18, 0.20), gloss=0.0, sheen=0.05, clip=clip, mat="paper")]
    for x1, y in ((657, 574), (657, 650), (557, 726)):
        line = ic.segment(395, y, x1, y, 10) * sc
        out.append(Lay(line, (196, 211, 178), 4, shadow=None, gloss=0.0, sheen=0.0, engraved=True, clip=clip))
    return out, 300 + (530 - 300) * sc


def people_scene(clip):
    sc = SPROUT_SCALE                                 # 새싹과 같은 틀 — 잎이 머리에 얹힌다
    cy = 279 + (512 - LEAF_TOP) / sc
    ic.set_frame(sc, (512, cy))
    body = lambda x0, x1: ic.rbox(x0, 600, x1, 1500, 160) * sc   # 몸은 아래로 길게 — 창이 자른다
    def soft(L):
        L.smooth = 45
        return L
    out = [soft(Lay(body(200, 560), CORAL2, 150, shadow=(8, 14, 22, 0.16), gloss=0.35, sheen=0.12, clip=clip, mat="matte")),
           Lay(ic.circle(380, 472, 108) * sc, CORAL2, 110, shadow=(8, 16, 22, 0.18), gloss=0.5, sheen=0.10, clip=clip, mat="matte")]
    tail = [soft(Lay(body(464, 824), PINE2, 150, shadow=(10, 16, 24, 0.22), gloss=0.35, sheen=0.14, clip=clip, mat="matte")),
            Lay(ic.circle(644, 472, 108) * sc, PINE2, 110, shadow=(8, 16, 22, 0.18), gloss=0.5, sheen=0.12, clip=clip, mat="matte")]
    stem_bottom = 512 + (612 - cy) * sc
    return out, tail, stem_bottom


def build(name):
    clip = window_sdf()
    layers = [window_back(name)]
    if name == "people":
        head, tail, sb = people_scene(clip)
        sp = sprout_layer(sb)
        # 줄기는 창 안 · 두 사람 사이, 잎은 머리 위 — 한 덩어리라 초록 사람 뒤로 줄기만 보내기 어렵다.
        # 차례: 산호 → 초록 → 새싹(잎이 두 머리 위로) — 원본도 잎이 두 머리를 덮는다
        layers += head + tail + [sp]
    else:
        objs, stem_bottom = (asset_scene if name == "asset" else notes_scene)(clip)
        layers += objs + [sprout_layer(stem_bottom)]
    layers += [window_depth]                 # 다섯째 판: 테두리 고리 없음
    ic.set_frame(1.0, (512, 512))
    return render(layers)


DEFAULT_SCENE = "asset"
DEFAULT_OUTPUT = Path("tools/icon/icon-source.png")


if __name__ == "__main__":
    name = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SCENE
    if name not in ("asset", "notes", "people"):
        raise SystemExit("그림 이름은 asset, notes, people 중 하나")
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else DEFAULT_OUTPUT
    img = build(name)
    assert img.mode == "RGB" and img.size == (SIZE, SIZE)
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, "PNG", optimize=True)
    print(out)

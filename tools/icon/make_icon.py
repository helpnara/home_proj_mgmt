#!/usr/bin/env python3
"""느린 가족 아이콘을 그리고 웹 아이콘 파일들을 만든다 (가정용 TODO 52, 2026-12-19).

    python3 tools/icon/make_icon.py

── 무엇을 그리나 ────────────────────────────────────────────────
느린 시리즈(느린 부자 · 느린 여백 · 느린 인연)와 같은 틀 — 크림 바탕을 눌러 판 **둥근 창**(지름 78%),
같은 자리 · 같은 크기의 **새싹** — 안에 이 앱의 그림: **지붕 꼭대기에서 새싹이 돋는 집**.
가정의 일을 쌓아 가는 앱이라 집으로 했다. 그 전 아이콘(나이테 단면)은 기업용 *느린 나이테* 에서 물려받은 것이다.

고급스럽게 다듬은 것(사용자가 고른 판) — 덜어내기: 창 둘을 빼고 아치 문 하나, 처마 끝 · 용마루를 둥글게,
지붕은 채도 낮은 호두나무색, 벽은 따뜻한 흰 회벽, 처마가 벽 위에 그림자를 드리운다.

── 만드는 파일 ──────────────────────────────────────────────────
tools/icon/icon-source.png          1024 원본(입체) — 이것만 보면 된다
frontend/public/icon-512.png        설치 아이콘(manifest · any maskable) — 모서리까지 꽉 채움, 기기가 깎는다
frontend/public/icon-180.png        아이폰 홈 화면(apple-touch-icon) — 꽉 채움, iOS 가 깎는다
frontend/public/favicon.svg         브라우저 탭 · 화면 안 이름 옆 · 로그인 · 처음 설정 — **평면판**(16px 에서 입체는 뭉개진다)
frontend/public/favicon.ico         16 · 32 · 48 은 평면판, 64 · 128 · 256 은 입체판에 둥근 모서리
                                    (배포본 맨 위에 놓여 윈도 바탕화면 바로가기 아이콘이 된다 — tools/make_dist.py)
frontend/dist/ 의 같은 이름 넷도 함께 바꾼다(화면은 미리 빌드해 담아 두므로 — public 은 빌드 때 그대로 복사된다).

평면판의 좌표는 입체판과 같은 1024 좌표를 32 로 나눈 것이다 — 두 판이 같은 구도로 보인다.
의존성: Pillow · numpy (입체판은 같은 폴더의 icon_medal.py · icon3d.py)
"""
import importlib.util
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PUBLIC = ROOT / "frontend" / "public"
DIST = ROOT / "frontend" / "dist"

spec = importlib.util.spec_from_file_location("icon_medal", HERE / "icon_medal.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
ic, Lay = m.ic, m.Lay

# ── 색 — 입체판과 평면판이 같은 색을 쓴다 ─────────────────────────
ROOF = (142, 98, 72)       # 채도 낮은 호두나무 — 그 전 아이콘의 갈색(#6f431e)을 이어받아 밝고 차분하게
WALL = (246, 239, 226)     # 따뜻한 흰 회벽
DOOR = (46, 96, 78)        # 깊은 초록(느린 인연의 초록과 같은 계열)

# 집의 자리(1024 화면 좌표)
APEX, EAVE_Y, EAVE_L, EAVE_R = (512, 446), 648, 266, 758
WALL_BOX = (326, 604, 698, 1100)
DOOR_BOX = (462, 752, 562, 1100)
STEM_BOTTOM = 452          # 줄기 끝 — 용마루 바로 위


def tri(a, b, c):
    """삼각형 거리장(화면 좌표, 틀 1.0)."""
    X, Y = ic.SX, ic.SY
    p = np.stack([X, Y], -1)

    def seg(u, v):
        u = np.array(u, float); v = np.array(v, float)
        pu, vu = p - u, v - u
        h = np.clip((pu @ vu) / (vu @ vu), 0, 1)
        return np.linalg.norm(pu - h[..., None] * vu, axis=-1)

    d = np.minimum(np.minimum(seg(a, b), seg(b, c)), seg(c, a))

    def side(u, v):
        return (v[0] - u[0]) * (Y - u[1]) - (v[1] - u[1]) * (X - u[0])

    s1, s2, s3 = side(a, b), side(b, c), side(c, a)
    inside = ((s1 >= 0) & (s2 >= 0) & (s3 >= 0)) | ((s1 <= 0) & (s2 <= 0) & (s3 <= 0))
    return np.where(inside, -d, d)


def house(clip):
    ic.set_frame(1.0, (512, 512))
    roof = tri(APEX, (EAVE_L, EAVE_Y), (EAVE_R, EAVE_Y)) - 24      # 처마 끝 · 용마루를 둥글게
    wall = ic.rbox(*WALL_BOX, 22)
    door = ic.rbox(*DOOR_BOX, 50)
    return [
        Lay(wall, WALL, 18, shadow=(4, 10, 16, 0.16), gloss=0.0, sheen=0.06, clip=clip, mat="paper"),
        Lay(door, DOOR, 10, shadow=None, gloss=0.15, sheen=0.0, clip=clip, mat="matte", engraved=True),
        Lay(roof, ROOF, 30, shadow=(3, 18, 24, 0.38), gloss=0.30, sheen=0.12, clip=clip, mat="satin"),
    ]


def draw_3d() -> Image.Image:
    clip = m.window_sdf()
    layers = [m.window_back("asset")] + house(clip) + [m.sprout_layer(STEM_BOTTOM), m.window_depth]
    ic.set_frame(1.0, (512, 512))
    return m.render(layers)


# ── 평면판 — 같은 구도를 32 칸 좌표로 ─────────────────────────────
S = 32 / 1024
PAPER, TONE_FLAT = "#f6f1e7", "#e7dece"
LEAF_D, LEAF_L, STEM = "#447f3f", "#8dbb6b", "#447f3f"


def lens(p, q, s1, s2, n=14):
    """두 원호로 된 잎(icon3d.leaf 와 같은 정의)을 점 목록으로."""
    def arc(a, b, s):
        a, b = np.array(a, float), np.array(b, float)
        mid, d = (a + b) / 2, b - a
        L = np.hypot(*d)
        nrm = np.array([-d[1], d[0]]) / L
        R = (L * L / 4 + s * s) / (2 * s)
        c = mid + nrm * (R - s)
        t0, t1 = math.atan2(*(a - c)[::-1]), math.atan2(*(b - c)[::-1])
        dt = (t1 - t0 + math.pi) % (2 * math.pi) - math.pi
        return [c + R * np.array([math.cos(t0 + dt * k / n), math.sin(t0 + dt * k / n)]) for k in range(n + 1)]
    return arc(p, q, s1) + arc(q, p, s2)[1:-1]


def sprout_flat():
    """새싹의 화면 좌표 — icon_medal.sprout_layer 와 같은 틀(배율 1.2 · 잎 끝 182)."""
    sc, top = m.SPROUT_SCALE, m.LEAF_TOP
    cy = 152 + (512 - top) / sc
    f = lambda x, y: (512 + (x - 512) * sc, 512 + (y - cy) * sc)
    left = [f(*pt) for pt in lens((371, 193), (506, 312), 48, 48)]
    right = [f(*pt) for pt in lens((645, 152), (510, 266), 48, 36)]
    stem_top = f(512, 262)        # 오른 잎 밑동(266)까지 — 잎이 줄기 위에 떠 보이지 않게
    return left, right, stem_top


def svg() -> str:
    left, right, stem_top = sprout_flat()
    pts = lambda P: " ".join(f"{x * S:.2f},{y * S:.2f}" for x, y in P)
    r = m.R * S
    roof = [APEX, (EAVE_R, EAVE_Y), (EAVE_L, EAVE_Y)]
    wx0, wy0, wx1, _ = WALL_BOX
    dx0, dy0, dx1, _ = DOOR_BOX
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" role="img" aria-label="느린 가족">
  <!-- 느린 가족 — 둥근 창 안의 집, 지붕 꼭대기에서 새싹이 돋는다 (가정용 TODO 52).
       느린 시리즈 아이콘(입체판 tools/icon/icon-source.png)의 평면판 — 같은 구도, 16px 에서 읽히게 입체 효과는 뺐다.
       tools/icon/make_icon.py 가 만든다. 손으로 고치지 말고 그 스크립트를 고친다. -->
  <defs><clipPath id="w"><circle cx="16" cy="16" r="{r:.2f}"/></clipPath></defs>
  <rect width="32" height="32" rx="7" fill="{PAPER}"/>
  <circle cx="16" cy="16" r="{r:.2f}" fill="{TONE_FLAT}"/>
  <g clip-path="url(#w)">
    <rect x="{wx0 * S:.2f}" y="{wy0 * S:.2f}" width="{(wx1 - wx0) * S:.2f}" height="14" rx="0.7" fill="#{'%02x%02x%02x' % WALL}"/>
    <rect x="{dx0 * S:.2f}" y="{dy0 * S:.2f}" width="{(dx1 - dx0) * S:.2f}" height="14" rx="1.56" fill="#{'%02x%02x%02x' % DOOR}"/>
  </g>
  <polygon points="{pts(roof)}" fill="#{'%02x%02x%02x' % ROOF}" stroke="#{'%02x%02x%02x' % ROOF}" stroke-width="1.4" stroke-linejoin="round"/>
  <line x1="16" y1="{STEM_BOTTOM * S:.2f}" x2="{stem_top[0] * S:.2f}" y2="{stem_top[1] * S:.2f}" stroke="{STEM}" stroke-width="1.3" stroke-linecap="round"/>
  <polygon points="{pts(left)}" fill="{LEAF_D}"/>
  <polygon points="{pts(right)}" fill="{LEAF_L}"/>
</svg>
'''


def flat_png(size: int) -> Image.Image:
    """평면판을 PIL 로 그린다(SVG 와 같은 좌표). 8배로 그려 줄인다 — 작은 크기의 가장자리를 곱게."""
    k = size * 8 / 32
    im = Image.new("RGBA", (size * 8, size * 8), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    P = lambda x, y: (x * S * k, y * S * k)
    d.rounded_rectangle([0, 0, size * 8 - 1, size * 8 - 1], radius=7 * k, fill=PAPER)
    r = m.R * S * k
    c = 16 * k
    win = Image.new("L", im.size, 0)
    ImageDraw.Draw(win).ellipse([c - r, c - r, c + r, c + r], fill=255)
    d.ellipse([c - r, c - r, c + r, c + r], fill=TONE_FLAT)
    inner = Image.new("RGBA", im.size, (0, 0, 0, 0))
    di = ImageDraw.Draw(inner)
    wx0, wy0, wx1, _ = WALL_BOX
    dx0, dy0, dx1, _ = DOOR_BOX
    di.rounded_rectangle([*P(wx0, wy0), *P(wx1, 1100)], radius=0.7 * k, fill=WALL)
    di.rounded_rectangle([*P(dx0, dy0), *P(dx1, 1100)], radius=1.56 * k, fill=DOOR)
    im.paste(inner, (0, 0), Image.composite(inner.getchannel("A"), Image.new("L", im.size, 0), win))
    roof = [P(*APEX), P(EAVE_R, EAVE_Y), P(EAVE_L, EAVE_Y)]
    d.polygon(roof, fill=ROOF)
    d.line(roof + [roof[0]], fill=ROOF, width=max(1, int(1.4 * k)), joint="curve")
    left, right, stem_top = sprout_flat()
    d.line([P(512, STEM_BOTTOM), P(*stem_top)], fill=STEM, width=max(1, int(1.3 * k)))
    d.polygon([P(*q) for q in left], fill=LEAF_D)
    d.polygon([P(*q) for q in right], fill=LEAF_L)
    return im.resize((size, size), Image.LANCZOS)


def rounded(img: Image.Image, size: int) -> Image.Image:
    """입체판을 줄이고 둥근 모서리 바깥을 투명하게(윈도 아이콘 · 브라우저는 모양을 깎지 않는다)."""
    big = img.resize((size * 4, size * 4), Image.LANCZOS).convert("RGBA")
    mask = Image.new("L", big.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, big.width - 1, big.height - 1], radius=int(big.width * 7 / 32), fill=255)
    big.putalpha(mask)
    return big.resize((size, size), Image.LANCZOS)


def main() -> None:
    src = draw_3d()
    assert src.mode == "RGB" and src.size == (1024, 1024)
    src.save(HERE / "icon-source.png", "PNG", optimize=True)
    outs = {
        "icon-512.png": src.resize((512, 512), Image.LANCZOS),
        "icon-180.png": src.resize((180, 180), Image.LANCZOS),
    }
    icos = [flat_png(16), flat_png(32), flat_png(48), rounded(src, 64), rounded(src, 128), rounded(src, 256)]
    for folder in (PUBLIC, DIST):
        for name, im in outs.items():
            im.save(folder / name, "PNG", optimize=True)
        icos[-1].save(folder / "favicon.ico", format="ICO", sizes=[(i.width, i.height) for i in icos],
                      append_images=icos[:-1])
        (folder / "favicon.svg").write_text(svg(), encoding="utf-8")
        print(folder.relative_to(ROOT), "— icon-512 · icon-180 · favicon.ico · favicon.svg")
    print("tools/icon/icon-source.png")


if __name__ == "__main__":
    main()

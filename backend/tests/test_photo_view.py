"""가정용 TODO 100 — 본문에 보일 가벼운 사진 · 사진의 크기."""
from __future__ import annotations

import io
import os

from PIL import Image


def _photo(width: int, height: int, *, orientation: int | None = None, fmt: str = "JPEG", mode: str = "RGB") -> bytes:
    """휴대폰 사진처럼 눌러도 큰 그림 — 무늬가 잘게 섞여 있다."""
    image = Image.frombytes("RGB", (width, height), os.urandom(width * height * 3)).resize((width, height))
    if mode != "RGB":
        image = image.convert(mode)
    out = io.BytesIO()
    extra = {}
    if orientation:
        exif = Image.Exif()
        exif[0x0112] = orientation
        extra["exif"] = exif.tobytes()
    image.save(out, fmt, **({"quality": 92} if fmt == "JPEG" else {}), **extra)
    return out.getvalue()


def _entry(client):
    project = client.post("/api/projects", json={"title": "여행", "status": "in_progress"}).json()
    return client.post(f"/api/projects/{project['id']}/entries", json={"date": "2026-03-05", "title": "나들이", "body": "글"}).json()


def _upload(client, entry_id, name, data, mime="image/jpeg"):
    reply = client.post(f"/api/entries/{entry_id}/attachments", files={"file": (name, data, mime)})
    assert reply.status_code == 201, reply.text
    return reply.json()


def test_big_photo_gets_a_light_copy_and_keeps_the_original(client):
    entry = _entry(client)
    data = _photo(2400, 1800)
    saved = _upload(client, entry["id"], "큰 사진.jpg", data)
    assert (saved["width"], saved["height"]) == (2400, 1800)

    original = client.get(saved["url"])
    assert original.content == data                                   # 원본은 그대로
    light = client.get(saved["url"], params={"v": "view"})
    assert light.status_code == 200 and light.headers["content-type"] == "image/jpeg"
    assert len(light.content) < len(data) / 2
    with Image.open(io.BytesIO(light.content)) as image:
        assert image.size == (1400, 1050)                              # 긴 변 1,400 · 비율 그대로
    assert client.get(saved["url"], params={"v": "view"}).content == light.content   # 두 번째는 만들어 둔 것


def test_sideways_photo_is_turned_upright(client):
    entry = _entry(client)
    saved = _upload(client, entry["id"], "세워 찍음.jpg", _photo(2000, 1500, orientation=6))   # 누운 채 저장 + "돌려 보이라" 표시
    assert (saved["width"], saved["height"]) == (1500, 2000)           # 화면이 받는 크기는 돌린 뒤
    light = client.get(saved["url"], params={"v": "view"})
    with Image.open(io.BytesIO(light.content)) as image:
        assert image.size == (1050, 1400)                              # 줄인 사진도 세워져 있다
        assert image.getexif().get(0x0112) in (None, 1)                # 돌리라는 표시는 남기지 않는다(두 번 돌지 않게)


def test_small_or_moving_or_other_files_come_as_they_are(client):
    entry = _entry(client)
    small = _photo(320, 240)
    saved = _upload(client, entry["id"], "작은 사진.jpg", small)
    assert client.get(saved["url"], params={"v": "view"}).content == small             # 이미 가볍다

    frames = [Image.new("P", (900, 900), color) for color in (1, 2, 3)]
    moving = io.BytesIO()
    frames[0].save(moving, "GIF", save_all=True, append_images=frames[1:], duration=80)
    gif = _upload(client, entry["id"], "움직임.gif", moving.getvalue(), "image/gif")
    assert client.get(gif["url"], params={"v": "view"}).content == moving.getvalue()   # 움직이는 그림은 줄이지 않는다

    text = _upload(client, entry["id"], "메모.txt", b"hello", "text/plain")
    assert (text["width"], text["height"]) == (None, None)
    assert client.get(text["url"], params={"v": "view"}).content == b"hello"

    broken = _upload(client, entry["id"], "깨짐.jpg", b"not a picture at all")
    assert broken["width"] is None
    assert client.get(broken["url"], params={"v": "view"}).content == b"not a picture at all"


def test_see_through_picture_gets_white_ground(client):
    entry = _entry(client)
    image = Image.frombytes("RGB", (1800, 1800), os.urandom(1800 * 1800 * 3)).convert("RGBA")
    image.putalpha(0)                                                   # 모두 비친다
    out = io.BytesIO()
    image.save(out, "PNG")
    saved = _upload(client, entry["id"], "비침.png", out.getvalue(), "image/png")
    light = client.get(saved["url"], params={"v": "view"})
    with Image.open(io.BytesIO(light.content)) as small:
        assert small.size == (1400, 1400) and small.convert("RGB").getpixel((700, 700)) == (255, 255, 255)


def test_light_copies_live_in_the_index_and_are_made_on_upload(client):
    from app.config import get_settings

    entry = _entry(client)
    saved = _upload(client, entry["id"], "큰 사진.jpg", _photo(2000, 2000))
    made = sorted(path.suffix for path in (get_settings().index_dir / "thumbs").iterdir() if ".view" in path.name or path.suffix == ".size")
    assert made == [".jpg", ".size"]                                    # 올린 뒤에 미리 만들어 둔다 · 일 폴더는 어지럽히지 않는다
    listed = client.get(f"/api/entries/{entry['id']}/attachments").json()
    assert [(item["width"], item["height"]) for item in listed] == [(2000, 2000)]
    assert saved["url"].startswith("/files/")

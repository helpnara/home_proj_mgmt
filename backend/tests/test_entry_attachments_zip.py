"""가정용 TODO 96 — 한 진행일지의 첨부를 zip 하나로."""
from __future__ import annotations

import io
import zipfile
from urllib.parse import unquote


def _entry(client, title="나들이 / 첫날"):
    project = client.post("/api/projects", json={"title": "여행", "status": "in_progress"}).json()
    return client.post(f"/api/projects/{project['id']}/entries", json={"date": "2026-03-05", "title": title, "body": "글"}).json()


def _upload(client, entry_id, name, data):
    reply = client.post(f"/api/entries/{entry_id}/attachments", files={"file": (name, data, "application/octet-stream")})
    assert reply.status_code == 201, reply.text
    return reply.json()


def test_all_attachments_come_in_one_zip(client):
    entry = _entry(client)
    _upload(client, entry["id"], "image.jpg", b"first")
    _upload(client, entry["id"], "image.jpg", b"second")       # 휴대폰 사진은 이름이 같다
    _upload(client, entry["id"], "영수증 (최종).pdf", b"%PDF-1.4 receipt")
    _upload(client, entry["id"], "메모.txt", "가나다 " * 200)

    reply = client.get(f"/api/entries/{entry['id']}/attachments.zip")
    assert reply.status_code == 200
    assert reply.headers["content-type"] == "application/zip"
    disposition = reply.headers["content-disposition"]
    assert disposition.startswith("attachment;")
    assert unquote(disposition.split("filename*=UTF-8''")[1]) == "2026-03-05 나들이   첫날 첨부.zip"   # 이름에 못 쓰는 글자는 빈칸으로

    with zipfile.ZipFile(io.BytesIO(reply.content)) as bundle:
        assert bundle.testzip() is None
        names = bundle.namelist()
        assert sorted(names) == sorted(["image.jpg", "image (2).jpg", "영수증 (최종).pdf", "메모.txt"])
        assert {bundle.read("image.jpg"), bundle.read("image (2).jpg")} == {b"first", b"second"}
        assert bundle.read("메모.txt").decode() == "가나다 " * 200
        # 이미 눌린 꼴은 그대로, 글은 눌러 담는다
        assert bundle.getinfo("image.jpg").compress_type == zipfile.ZIP_STORED
        assert bundle.getinfo("메모.txt").compress_type == zipfile.ZIP_DEFLATED


def test_only_this_entry_and_nothing_left_behind(client):
    from app.services import workspace

    first, second = _entry(client, "하나"), _entry(client, "둘")
    _upload(client, first["id"], "a.png", b"a")
    _upload(client, second["id"], "b.png", b"b")
    reply = client.get(f"/api/entries/{first['id']}/attachments.zip")
    with zipfile.ZipFile(io.BytesIO(reply.content)) as bundle:
        assert bundle.namelist() == ["a.png"]
    assert list(workspace.work_dir("export").glob("*.zip.part")) == []   # 보낸 뒤 작업 파일을 지운다


def test_nothing_to_download(client):
    entry = _entry(client, "빈 일지")
    assert client.get(f"/api/entries/{entry['id']}/attachments.zip").status_code == 404
    assert client.get("/api/entries/999999/attachments.zip").status_code == 404

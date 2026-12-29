"""가정용 TODO 109 — 확인 부탁 · 휴대폰 알림."""
from __future__ import annotations

import base64
import json
import os
import struct

import pytest


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _device():
    """받는 기기 하나 — (개인 열쇠, 구독 정보)."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    private = ec.generate_private_key(ec.SECP256R1())
    public = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    auth = os.urandom(16)
    return private, auth, {"p256dh": _b64(public), "auth": _b64(auth)}


def _open(private, auth: bytes, body: bytes) -> dict:
    """기기 쪽에서 푸는 계산(RFC 8291) — 보내는 쪽과 따로 쓴 것."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF

    salt, size = body[:16], body[20]
    sender = body[21:21 + size]
    mine = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    shared = private.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), sender))
    derive = lambda s, m, i, n: HKDF(algorithm=hashes.SHA256(), length=n, salt=s, info=i).derive(m)   # noqa: E731
    ikm = derive(auth, shared, b"WebPush: info\x00" + mine + sender, 32)
    plain = AESGCM(derive(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)).decrypt(
        derive(salt, ikm, b"Content-Encoding: nonce\x00", 12), body[21 + size:], None)
    assert plain.endswith(b"\x02") and struct.unpack("!I", body[16:20])[0] == 4096
    return json.loads(plain[:-1])


@pytest.fixture
def outbox(client, monkeypatch):
    """알림 서버로 나가는 것을 붙잡는다 — (주소, 본문, 머리글)."""
    from app.services import push

    sent: list[tuple[str, bytes, dict]] = []
    codes: dict[str, int] = {}

    def post(endpoint, body, headers):
        sent.append((endpoint, body, headers))
        return codes.get(endpoint, 201)

    monkeypatch.setattr(push, "_post", post)
    post.codes = codes
    post.sent = sent
    return post


def test_push_is_encrypted_signed_and_only_goes_to_known_servers(client, outbox):
    from app.services import push

    private, auth, keys = _device()
    endpoint = "https://web.push.apple.com/시험기기"
    assert push.subscribe("엄마", endpoint, keys["p256dh"], keys["auth"], "아이폰", "https://family.example") == 1
    assert push.send("엄마", "느린 가족", "아빠 님이 확인을 부탁했어요 · 여행 준비", "/#/projects/2026-001?entry=3", "entry-3") == {"sent": 1, "failed": 0, "gone": 0, "why": ""}
    to, body, headers = outbox.sent[0]
    assert to == endpoint and headers["Content-Encoding"] == "aes128gcm" and headers["TTL"] == "86400"
    assert _open(private, auth, body) == {"title": "느린 가족", "body": "아빠 님이 확인을 부탁했어요 · 여행 준비", "url": "/#/projects/2026-001?entry=3", "tag": "entry-3"}
    assert "여행" not in body.decode("latin-1")                                   # 알림 서버는 내용을 읽지 못한다
    # 보낸 곳 서명(VAPID) — 받는 알림 서버의 주소 · 이 서버의 주소 · 서버 공개 열쇠
    token = headers["Authorization"].split("t=")[1].split(",")[0]
    claims = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    assert claims["aud"] == "https://web.push.apple.com" and claims["sub"] == "https://family.example"
    assert headers["Authorization"].endswith(f"k={push.public_key()}") and len(base64.urlsafe_b64decode(push.public_key() + "=")) == 65
    # 알려진 알림 서버가 아니면 받지 않는다(서버가 아무 주소로나 보내지 않게)
    for bad in ("https://evil.example/x", "http://web.push.apple.com/x", "https://fcm.googleapis.com.evil.example/x", "https://127.0.0.1/x"):
        with pytest.raises(ValueError):
            push.subscribe("엄마", bad, keys["p256dh"], keys["auth"])
    with pytest.raises(ValueError):
        push.subscribe("엄마", endpoint, "짧은열쇠", keys["auth"])
    # 사라진 기기(410)는 목록에서 빠진다
    outbox.codes[endpoint] = 410
    assert push.send("엄마", "t", "b")["gone"] == 1 and push.devices("엄마") == []


def test_push_api_needs_a_named_login(client):
    state = client.get("/api/push").json()
    assert state["available"] is False and state["devices"] == 0          # 서버 PC(이름 없음)는 알림을 켤 수 없다
    assert client.post("/api/push/test").status_code == 400
    assert client.put("/api/push/prefs", json={"digest": False}).status_code == 400


def test_ask_marks_done_by_like_or_memo_and_notifies(client, outbox, monkeypatch):
    from app.services import auth as auth_service
    from app.services import entry_asks, push

    monkeypatch.setattr(auth_service, "names_with_password", lambda: {"엄마", "아이", "아빠"})
    _, _, keys = _device()
    push.subscribe("엄마", "https://fcm.googleapis.com/fcm/send/엄마폰", keys["p256dh"], keys["auth"])
    p = client.post("/api/projects", json={"title": "여행 준비", "status": "in_progress"}).json()
    entry = client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-05", "title": "후보지 목록", "body": "제주 · 강릉"}).json()
    before = entry["updated_at"]
    asked = client.post(f"/api/entries/{entry['id']}/ask", json={"to": ["엄마", "아이"], "note": "주말까지  봐 줘"})
    assert asked.status_code == 200
    asks = {item["to"]: item for item in asked.json()["asks"]}
    assert set(asks) == {"엄마", "아이"} and asks["엄마"]["note"] == "주말까지 봐 줘" and not asks["엄마"].get("done_at")
    assert asked.json()["updated_at"] == before                                 # 고침이 아니다
    assert [item["entry_title"] for item in entry_asks.pending_for(client.app.state.conn if hasattr(client.app.state, "conn") else _conn(), "엄마")] == ["후보지 목록"]
    assert len(outbox.sent) == 1 and outbox.sent[0][0].endswith("엄마폰")       # 구독한 기기가 있는 사람에게만 나간다
    # 로그인 계정이 없는 사람 · 받는 사람이 없으면 400
    assert client.post(f"/api/entries/{entry['id']}/ask", json={"to": ["옆집"]}).status_code == 400
    assert client.post(f"/api/entries/{entry['id']}/ask", json={"to": []}).status_code == 400
    # 받은 사람이 확인하면 내려간다
    conn = _conn()
    assert entry_asks.done(conn, entry["id"], "엄마") != []
    assert entry_asks.pending_for(conn, "엄마") == [] and len(entry_asks.pending_for(conn, "아이")) == 1
    assert entry_asks.done(conn, entry["id"], "엄마") == []                     # 두 번째는 바꿀 것이 없다
    # 거두기
    assert client.delete(f"/api/entries/{entry['id']}/ask", params={"to": "아이"}).status_code == 200
    left = client.get(f"/api/projects/{p['id']}/entries").json()[0]["asks"]
    assert [item["to"] for item in left] == ["엄마"] and left[0]["done_at"]


def _conn():
    from app.db import connect

    return connect()


def test_family_rules_for_ask_and_push():
    from app import permissions

    assert permissions._FAMILY_OPEN.match("/api/push/subscribe") and permissions._FAMILY_OPEN.match("/api/push/prefs")
    assert not permissions._FAMILY_OPEN.match("/api/pushx")
    needs = {(method, pattern.pattern): need for method, pattern, need in permissions._FAMILY_RULES}
    assert needs[("POST", r"^/api/entries/(?P<entry>\d+)/ask$")] == permissions._F_TASK      # 부탁은 담당 또는 쓴 사람
    assert needs[("POST", r"^/api/entries/\d+/ask/done$")] == permissions._F_ANY             # 확인은 받은 사람(끝점이 본다)


def test_digest_goes_once_in_the_evening_only_with_unseen_news(client, outbox):
    from datetime import datetime

    from app.services import edits, news_seen, push, push_digest

    _, _, keys = _device()
    push.subscribe("아빠", "https://web.push.apple.com/아빠폰", keys["p256dh"], keys["auth"])
    conn = _conn()
    noon, evening = datetime(2026, 11, 9, 12, 0), datetime(2026, 11, 9, 20, 5)
    edits.record("엄마", "family", "진행일지 추가", "2026-001", 1)
    assert push_digest.tick(conn, noon) == [] and outbox.sent == []            # 저녁이 되기 전에는 보내지 않는다
    assert push_digest.tick(conn, evening) == ["아빠"] and len(outbox.sent) == 1
    assert push_digest.tick(conn, evening) == [] and len(outbox.sent) == 1     # 하루에 한 번
    # 꺼 두면 보내지 않는다 · 모두 확인했으면 보내지 않는다
    push.set_prefs("아빠", {"digest": False})
    assert push.digest_due("아빠", datetime(2026, 11, 10, 21, 0)) is False
    push.set_prefs("아빠", {"digest": True})
    news_seen.mark("아빠", [item["key"] for item in edits.recent(conn, days=7, role=("family",))])
    assert push_digest.tick(conn, datetime(2026, 11, 10, 21, 0)) == [] and len(outbox.sent) == 1


def test_new_entry_notifies_owners_and_people_taking_part(client, outbox):
    """가정용 TODO 109 — 내가 담당하거나 참여하는 일에 새 일지가 올라오면 바로 알린다. 그 종류를 끄면 가지 않는다."""
    from app.services import push

    for name in ("엄마", "할머니", "아이"):
        _, _, keys = _device()
        push.subscribe(name, f"https://web.push.apple.com/{name}", keys["p256dh"], keys["auth"])
    # 담당: 엄마 · 함께하는 사람: 할머니(와 가족이 아닌 이름)
    p = client.post("/api/projects", json={"title": "여행 준비", "status": "in_progress", "owners": ["엄마"],
                                           "partners": [{"team": "부산", "people": "할머니, 옆집 아저씨"}]}).json()
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-05", "title": "후보지 목록", "body": "제주"})
    assert sorted(to.rsplit("/", 1)[-1] for to, _, _ in outbox.sent) == ["엄마", "할머니"]      # 담당 · 참여 — 아이(상관없는 사람)는 받지 않는다
    outbox.sent.clear()
    push.set_prefs("엄마", {"mine": False})
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-06", "title": "숙소", "body": "예약"})
    assert [to.rsplit("/", 1)[-1] for to, _, _ in outbox.sent] == ["할머니"]                     # 끈 사람에게는 가지 않는다
    assert push.prefs("엄마") == {"now": True, "mine": False, "digest": True}


def test_sending_uses_only_what_the_hosted_image_has(client, monkeypatch):
    """v180 에서 놓친 것 — 인터넷 서버 이미지에는 `httpx` 가 없다(Dockerfile 이 시험 도구로 뺀다). 알림은 파이썬 기본 기능으로 보낸다.
    서버 코드 어디에서도 서버에 깔리지 않는 부품을 불러오지 않는다."""
    import io
    import re
    import urllib.error
    import urllib.request
    from pathlib import Path

    from app.services import push

    root = Path(push.__file__).resolve().parents[1]
    dockerfile = (root.parents[1] / "Dockerfile").read_text(encoding="utf-8")
    left_out = re.search(r"grep -v -E '\^\(([^)]*)\)'", dockerfile).group(1).split("|")
    assert "httpx" in left_out
    for path in root.rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        for name in left_out:
            assert not re.search(rf"^\s*(import {name}\b|from {name}\b)", text, re.M), f"{path.name} 이 서버에 없는 {name} 을 불러온다"

    # 실제로 나가는 길 — 응답 번호를 그대로 돌려주고, 4xx 도 오류가 아니라 응답으로 받는다
    seen = {}

    class Reply:
        status = 201

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake(request, timeout=0):
        seen.update(url=request.full_url, method=request.get_method(), body=request.data, headers=dict(request.header_items()))
        if "gone" in request.full_url:
            raise urllib.error.HTTPError(request.full_url, 410, "Gone", {}, io.BytesIO(b""))
        return Reply()

    monkeypatch.setattr(urllib.request, "urlopen", fake)
    assert push._http_post("https://web.push.apple.com/x", b"body", {"TTL": "60", "Content-Encoding": "aes128gcm"}) == 201
    assert seen["method"] == "POST" and seen["body"] == b"body" and seen["headers"]["Ttl"] == "60"
    assert push._http_post("https://web.push.apple.com/gone", b"body", {}) == 410
    # 끝까지 — 기기 하나에 보내 보면 실패한 까닭이 결과에 담긴다
    _, _, keys = _device()
    push.subscribe("엄마", "https://web.push.apple.com/x", keys["p256dh"], keys["auth"])
    assert push.send("엄마", "t", "b") == {"sent": 1, "failed": 0, "gone": 0, "why": ""}

    def refuse(request, timeout=0):
        raise urllib.error.HTTPError(request.full_url, 403, "Forbidden", {}, io.BytesIO(b""))

    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    assert push.send("엄마", "t", "b") == {"sent": 0, "failed": 1, "gone": 0, "why": "알림 서버 응답 403"}

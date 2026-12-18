"""주소창의 이름(Host)이 이 서버가 아니면 받지 않는다 — DNS 리바인딩 막기 (TODO 328)."""
from __future__ import annotations

import socket

from app import share


def test_host_rules(monkeypatch):
    assert share.host_ok(None)
    assert share.host_ok("localhost:8000") and share.host_ok("127.0.0.1:8000") and share.host_ok("[::1]:8000")
    name = socket.gethostname().lower().split(".")[0]
    assert share.host_ok(f"{name}:8000") and share.host_ok(f"{name}.corp.local:8000")
    assert not share.host_ok("evil.example.com:8000")
    monkeypatch.setenv("MD_MGMT_ALLOWED_HOSTS", "team-server, other")
    assert share.host_ok("team-server:8000")


def test_foreign_host_is_refused_even_for_reads(client):
    assert client.get("/api/meta").status_code == 200
    refused = client.get("/api/meta", headers={"host": "evil.example.com"})
    assert refused.status_code == 403
    assert "주소" in refused.json()["detail"]


def test_number_address_is_accepted_and_own_addresses_refresh(monkeypatch):
    """가정용 TODO 39 — 안내한 공유 주소(IP)로 들어온 휴대폰이 403 이던 것: 서버가 켜질 때(와이파이 붙기 전) 한 번
    잡아 둔 "내 주소" 에 그 IP 가 없었다. 숫자 주소는 받고, 내 주소는 다시 구한다."""
    found = [frozenset({"127.0.0.1"})]
    monkeypatch.setattr(share, "_detect_own_addresses", lambda: found[0])
    monkeypatch.setattr(share, "_own_addresses", None)
    assert not share.is_local_host("192.168.45.113")
    assert share.host_ok("192.168.45.113:9425") and share.host_ok("[fe80::1]:9425")   # 숫자 주소 — 돌려 칠 이름이 없다
    assert not share.host_ok("evil.example.com:9425") and not share.host_ok("192.168.45.113.evil.com:9425")
    # 망이 붙어 주소가 생겼다 — 모르는 주소를 물으면 (2초 뒤부터) 다시 구한다
    found[0] = frozenset({"127.0.0.1", "192.168.45.113"})
    monkeypatch.setattr(share, "_own_checked", share.time.monotonic() - 3)
    assert share.is_local_host("192.168.45.113")
    # 주소가 바뀌었다 — 옛 주소는 30초 뒤 더는 서버 PC 가 아니다
    found[0] = frozenset({"127.0.0.1", "192.168.45.120"})
    monkeypatch.setattr(share, "_own_checked", share.time.monotonic() - 31)
    assert not share.is_local_host("192.168.45.113") and share.is_local_host("192.168.45.120")


def test_same_origin_write_passes_and_foreign_does_not():
    assert share.origin_ok("http://192.168.45.113:9425", "192.168.45.113:9425")
    assert not share.origin_ok("http://evil.example.com", "192.168.45.113:9425")
    assert not share.origin_ok("http://192.168.45.50:9425", "192.168.45.113:9425")


def test_phone_on_the_shared_number_address_gets_the_app(client, monkeypatch):
    monkeypatch.setattr(share, "_detect_own_addresses", lambda: frozenset({"127.0.0.1"}))
    monkeypatch.setattr(share, "_own_addresses", None)
    assert client.get("/api/meta", headers={"host": "192.168.45.113:9425"}).status_code == 200
    refused = client.get("/", headers={"host": "evil.example.com", "accept": "text/html,*/*"})
    assert refused.status_code == 403 and "charset=utf-8" in refused.headers["content-type"]
    assert "공유 중" in refused.text and "<html" in refused.text
    refused = client.get("/api/meta", headers={"host": "evil.example.com"})
    assert refused.status_code == 403 and "charset=utf-8" in refused.headers["content-type"]

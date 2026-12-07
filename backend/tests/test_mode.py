"""체험 자료 · 내 자료 모드 (TODO 295)."""
from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.delenv("MD_MGMT_VAULT", raising=False)
    monkeypatch.setenv("MD_MGMT_HOME", str(tmp_path))
    monkeypatch.setenv("MD_MGMT_SHARE", "1")
    get_settings.cache_clear()
    from app import who
    from app.main import app

    who.forget()
    with TestClient(app, client=("127.0.0.1", 51201)) as owner, TestClient(app, client=("10.0.0.77", 51202)) as other:
        yield {"owner": owner, "other": other, "home": tmp_path}
    get_settings.cache_clear()


def _wait(client) -> dict:
    for _ in range(600):
        st = client.get("/api/mode").json()
        if not st["job"]["running"]:
            return st
        time.sleep(0.1)
    raise AssertionError("모드 바꾸기가 끝나지 않음")


def test_reset_and_validation(home):
    owner = home["owner"]
    owner.post("/api/mode", json={"mode": "demo"})
    _wait(owner)
    first = owner.get("/api/projects").json()[0]["id"]
    owner.patch(f"/api/projects/{first}", json={"title": "고친 제목"})
    owner.post("/api/mode", json={"mode": "demo", "reset": True})
    _wait(owner)
    assert "고친 제목" not in [p["title"] for p in owner.get("/api/projects").json()]
    assert owner.post("/api/mode", json={"mode": "x"}).status_code == 400
    assert owner.post("/api/mode", json={"mode": "mine", "mine_dir": "상대경로"}).status_code == 400


def test_fixed_vault_cannot_switch(tmp_path, monkeypatch):
    monkeypatch.setenv("MD_MGMT_VAULT", str(tmp_path / "vault"))
    get_settings.cache_clear()
    from app.main import app

    with TestClient(app, client=("127.0.0.1", 51203)) as owner:
        st = owner.get("/api/mode").json()
        assert st["fixed"] is True and st["choose"] is False
        assert owner.post("/api/mode", json={"mode": "demo"}).status_code == 400
    get_settings.cache_clear()


def test_switch_has_no_gap_and_others_wait(home, monkeypatch):
    """297 — 바꾸는 동안 색인 연결이 비지 않고(예전: "DB가 초기화되지 않았습니다"), 다른 요청은 "바꾸는 중"(503)."""
    from app import deps
    from app.services import mode as svc
    from app.vault import indexer

    owner = home["owner"]
    seen: list[object] = []
    seen_status: list[int] = []
    real = indexer.reindex_all

    def watching(conn, *a, **kw):
        seen.append(deps._conn)
        seen_status.append(owner.get("/api/meta").status_code)
        return real(conn, *a, **kw)

    monkeypatch.setattr("app.vault.indexer.reindex_all", watching)
    owner.post("/api/mode", json={"mode": "demo"})
    _wait(owner)
    assert seen and all(conn is not None for conn in seen)
    assert set(seen_status) == {503}
    assert owner.get("/api/meta").status_code == 200 and len(owner.get("/api/projects").json()) == 20
    assert svc.switching() is False

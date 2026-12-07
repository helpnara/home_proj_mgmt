"""가정용 TODO 6 — 새로 설치한 집은 가족용 기본 속성, 기업용 판에서 갈아탄 집은 쓰던 속성 그대로 (사용자 결정 2026-12-07)."""
from __future__ import annotations

import json

import pytest

pytestmark = pytest.mark.family_types

FAMILY = ["집안일", "수리", "서류", "재정", "학교", "여행"]


def test_fresh_install_gets_family_types_and_keeps_them_after_first_save(client, vault_dir):
    labels = [item["label"] for item in client.get("/api/meta").json()["types"]]
    assert labels == FAMILY
    # 처음 저장(명부)하면 파일에 가족용 목록이 적혀, 파일이 생긴 뒤에도 그대로다
    assert client.post("/api/people", json={"name": "엄마"}).status_code in (200, 201)
    stored = json.loads((vault_dir / "settings.json").read_text(encoding="utf-8"))
    assert [item["label"] for item in stored["project_types"]] == FAMILY
    assert [item["label"] for item in client.get("/api/meta").json()["types"]] == FAMILY
    made = client.post("/api/projects", json={"title": "보일러 점검", "type": "repair"})
    assert made.status_code in (200, 201) and made.json()["type"] == "repair"


def test_home_moved_from_enterprise_keeps_its_types(client, vault_dir):
    # 기업용 판에서 쓰던 설정 파일 — 속성 목록을 따로 적지 않았다(기본값을 쓰던 집)
    (vault_dir / "settings.json").write_text(json.dumps({"author": "엄마", "people": []}, ensure_ascii=False), encoding="utf-8")
    labels = [item["label"] for item in client.get("/api/meta").json()["types"]]
    assert labels[:2] == ["스마트과제", "R&D"]
    # 그 집에서 저장해도 가족용으로 바뀌지 않는다
    assert client.post("/api/people", json={"name": "아빠"}).status_code in (200, 201)
    assert [item["label"] for item in client.get("/api/meta").json()["types"]][:2] == ["스마트과제", "R&D"]

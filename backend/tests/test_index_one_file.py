"""377 (E2) — 면담 · 역량 기록을 저장하면 그 파일만 색인한다(폴더 전체를 다시 읽지 않는다)."""
from __future__ import annotations

from app.config import get_settings


def test_saving_one_activity_indexes_only_that_file(client):
    made = client.post("/api/activities", json={"person": "가팀원", "date": "2026-03-02", "kind": "education", "title": "첫 교육"})
    assert made.status_code in (200, 201), made.text
    # 도구 밖에서 같은 사람 폴더에 파일을 하나 넣어 둔다 — 저장 하나로는 색인에 들어오지 않는다
    folder = next((get_settings().people_dir).glob("*/activities"))
    (folder / "2026-03-03-바깥.md").write_text("---\nperson: 가팀원\ndate: 2026-03-03\nkind: education\ntitle: 바깥에서 넣음\n---\n", encoding="utf-8")
    second = client.post("/api/activities", json={"person": "가팀원", "date": "2026-03-04", "kind": "education", "title": "둘째 교육"})
    assert second.status_code in (200, 201)
    titles = {row["title"] for row in client.get("/api/activities", params={"person": "가팀원"}).json()}
    assert {"첫 교육", "둘째 교육"} <= titles and "바깥에서 넣음" not in titles
    # [다시 읽기]는 전체를 맞춘다
    client.post("/api/reindex")
    titles = {row["title"] for row in client.get("/api/activities", params={"person": "가팀원"}).json()}
    assert "바깥에서 넣음" in titles

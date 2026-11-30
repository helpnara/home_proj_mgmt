"""371 (D9) — 과제 하나만 되살리기: 전체 백업 · 과제 백업 ZIP, 같은 번호면 새 번호로 · 덮어쓰기(지금 것은 보관함)."""
from __future__ import annotations


def _upload(client, data: bytes) -> dict:
    response = client.post("/api/backup/restore/project/inspect", content=data,
                           headers={"content-type": "application/zip"})
    assert response.status_code == 200, response.text
    return response.json()


def test_restore_one_project_from_project_backup(client):
    made = client.post("/api/projects", json={"title": "되살릴 과제", "status": "in_progress"}).json()
    client.post(f"/api/projects/{made['id']}/entries", json={"title": "일지 하나", "body": "원래 내용"})
    backup = client.get(f"/api/projects/{made['id']}/export", params={"format": "backup"})
    assert backup.status_code == 200, backup.text
    # 지금 과제를 고친 뒤 — 백업은 옛 모습
    client.patch(f"/api/projects/{made['id']}", json={"title": "고친 제목"})
    report = _upload(client, backup.content)
    item = report["items"][0]
    assert item["id"] == made["id"] and item["exists"] and item["current_title"] == "고친 제목"
    # 새 번호로 — 둘이 함께 있다
    done = client.post("/api/backup/restore/project", json={"token": report["token"], "key": item["key"], "mode": "new"}).json()
    assert done["renumbered"] and done["id"] != made["id"]
    assert client.get(f"/api/projects/{done['id']}").json()["title"] == "되살릴 과제"
    assert client.get(f"/api/projects/{made['id']}").json()["title"] == "고친 제목"
    assert any(e["title"] == "일지 하나" for e in client.get(f"/api/projects/{done['id']}/entries").json())
    # 덮어쓰기 — 지금 것은 보관함으로, 백업의 것이 그 번호로
    report = _upload(client, backup.content)
    done = client.post("/api/backup/restore/project", json={"token": report["token"], "key": "", "mode": "overwrite"}).json()
    assert done["replaced"] == made["id"] and done["id"] == made["id"]
    assert client.get(f"/api/projects/{made['id']}").json()["title"] == "되살릴 과제"
    trash = client.get("/api/trash").json()
    assert any("고친 제목" in (row.get("label") or "") for row in (trash.get("items") if isinstance(trash, dict) else trash))


def test_restore_rejects_merged_export(client):
    made = client.post("/api/projects", json={"title": "합친 문서", "status": "in_progress"}).json()
    merged = client.get(f"/api/projects/{made['id']}/export", params={"format": "zip"})
    if merged.status_code != 200:
        return
    response = client.post("/api/backup/restore/project/inspect", content=merged.content,
                           headers={"content-type": "application/zip"})
    assert response.status_code == 400

"""지우고 되돌릴 때 — 번호와 접수 연결 (TODO 145 · 146).

지키는 약속:
  * 번호는 한 번 쓰면 다시 쓰지 않는다 — 삭제 보관함에 간 과제·접수의 번호도 센다 (146)
  * 되돌리면 같은 번호가 둘이 되는 경우는 막고 까닭을 말한다 (기존 자료)
  * 다시 읽을 때 같은 번호의 폴더가 둘이면 알린다
  * 과제를 지우면 그 과제로 착수·병합된 접수는 묻지 않고 풀(검토중)로, 흔적은 검토기록 한 줄 (145)
  * 보관함에서 과제를 되돌리면 접수가 **아직 풀에 있을 때만** 다시 잇는다
  * 그 사이 다시 승격·반려됐으면 잇지 않고 과제 쪽 접수 표지를 뗀다 — 접수 하나에 착수 과제 하나
"""
from __future__ import annotations

import shutil


def _trash_name(client, kind: str, number: str) -> str:
    items = client.get("/api/trash").json()
    items = items["items"] if isinstance(items, dict) else items
    if kind == "project":
        return next(x["trash_name"] for x in items if x["kind"] == "project" and x["project_id"] == number)
    return next(x["trash_name"] for x in items if x["kind"] == kind and x["label"].startswith(number))


def test_deleted_project_number_is_not_reused(client):
    a = client.post("/api/projects", json={"title": "에이"}).json()["id"]
    client.post(f"/api/projects/{a}/archive")
    b = client.post("/api/projects", json={"title": "비"}).json()["id"]
    assert a != b
    assert client.post(f"/api/trash/{_trash_name(client, 'project', a)}/restore").status_code == 200
    assert sorted(p["id"] for p in client.get("/api/projects").json()) == sorted([a, b])


def test_restore_refuses_duplicate_number_from_old_data(client, vault_dir):
    """이 규칙 전에 이미 같은 번호를 받은 과제가 있으면 되돌리지 않는다 — 한쪽이 목록에서 사라진다."""
    vault = vault_dir
    a = client.post("/api/projects", json={"title": "에이"}).json()["id"]
    client.post(f"/api/projects/{a}/archive")
    name = _trash_name(client, "project", a)
    # 예전 규칙대로 같은 번호의 새 과제가 생긴 상태를 손으로 만든다
    trashed = vault / ".trash" / name
    same = vault / "projects" / f"{a}-비"
    shutil.copytree(trashed, same)
    text = (same / "index.md").read_text(encoding="utf-8").replace("title: 에이", "title: 비")
    (same / "index.md").write_text(text, encoding="utf-8")
    client.post("/api/reindex")
    response = client.post(f"/api/trash/{name}/restore")
    assert response.status_code in (400, 409), response.text
    assert "같은 번호" in response.text


def test_reindex_reports_two_folders_with_one_number(client, vault_dir):
    vault = vault_dir
    a = client.post("/api/projects", json={"title": "에이"}).json()["id"]
    src = next((vault / "projects").iterdir())
    shutil.copytree(src, vault / "projects" / f"{a}-복사본")
    result = client.post("/api/reindex").json()
    assert any("같은 번호" in item["reason"] for item in result["problems"])


    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다

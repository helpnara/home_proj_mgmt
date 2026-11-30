"""지운 뒤 [되돌리기] — 지우기 응답에 보관함 이름이 실린다 (TODO 354)."""
from __future__ import annotations


def test_delete_responses_carry_the_trash_name_and_it_restores(client):
    project = client.post("/api/projects", json={"title": "되돌리기 과제", "status": "in_progress"}).json()
    entry = client.post(f"/api/projects/{project['id']}/entries", json={"title": "지울 일지", "body": "내용"}).json()
    response = client.delete(f"/api/entries/{entry['id']}")
    assert response.status_code == 204
    from urllib.parse import quote, unquote

    name = unquote(response.headers.get("x-trash-name") or "")
    assert name
    assert all(e["title"] != "지울 일지" for e in client.get(f"/api/projects/{project['id']}/entries").json())
    assert client.post(f"/api/trash/{quote(name)}/restore").status_code == 200
    assert any(e["title"] == "지울 일지" for e in client.get(f"/api/projects/{project['id']}/entries").json())

    archived = client.post(f"/api/projects/{project['id']}/archive")
    assert archived.status_code == 204 and archived.headers.get("x-trash-name")
    # 읽기에는 붙지 않는다
    assert "x-trash-name" not in client.get("/api/projects").headers

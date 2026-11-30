"""과제목록에서 여러 개 골라 한꺼번에 (TODO 353)."""
from __future__ import annotations


def _make(client, title, **extra):
    return client.post("/api/projects", json={"title": title, "status": "in_progress", **extra}).json()["id"]


def test_bulk_status_group_tags_no_report_and_archive(client):
    a = _make(client, "가", tags=["데이터"])
    b = _make(client, "나", tags=["MES"])
    done = client.post("/api/projects/bulk", json={"ids": [a, b], "status": "on_hold", "group": "3분기",
                                                    "add_tags": ["공정"], "remove_tags": ["mes"], "no_report": True}).json()
    assert done == {"done": [a, b], "failed": []}
    pa = client.get(f"/api/projects/{a}").json()
    pb = client.get(f"/api/projects/{b}").json()
    assert pa["status"] == pb["status"] == "on_hold" and pa["group"] == pb["group"] == "3분기"
    assert sorted(pa["tags"]) == ["공정", "데이터"] and pb["tags"] == ["공정"]
    assert pa["no_report"] is True
    # 상태를 바꾸면 과제마다 진행일지 줄
    assert any(e["title"].startswith("(상태)") for e in client.get(f"/api/projects/{a}/entries").json())
    # 없는 과제는 실패 목록으로, 나머지는 그대로 진행
    result = client.post("/api/projects/bulk", json={"ids": [a, "2099-999"], "status": "in_progress"}).json()
    assert result["done"] == [a] and result["failed"][0]["id"] == "2099-999"
    # 보관
    archived = client.post("/api/projects/bulk", json={"ids": [a, b], "archive": True}).json()
    assert archived["done"] == [a, b]
    assert client.get(f"/api/projects/{a}").status_code == 404
    # 바꿀 것이 없으면 400
    c = _make(client, "다")
    assert client.post("/api/projects/bulk", json={"ids": [c]}).status_code == 400

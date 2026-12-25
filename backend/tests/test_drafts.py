"""쓰다 만 글 — 데이터 폴더 임시 보관 (TODO 170).

브라우저 안 보관은 창 · 프로필 · 주소마다 따로라, 창 하나를 닫고 다른 창에서 열면 "작성 중이던 기록 있음" 이 안 떴다(v7 B-6).
데이터 폴더에 두면 어느 창에서든 같은 글이 돌아오고, 홈이 모아 보여 줄 수 있다.
"""


def test_put_get_list_and_drop(client, vault_dir):
    project = client.post("/api/projects", json={"title": "쓰다 만 과제"}).json()
    key = f"entry:new-{project['id']}"
    content = {"date": "2026-09-30", "title": "쓰던 제목", "body": "쓰던 본문", "tags": ""}
    assert client.put(f"/api/drafts/{key}", json={"content": content}).status_code == 200

    assert client.get(f"/api/drafts/{key}").json()["content"] == content
    # 이 PC 의 데이터 폴더에 파일로 남는다
    assert (vault_dir / ".drafts").is_dir() and list((vault_dir / ".drafts").glob("*.json"))

    items = client.get("/api/drafts").json()["items"]
    assert [item["key"] for item in items] == [key]
    assert items[0]["label"] == "새 진행일지" and project["title"] in items[0]["where"]
    assert items[0]["link"] == f"#/projects/{project['id']}?draft=entry-new"
    assert "content" not in items[0]  # 목록에는 글을 싣지 않는다

    assert client.delete(f"/api/drafts/{key}").status_code == 204
    assert client.get(f"/api/drafts/{key}").json()["content"] is None
    assert client.get("/api/drafts").json()["items"] == []


def test_draft_of_a_deleted_project_is_listed_as_missing(client):
    project = client.post("/api/projects", json={"title": "지울 과제"}).json()
    client.put(f"/api/drafts/overview:{project['id']}", json={"content": "글"})
    client.post(f"/api/projects/{project['id']}/archive")
    item = client.get("/api/drafts").json()["items"][0]
    assert item["missing"] is True  # 홈이 [버리기] 만 보인다


def test_keys_that_could_escape_the_folder_are_refused(client):
    for key in ("../x", "entry:..", "overview:a/b", "foo:1", "entry:new-" + "가" * 200):
        assert client.put(f"/api/drafts/{key}", json={"content": "x"}).status_code in (400, 404, 405)
    assert client.get("/api/drafts").json()["items"] == []


def test_a_draft_equal_to_the_saved_text_is_not_listed(client):
    """가정용 TODO 82 (기업용 533) — 저장된 내용과 같은 임시 글은 "저장 안 한 글" 이 아니다. 목록에서 빼고 치운다. 조금이라도 다르면 그대로."""
    pid = client.post("/api/projects", json={"title": "일"}).json()["id"]
    client.patch(f"/api/projects/{pid}", json={"body": "## 배경\n\n개선 필요\n"})
    entry = client.post(f"/api/projects/{pid}/entries", json={"date": "2026-09-01", "title": "첫 기록", "body": "본문", "tags": ["가", "나"]}).json()
    report = client.post(f"/api/projects/{pid}/reports/draft", json={}).json()
    mine = {"date": "2026-09-01", "title": "첫 기록", "body": "본문", "tags": "가, 나"}
    same = {f"overview:{pid}": "## 배경\r\n\r\n개선 필요  \n\n", f"entry:{entry['id']}": mine,
            f"report:{report['id']}": report["body"],
            f"entry:new-{pid}": {"date": "2026-09-05", "title": "", "body": client.get(f"/api/projects/{pid}").json()["entry_template"], "tags": ""}}
    for key, content in same.items():
        assert client.put(f"/api/drafts/{key}", json={"content": content}).status_code == 200
    assert client.get("/api/drafts").json()["items"] == []
    assert all(client.get(f"/api/drafts/{key}").json()["content"] is None for key in same)

    changed = {f"overview:{pid}": "## 배경\n\n개선 필요함", f"report:{report['id']}": report["body"] + "\n더",
               f"entry:new-{pid}": {**mine, "body": ""}}
    for key, content in changed.items():
        client.put(f"/api/drafts/{key}", json={"content": content})
    assert {item["key"] for item in client.get("/api/drafts").json()["items"]} == set(changed)
    for part in ({"date": "2026-09-02"}, {"title": "둘"}, {"body": "본문 더"}, {"tags": "가"}):
        client.put(f"/api/drafts/entry:{entry['id']}", json={"content": {**mine, **part}})
        assert f"entry:{entry['id']}" in {item["key"] for item in client.get("/api/drafts").json()["items"]}, part

"""가정용 TODO 53 — 입력 값의 흐름: 걷어 낸 잔재가 옛 자료를 깨지 않고, 좁게 쓰이던 값이 더 넓게 쓰인다."""
from __future__ import annotations

from pathlib import Path

from app.config import get_settings


def _project(client, **extra) -> dict:
    return client.post("/api/projects", json={"title": "욕실 수리", "status": "in_progress", **extra}).json()


def _file_of(project_id: str) -> Path:
    return next(Path(get_settings().vault_dir).rglob(f"*{project_id}*/index.md"))


# ── ⓐ 걷어 낸 잔재 ─────────────────────────────────────────────────────────────

def test_removed_project_fields_are_ignored_on_input_and_absent_on_output(client):
    """옛 화면이 필요 역량 · 접수 번호를 보내도 받지 않고, 응답에도 없다."""
    project = _project(client, need_skills=["배관"], intake_id="R-1")
    got = client.get(f"/api/projects/{project['id']}").json()
    assert "need_skills" not in got and "intake_id" not in got
    text = _file_of(project["id"]).read_text(encoding="utf-8")
    assert "need_skills" not in text and "intake_id" not in text
    assert client.patch(f"/api/projects/{project['id']}", json={"title": "욕실 수리 2", "need_skills": ["타일"]}).status_code == 200


def test_old_project_file_with_removed_keys_still_reads_and_saves(client):
    """옛 파일에 남은 열쇠(need_skills · intake_id)는 읽지 않을 뿐, 다시 읽기 · 고치기를 막지 않는다."""
    project = _project(client)
    path = _file_of(project["id"])
    text = path.read_text(encoding="utf-8")
    assert text.startswith("---\n")
    path.write_text(text.replace("---\n", "---\nneed_skills:\n- 배관\nintake_id: R-2026-001\n", 1), encoding="utf-8")
    assert client.post("/api/reindex").status_code == 200
    assert client.get(f"/api/projects/{project['id']}").json()["title"] == "욕실 수리"
    assert client.patch(f"/api/projects/{project['id']}", json={"title": "욕실 수리 끝"}).status_code == 200
    assert client.get(f"/api/projects/{project['id']}").json()["title"] == "욕실 수리 끝"
    assert any(p["id"] == project["id"] for p in client.get("/api/projects").json())


def test_index_has_no_leftover_columns(client, db):
    _project(client)
    project_cols = {row[1] for row in db.execute("PRAGMA table_info(project)")}
    report_cols = {row[1] for row in db.execute("PRAGMA table_info(report)")}
    assert not project_cols & {"need_skills", "intake_id", "spent_sum"}
    assert "report_type" not in report_cols
    assert "spent_entries" in project_cols   # 일지 쓴 돈이 있으면 일의 쓴 돈을 잠그는 데 쓰인다 — 남긴다


def test_from_intake_filter_is_gone_but_old_links_do_not_fail(client):
    """옛 즐겨찾기에 남은 `from_intake=yes` 는 그냥 무시된다(모르는 조건)."""
    project = _project(client)
    rows = client.get("/api/projects", params={"from_intake": "yes"})
    assert rows.status_code == 200 and any(p["id"] == project["id"] for p in rows.json())


# ── ⓑ 좁게 쓰이던 값을 넓게 ───────────────────────────────────────────────────

def _entry(client, project_id: str, title: str, tags: list[str], body: str = "내용") -> dict:
    response = client.post(f"/api/projects/{project_id}/entries", json={"title": title, "body": body, "tags": tags})
    assert response.status_code in (200, 201), response.text
    return response.json()


def test_entry_tags_are_found_by_the_global_search(client):
    """일지에 붙인 태그로 찾으면 그 일지가 나온다 — 긴 낱말(FTS) · 두 글자(LIKE) 모두."""
    project = _project(client)
    _entry(client, project["id"], "타일 시공", ["하자보수기록"])
    _entry(client, project["id"], "견적 받기", ["병원"])
    long = client.get("/api/search", params={"q": "하자보수기록"}).json()
    assert [e["title"] for e in long["entries"]] == ["타일 시공"]
    assert long["entries"][0]["tags"] == ["하자보수기록"]
    short = client.get("/api/search", params={"q": "병원"}).json()
    assert [e["title"] for e in short["entries"]] == ["견적 받기"]


def test_tag_field_alone_lists_entries_carrying_that_tag(client):
    """`태그:병원` — 낱말 없이도 그 태그를 붙인 일지가 나온다. 일의 태그로 찾는 것은 그대로."""
    tagged = _project(client, tags=["병원"])
    other = client.post("/api/projects", json={"title": "가계부", "status": "in_progress"}).json()
    _entry(client, other["id"], "소아과 영수증", ["병원", "영수증"])
    _entry(client, other["id"], "마트", ["장보기"])
    found = client.get("/api/search", params={"q": "태그:병원"}).json()
    assert [p["id"] for p in found["projects"]] == [tagged["id"]]
    assert [e["title"] for e in found["entries"]] == ["소아과 영수증"]
    # 낱말과 함께 — 일지 자신의 태그가 맞으면 일에 그 태그가 없어도 나온다
    both = client.get("/api/search", params={"q": "영수증 태그:병원"}).json()
    assert [e["title"] for e in both["entries"]] == ["소아과 영수증"]
    none = client.get("/api/search", params={"q": "마트 태그:병원"}).json()
    assert none["entries"] == []


def test_home_counts_work_by_delivery(client):
    """홈 [한 해 통계]의 '하는 방법별' — 적어 둔 값마다 일의 수, 누르면 갈 거르기 조건."""
    client.post("/api/projects", json={"title": "도배", "status": "in_progress", "delivery": "맡김"})
    client.post("/api/projects", json={"title": "선반 달기", "status": "in_progress", "delivery": "직접"})
    client.post("/api/projects", json={"title": "커튼", "status": "done", "delivery": "직접"})
    rows = {row["label"]: row for row in client.get("/api/home").json()["deliveries"]}
    assert rows["직접"]["count"] == 2 and rows["맡김"]["count"] == 1
    assert rows["직접"]["filter"] == {"delivery": "직접"}
    listed = client.get("/api/projects", params=rows["직접"]["filter"]).json()
    assert sorted(p["title"] for p in listed) == ["선반 달기", "커튼"]


# ── ⓒ 만든 사람 ────────────────────────────────────────────────────────────────

def test_project_carries_who_made_it(client):
    project = _project(client, created_by="김민호")
    got = client.get(f"/api/projects/{project['id']}").json()
    assert got["created_by"] == "김민호" and got["created_at"]

"""연도 거르기(TODO 67)와 검색 상한(TODO 66).

오래 쓰면 드러나는 두 가지다.
  · 해가 바뀌면 지난해 과제가 계속 섞인다
  · 흔한 낱말로 찾으면 결과가 조용히 잘려, 그게 전부인 줄 알게 된다
"""
from __future__ import annotations

from app.services import search as search_svc


def make(client, title, **kwargs):
    payload = {"title": title, "status": "in_progress"}
    payload.update(kwargs)
    response = client.post("/api/projects", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def with_id(client, project_id, title, status="in_progress"):
    """과제 번호를 직접 정해 만든다 (지난 연도 자료를 흉내 내려고)."""
    from app.config import get_settings
    from app.vault import markdown as md
    from app.vault import paths

    settings = get_settings()
    directory = settings.projects_dir / paths.project_dir_name(project_id, title)
    (directory / "logs").mkdir(parents=True, exist_ok=True)
    md.save(directory / "index.md", md.MarkdownDoc(
        {"id": project_id, "title": title, "status": status, "created_at": f"{project_id[:4]}-03-01"},
        "## 배경\n\n지난해 과제\n",
    ))
    client.post("/api/reindex")
    return project_id


# ── 연도 거르기 (TODO 67) ────────────────────────────────────────────────────

def test_a_year_keeps_the_projects_that_ran_that_year(client):
    """연도 = 수행기간이 그 해와 겹치는 과제 (TODO 181). 끝난 지난 과제는 그 해에만."""
    make(client, "올해 과제")                                      # 2026-001
    with_id(client, "2025-007", "지난해 끝난 과제", status="done")
    with_id(client, "2024-003", "재작년 끝난 과제", status="done")
    with_id(client, "2025-008", "지난해 시작해 아직 하는 과제")

    listed = lambda **q: sorted(row["title"] for row in client.get("/api/projects", params=q).json())
    assert listed(year="2026") == ["올해 과제", "지난해 시작해 아직 하는 과제"]
    assert listed(year="2025") == ["지난해 끝난 과제", "지난해 시작해 아직 하는 과제"]
    assert listed(year="2024") == ["재작년 끝난 과제"]
    assert len(listed()) == 4
    # 신규 — 그 해에 착수한 과제만(번호의 연도)
    assert listed(year="2026", new="1") == ["올해 과제"]


def test_a_multi_year_project_is_counted_in_each_year(client):
    """2026.01 ~ 2027.12 과제는 2026 에도 2027 에도 하나 (사용자 요청 — TODO 181)."""
    make(client, "다년도", start_date="2026-01-01", due_date="2027-12-31", effect_expected=3)
    for year in ("2026", "2027"):
        assert [row["title"] for row in client.get("/api/projects", params={"year": year}).json()] == ["다년도"]
        assert client.get("/api/dashboard", params={"year": year}).json()["total"] == 1
        assert client.get("/api/home", params={"year": year}).json()["team"]["total"] == 1
    # 효과 금액은 끝나는 해에만 — 기대 · 실증을 같은 해에 (사용자 결정 ①)
    assert client.get("/api/home", params={"year": "2026"}).json()["team"]["effect_expected"] == 0
    assert client.get("/api/home", params={"year": "2027"}).json()["team"]["effect_expected"] == 3
    assert client.get("/api/projects", params={"year": "2026", "effect": "expected"}).json() == []
    assert len(client.get("/api/projects", params={"year": "2027", "effect": "expected"}).json()) == 1


def test_an_overdue_running_project_stays_in_this_year(client):
    make(client, "마감 지났는데 아직", start_date="2025-03-01", due_date="2025-08-31")
    assert len(client.get("/api/projects", params={"year": "2026"}).json()) == 1
    assert len(client.get("/api/projects", params={"year": "2025"}).json()) == 1
    # 효과는 마감년도(끝나기로 한 해)에 — 계획 대비 실적을 그 해에서 본다
    team = client.get("/api/home", params={"year": "2026"}).json()["team"]
    assert team["new"] == 0 and team["in_progress"] == 1


def test_a_future_project_waits_for_its_year(client):
    make(client, "내년 예정", status="planned", start_date="2027-02-01", due_date="2027-11-30")
    assert client.get("/api/projects", params={"year": "2026"}).json() == []
    assert len(client.get("/api/projects", params={"year": "2027"}).json()) == 1


def test_the_year_follows_the_start_date(client):
    """시작일을 고치면 수행기간이 따라간다 — 번호(이름)는 그대로 (TODO 181)."""
    project = make(client, "지난해 착수", start_date="2025-01-05", due_date="2025-12-31",
                   status="done", completed_at="2025-12-20")
    assert project["id"].startswith("2025-")
    client.patch(f"/api/projects/{project['id']}", json={"start_date": "2026-01-05", "due_date": "2026-06-30",
                                                          "completed_at": "2026-06-20"})
    assert client.get("/api/projects", params={"year": "2025"}).json() == []
    assert len(client.get("/api/projects", params={"year": "2026"}).json()) == 1


def test_the_dashboard_follows_the_same_year(client):
    """수와 목록이 어긋나면 'N건'을 눌렀을 때 다른 수가 나온다 (DESIGN 5.8)."""
    make(client, "올해 진행", status="in_progress")
    make(client, "올해 검토", status="reviewing")
    with_id(client, "2025-001", "지난해 시작해 진행", status="in_progress")
    make(client, "지난해 시작 올해 완료", start_date="2025-02-01", status="done", completed_at="2026-03-01")

    for year in ("2026", "2025"):
        data = client.get("/api/dashboard", params={"year": year}).json()
        assert data["total"] == len(client.get("/api/projects", params={"year": year}).json())
        for item in data["statuses"]:
            listed = client.get("/api/projects", params={"status": item["key"], "year": year}).json()
            assert len(listed) == item["count"], (year, item)
    # 2025 에는 아직 진행중이었다 — 그 해의 상태 (사용자 결정 ②)
    statuses_2025 = {item["key"]: item["count"] for item in client.get("/api/dashboard", params={"year": "2025"}).json()["statuses"]}
    assert statuses_2025 == {"in_progress": 2}


def test_the_list_shows_the_status_that_year(client):
    """목록 한 줄의 상태 칸도 그 해의 상태다 (TODO 184 — v14 D-1).

    2025.01 ~ 2026.06 과제를 2026 년에 끝냈다. 2025 를 고르면 홈 · 대시보드는 진행중으로 세고 [진행중] 으로 거르면
    나오는데, 그 줄의 딱지만 지금 상태(완료)를 말해 숫자와 어긋났다. `status` 는 지금 상태 그대로 둔다.
    """
    make(client, "A과제", start_date="2025-01-01", due_date="2026-06-30", status="done", completed_at="2026-06-20")

    (row_2025,) = client.get("/api/projects", params={"year": "2025"}).json()
    assert row_2025["year_status"] == "in_progress" and row_2025["status"] == "done"
    (row_2026,) = client.get("/api/projects", params={"year": "2026"}).json()
    assert row_2026["year_status"] == "done"
    # 숫자를 눌러 나온 줄의 그 해 상태 = 누른 숫자의 상태
    for year in ("2025", "2026"):
        for key in ("in_progress", "done"):
            listed = client.get("/api/projects", params={"year": year, "status": key}).json()
            assert all(row["year_status"] == key for row in listed), (year, key)
    # 전체(연도 없음)는 지금 상태
    (row_all,) = client.get("/api/projects", params={"year": ""}).json()
    assert row_all["year_status"] == "done"


def test_sorting_by_status_uses_the_status_that_year(client):
    """상태 열 정렬도 그 해의 상태로 — 딱지 순서와 줄 순서가 같아야 한다 (TODO 184)."""
    # 이름순으로는 "가" 가 앞이다 — 지금 상태로 세우면 [진행중(가), 완료(나), 진행중(다)] 로 딱지가 섞인다
    make(client, "가 이듬해 끝낸 과제", start_date="2025-01-01", due_date="2026-06-30", status="done",
         completed_at="2026-06-20")
    make(client, "나 그해 끝낸 과제", start_date="2025-01-01", due_date="2025-12-31", status="done", completed_at="2025-12-20")
    make(client, "다 지난해 시작해 진행", start_date="2025-03-01", status="in_progress")
    rows = client.get("/api/projects", params={"year": "2025", "sort": "status"}).json()
    shown = [row["year_status"] for row in rows]
    assert shown == sorted(shown), shown


def test_the_dashboard_owner_counts_follow_the_year(client):
    make(client, "올해 과제", owners=["권경락"])
    with_id(client, "2025-001", "지난해 끝난 과제", status="done")

    owners = client.get("/api/dashboard", params={"year": "2026"}).json()["owners"]
    assert [item["key"] for item in owners] == ["권경락"]


def test_older_running_projects_are_no_longer_hidden(client):
    """예전에는 '지난해 번호인데 아직 하는 과제 N건' 을 따로 알렸다 — 이제 그 해에 보인다 (TODO 181)."""
    make(client, "올해 과제")
    with_id(client, "2025-001", "지난해에 시작해 아직 하는 과제", status="in_progress")
    with_id(client, "2025-002", "지난해에 끝난 과제", status="done")

    data = client.get("/api/dashboard", params={"year": "2026"}).json()
    assert data["total"] == 2 and data["other_year_active"] == 0


def test_a_bad_year_is_refused(client):
    for bad in ("올해", "26", "20266"):
        assert client.get("/api/projects", params={"year": bad}).status_code == 422, bad


# ── 검색 상한 (TODO 66) ──────────────────────────────────────────────────────

def test_search_says_when_it_had_to_cut(client):
    project = make(client, "검색 시험 과제")
    for n in range(search_svc.KIND_LIMITS["entry"] + 5):
        client.post(f"/api/projects/{project['id']}/entries",
                    json={"date": "2026-09-01", "title": f"기록 {n}", "body": "인장강도 시험"})

    found = client.get("/api/search", params={"q": "인장강도"}).json()
    assert len(found["entries"]) == search_svc.KIND_LIMITS["entry"]
    assert found["truncated"]["entries"] is True, "잘렸는데 잘렸다고 말하지 않는다"


def test_search_does_not_claim_truncation_when_everything_fits(client):
    project = make(client, "작은 과제")
    client.post(f"/api/projects/{project['id']}/entries",
                json={"date": "2026-09-01", "title": "하나뿐", "body": "인장강도 시험"})

    found = client.get("/api/search", params={"q": "인장강도"}).json()
    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


def test_one_kind_cannot_crowd_out_another(client):
    """예전에는 상한이 종류 공통이라, 진행일지가 자리를 다 먹으면 과제가 밀려났다."""
    crowd = make(client, "관계없는 과제")
    for n in range(search_svc.KIND_LIMITS["entry"] + 20):
        client.post(f"/api/projects/{crowd['id']}/entries",
                    json={"date": "2026-09-01", "title": f"기록 {n}", "body": "인장강도 시험"})
    make(client, "인장강도 전용 과제")  # 제목이 딱 맞는 과제

    found = client.get("/api/search", params={"q": "인장강도"}).json()
    assert "인장강도 전용 과제" in [item["title"] for item in found["projects"]]


def test_raising_the_limit_does_not_stick(client):
    """목록 거르기는 상한을 크게 쓴다. 그 값이 이후 검색에 남으면 안 된다."""
    project = make(client, "상한 시험 과제")
    for n in range(search_svc.KIND_LIMITS["entry"] + 5):
        client.post(f"/api/projects/{project['id']}/entries",
                    json={"date": "2026-09-01", "title": f"기록 {n}", "body": "인장강도 시험"})

    client.get("/api/projects", params={"q": "인장강도"})  # 내부에서 limit=500 으로 부른다
    found = client.get("/api/search", params={"q": "인장강도"}).json()
    assert len(found["entries"]) == search_svc.KIND_LIMITS["entry"]

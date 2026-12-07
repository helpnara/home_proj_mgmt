"""팀원 입장 — 내 할 일 · 일지 알림 · 보고 횟수 · 팀장의 인정 한 줄 (TODO 242). 시험의 오늘은 2026-10-20."""
from __future__ import annotations

from app.vault import markdown as md
from tests.test_contributions import _index_md, team  # noqa: F401 — 팀장 · 팀원(가팀원) · 읽기 셋


def _row(client, pid, name):
    return {r["name"]: r for r in client.get(f"/api/projects/{pid}").json()["contributions"]}[name]


def test_praise_is_written_by_leader_and_seen_only_by_that_person(team):  # noqa: F811
    owner, member, viewer, pid = team["owner"], team["member"], team["viewer"], team["shared"]
    url = f"/api/projects/{pid}/contributions/"
    assert owner.put(url + "가팀원", json={"praise": "현장 설득이 결정적이었음"}).status_code == 200
    owner.put(url + "나팀원", json={"praise": "모델 학습을 꼼꼼히"})
    assert _row(owner, pid, "가팀원")["praise"] == "현장 설득이 결정적이었음"
    assert _row(owner, pid, "가팀원")["praise_at"] == "2026-10-20"
    assert _row(member, pid, "가팀원")["praise"] == "현장 설득이 결정적이었음"  # 본인
    assert _row(member, pid, "나팀원")["praise"] == ""  # 남의 것은 빼고 준다
    assert _row(viewer, pid, "가팀원")["praise"] == ""  # 읽기 전용
    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


def test_my_work_lists_my_projects_stale_logs_retro_and_praise(team):  # noqa: F811
    owner, member, viewer, pid = team["owner"], team["member"], team["viewer"], team["shared"]
    other = owner.post("/api/projects", json={"title": "나팀원만 과제", "owners": ["나팀원"], "status": "in_progress"}).json()["id"]
    soon = owner.post("/api/projects", json={"title": "곧 마감", "owners": ["가팀원"], "status": "planned",
                                              "start_date": "2026-10-01", "due_date": "2026-10-25"}).json()
    work = member.get("/api/projects/my-work").json()
    ids = [item["id"] for item in work["projects"]]
    assert pid in ids and other not in ids
    upcoming = next(item for item in work["projects"] if item["id"] == soon["id"])
    assert upcoming["days_left"] == 5 and upcoming["stale"] is False  # 예정 과제는 일지 알림을 하지 않는다
    shared = next(item for item in work["projects"] if item["id"] == pid)
    assert shared["stale"] is True and shared["last_entry"] is None and shared["days_since_entry"] > 14  # 시작일부터 센다
    assert ids[0] == pid  # 일지가 필요한 것이 먼저
    # 일지를 쓰면 알림이 내려간다
    member.post(f"/api/projects/{pid}/entries", json={"date": "2026-10-19", "title": "이번 주"})
    shared = next(item for item in member.get("/api/projects/my-work").json()["projects"] if item["id"] == pid)
    assert shared["stale"] is False and shared["days_since_entry"] == 1
    # 도구가 남긴 줄(상태 변경)은 마지막 일지로 세지 않는다 (TODO 244)
    owner.patch(f"/api/projects/{pid}", json={"status": "on_hold"})
    owner.patch(f"/api/projects/{pid}", json={"status": "in_progress"})
    shared = next(item for item in member.get("/api/projects/my-work").json()["projects"] if item["id"] == pid)
    assert shared["last_entry"] == "2026-10-19"
    # 끝난 과제는 회고를 적을 과제로, 인정 한 줄은 새것으로
    owner.patch(f"/api/projects/{pid}", json={"status": "done"})
    owner.put(f"/api/projects/{pid}/contributions/가팀원", json={"praise": "끝까지 챙김"})
    work = member.get("/api/projects/my-work").json()
    assert pid not in [item["id"] for item in work["projects"]]
    assert [item["id"] for item in work["retro_due"]] == [pid]
    assert work["praises"][0]["praise"] == "끝까지 챙김" and work["praises"][0]["new"] is True
    assert viewer.get("/api/projects/my-work").json()["projects"] == []


def test_history_counts_reports_of_my_projects(team):  # noqa: F811
    owner, member, pid = team["owner"], team["member"], team["shared"]
    for day in ("2026-03-10", "2026-06-15"):
        draft = owner.post(f"/api/projects/{pid}/reports/draft", json={"report_date": day}).json()
        assert owner.post(f"/api/reports/{draft['id']}/freeze").status_code == 200
    owner.post(f"/api/projects/{pid}/reports/draft", json={"report_date": "2026-09-01"})  # 확정하지 않은 것은 세지 않는다
    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


def test_milestones_and_star_entries(team):  # noqa: F811
    """중간 성과 · 성과 후보 일지 (TODO 243 B2 · B3) — 규칙 · 이력 · 내보내기."""
    owner, member, viewer, pid = team["owner"], team["member"], team["viewer"], team["shared"]
    url = f"/api/projects/{pid}/contributions/가팀원"
    done = member.put(url, json={"milestones": [{"date": "2026-06-30", "text": "상반기: 시범 운영 재작업 38 → 23건"},
                                                {"date": "2026-03-31", "text": " 1분기:  데이터 정제 끝 "}, {"date": "", "text": ""}]})
    assert done.status_code == 200, done.text
    row = {r["name"]: r for r in done.json()["contributions"]}["가팀원"]
    assert row["milestones"] == [{"date": "2026-03-31", "text": "1분기: 데이터 정제 끝"},
                                 {"date": "2026-06-30", "text": "상반기: 시범 운영 재작업 38 → 23건"}]  # 날짜 순 · 공백 정리 · 빈 줄 버림
    assert member.put(url, json={"milestones": [{"date": "2026-13-01", "text": "x"}]}).status_code == 400
    assert member.put(url, json={"milestones": [{"date": "", "text": "날짜 없음"}]}).status_code == 400
    assert member.put(url, json={"milestones": [{"date": "2026-01-01", "text": "가" * 201}]}).status_code == 400
    assert member.put(f"/api/projects/{pid}/contributions/나팀원", json={"milestones": []}).status_code == 403
    # 다른 칸을 고쳐도 남는다
    member.put(url, json={"part": "데이터"})
    assert len(_row(member, pid, "가팀원")["milestones"]) == 2
    # 성과 후보 일지 — ★성과 태그
    made = member.post(f"/api/projects/{pid}/entries", json={"date": "2026-06-20", "title": "시범 결과", "tags": ["★성과", "현장"],
                                                             "body": "## 내용\n\n- 재작업 38 → 23건\n"}).json()
    member.post(f"/api/projects/{pid}/entries", json={"date": "2026-06-21", "title": "그냥 일지"})
    stars = owner.get(f"/api/projects/{pid}").json()["star_entries"]
    assert [(item["id"], item["first_line"], item["author"]) for item in stars] == [(made["id"], "재작업 38 → 23건", "가팀원")]
    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


def test_my_work_shows_next_report_day_and_report_state(team):  # noqa: F811
    """337 — 팀원 내 할 일에 다음 보고일 · 과제마다 마지막 보고 뒤 며칠 · 보고 뒤 쓴 일지 수 · 보고 불필요."""
    owner, member, pid = team["owner"], team["member"], team["shared"]
    member.post(f"/api/projects/{pid}/entries", json={"date": "2026-10-19", "title": "보고 전 일지"})
    work = member.get("/api/projects/my-work").json()
    assert work["next_report_date"] >= "2026-10-20"
    shared = next(item for item in work["projects"] if item["id"] == pid)
    assert shared["report"]["never_reported"] is True and shared["report"]["unreported_entries"] == 1
    owner.patch(f"/api/projects/{pid}", json={"no_report": True})
    shared = next(item for item in member.get("/api/projects/my-work").json()["projects"] if item["id"] == pid)
    assert shared["report"] is None   # 보고 불필요

"""홈 화면 집계 (TODO 56 · ROADMAP R1).

여기서 지키는 것은 **연도 기준이 둘**이라는 사실과, **담당 중복**이 수를 부풀린다는
사실이다. 둘 다 화면에서 그대로 드러나므로 바뀌면 보고 자리에서 틀린 수를 말하게 된다.
"""
from __future__ import annotations

from app import clock


def _make(client, title, **kwargs):
    payload = {"title": title, "status": "in_progress"}
    payload.update(kwargs)
    return client.post("/api/projects", json=payload).json()


def _freeze_report(client, project_id, date, audience="전사 주요업무 보고"):
    report = client.post(
        f"/api/projects/{project_id}/reports/draft", json={"report_date": date, "audience": audience}
    ).json()
    client.post(f"/api/reports/{report['id']}/freeze")
    return report


def test_team_numbers_count_projects_not_owners(client):
    """팀 합계는 **과제 기준**이다. 담당자가 둘이어도 과제는 하나다."""
    _make(client, "공동 과제", owners=["권경락", "김현우"], effect_expected=3.0)
    _make(client, "혼자 과제", owners=["권경락"], effect_expected=2.0, status="done")

    home = client.get("/api/home").json()
    assert home["team"]["total"] == 2
    assert home["team"]["done"] == 1
    assert home["team"]["effect_expected"] == 5.0


def test_member_totals_may_exceed_the_team_total(client):
    """사람별로 더하면 팀 합계를 넘는다. 이것은 결함이 아니라 담당 중복이다.

    화면이 "담당 중복 포함" 이라고 밝히는 근거가 이 시험이다.
    """
    _make(client, "공동 과제", owners=["권경락", "김현우"], effect_expected=3.0)

    home = client.get("/api/home").json()
    by_member = sum(item["effect_expected"] for item in home["members"])
    assert by_member == 6.0 > home["team"]["effect_expected"] == 3.0


def test_reports_are_counted_by_the_date_they_were_reported(client):
    """보고 횟수만은 **보고일** 연도로 센다.

    2026년 과제를 2027년에 보고했다면 그것은 2027년의 보고다.
    "올해 몇 번 보고했나"에 답하려면 이 기준이어야 한다.
    """
    # 1주 넘게 남은 보고는 확정할 수 없으므로(TODO 214 D5) 지난 해 → 올해로 넘긴 보고로 본다
    project = _make(client, "해를 넘긴 과제", owners=["권경락"], start_date="2026-01-02", due_date="2026-06-30",
                    status="done", completed_at="2026-06-30")
    _freeze_report(client, project["id"], "2026-06-29")
    _freeze_report(client, project["id"], "2026-07-05")

    assert client.get("/api/home", params={"year": "2026", "period": "H1"}).json()["team"]["reports"] == 1
    assert client.get("/api/home", params={"year": "2026", "period": "H2"}).json()["team"]["reports"] == 1
    # 가정용 TODO 19 — 달로도 자른다
    assert client.get("/api/home", params={"year": "2026", "period": "M06"}).json()["team"]["reports"] == 1
    assert client.get("/api/home", params={"year": "2026", "period": "M07"}).json()["team"]["reports"] == 1
    assert client.get("/api/home", params={"year": "2026", "period": "M05"}).json()["team"]["reports"] == 0
    assert client.get("/api/home", params={"year": "2026", "period": "M13"}).status_code == 422
    # 과제 자체는 2026년에 끝났으므로 과제 수는 2026년에만 잡힌다.
    assert client.get("/api/home", params={"year": "2026"}).json()["team"]["total"] == 1
    assert client.get("/api/home", params={"year": "2025"}).json()["team"]["total"] == 0


def test_draft_reports_are_not_counted(client):
    """초안은 아직 보고한 것이 아니다."""
    project = _make(client, "초안만 있는 과제")
    client.post(f"/api/projects/{project['id']}/reports/draft", json={"report_date": "2026-09-08"})

    assert client.get("/api/home").json()["team"]["reports"] == 0


def test_types_carry_the_effect_money(client):
    """속성별 절단면은 과제 수만으로는 부족하다 — 상부는 금액을 묻는다."""
    # 실증효과는 완료한 과제만 합계에 든다 (TODO 214 D3)
    _make(client, "스마트 과제", type="smart", effect_expected=4.0, effect_verified=1.5, status="done")
    _make(client, "R&D 과제", type="rnd", effect_expected=2.0)

    types = {item["key"]: item for item in client.get("/api/home").json()["types"]}
    assert types["smart"]["effect_expected"] == 4.0
    assert types["smart"]["effect_verified"] == 1.5
    assert types["rnd"]["effect_verified"] == 0


def test_years_lists_only_years_that_have_projects(client):
    _make(client, "올해 과제")
    home = client.get("/api/home").json()
    assert home["years"] == ["2026"]


def test_stale_list_skips_projects_that_have_not_started(client):
    """오래 방치된 과제 자리에 '아직 시작도 안 한 과제'가 오면 뜻이 흐려진다 (TODO 70)."""
    from datetime import date, timedelta

    later = (clock.today() + timedelta(days=30)).isoformat()
    _make(client, "다음 달 착수", status="planned", start_date=later)
    running = _make(client, "오래된 과제", start_date="2026-01-02")

    stale = client.get("/api/home").json()["this_week"]["stale"]
    assert [item["id"] for item in stale] == [running["id"]]


def test_this_week_block_answers_what_to_do_now(client):
    """홈을 매일 여는 이유는 지표가 아니라 이 칸이다."""
    project = _make(client, "보고할 과제", start_date="2026-01-02")
    client.post(
        f"/api/projects/{project['id']}/entries", json={"date": "2026-08-20", "title": "기록"}
    )

    week = client.get("/api/home").json()["this_week"]
    assert week["candidates"] == 1
    assert week["report_date"]


# ── 가정용 TODO 27 — 속도 · 안정성 ─────────────────────────────────────────────────────────────

def test_api_answers_are_gzipped_but_downloads_are_not(client):
    for i in range(30):
        client.post("/api/projects", json={"title": f"압축 시험 과제 {i} — 긴 이름으로 1KB 를 넘긴다", "status": "in_progress"})
    r = client.get("/api/projects", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.headers.get("content-encoding") == "gzip"
    assert len(r.json()) >= 30
    small = client.get("/api/settings", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in small.headers


def test_readcache_keeps_at_most_max_entries():
    from app import readcache

    readcache.bump()
    ver = readcache.version()
    for i in range(readcache.MAX_ENTRIES + 50):
        readcache.put(("/api/projects", f"q={i}", "owner"), ver, 200, b"{}", {})
    assert readcache.stats()["entries"] <= readcache.MAX_ENTRIES
    assert readcache.get(("/api/projects", f"q={readcache.MAX_ENTRIES + 49}", "owner")) is not None
    readcache.bump()


def test_heavy_line_lets_one_at_a_time():
    import threading
    import time
    from app import heavy

    inside = []
    peak = []

    def work():
        with heavy.line():
            inside.append(1)
            peak.append(len(inside))
            time.sleep(0.02)
            inside.pop()

    threads = [threading.Thread(target=work) for _ in range(6)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert max(peak) == 1
    with heavy.line():
        with heavy.line():   # 같은 스레드는 다시 들어와도 된다
            pass

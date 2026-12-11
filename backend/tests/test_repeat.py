"""가정용 TODO 20 — 되풀이 과제: 끝내면 다음 번 과제가 예정으로 한 번 생긴다."""
from __future__ import annotations

from app.services.projects import add_months


def _project(client, **extra):
    data = {"title": "보일러 점검", "start_date": "2026-01-10", "due_date": "2026-01-31", "effect_expected": 15,
            "owners": ["엄마"], "tags": ["집"], "repeat": "1y", **extra}
    response = client.post("/api/projects", json=data)
    assert response.status_code in (200, 201), response.text
    return response.json()


def test_add_months_clamps_to_month_end():
    assert add_months("2026-01-31", 1) == "2026-02-28"
    assert add_months("2028-01-31", 1) == "2028-02-29"
    assert add_months("2026-11-15", 3) == "2027-02-15"
    assert add_months("2026-03-01", 24) == "2028-03-01"


def test_finishing_a_repeat_project_makes_the_next_one_once(client):
    first = _project(client)
    assert first["repeat"] == "1y"
    response = client.patch(f"/api/projects/{first['id']}", json={"status": "done", "completed_at": "2026-01-20"})
    assert response.status_code == 200, response.text
    assert any("다음 번 과제" in warning for warning in response.json()["warnings"])

    old = client.get(f"/api/projects/{first['id']}").json()
    next_id = old["repeat_next"]
    assert next_id and next_id.startswith("2027-")
    new = client.get(f"/api/projects/{next_id}").json()
    assert new["status"] == "planned" and new["title"] == "보일러 점검"
    assert new["start_date"] == "2027-01-10" and new["due_date"] == "2027-01-31"
    assert new["effect_expected"] == 15 and new["repeat"] == "1y" and new["repeat_from"] == first["id"]
    assert new["completed_at"] is None
    assert new["predecessors"] == [first["id"]]   # 가정용 TODO 22 — 단계 흐름으로 이어짐

    # 다시 진행중 → 완료로 바꿔도 또 만들지 않는다
    client.patch(f"/api/projects/{first['id']}", json={"status": "in_progress"})
    client.patch(f"/api/projects/{first['id']}", json={"status": "done", "completed_at": "2026-01-21"})
    listed = client.get("/api/projects").json()
    rows = listed["items"] if isinstance(listed, dict) else listed
    titles = [item for item in rows if item["title"] == "보일러 점검"]
    assert len(titles) == 2


def test_no_due_date_uses_completed_day(client):
    first = _project(client, start_date=None, due_date=None, repeat="3m")
    client.patch(f"/api/projects/{first['id']}", json={"status": "done", "completed_at": "2026-02-10"})
    new = client.get(f"/api/projects/{client.get(f'/api/projects/{first['id']}').json()['repeat_next']}").json()
    assert new["due_date"] == "2026-05-10" and new["start_date"] is None


def test_non_repeat_project_makes_nothing_and_bad_value_is_refused(client):
    plain = _project(client, title="한 번만", repeat=None)
    client.patch(f"/api/projects/{plain['id']}", json={"status": "done", "completed_at": "2026-01-20"})
    assert client.get(f"/api/projects/{plain['id']}").json()["repeat_next"] is None
    assert client.post("/api/projects", json={"title": "x", "repeat": "매주"}).status_code == 400
    # 되풀이를 끄기
    other = _project(client, title="끌 것")
    assert client.patch(f"/api/projects/{other['id']}", json={"repeat": ""}).status_code == 200
    assert client.get(f"/api/projects/{other['id']}").json()["repeat"] is None


def test_upcoming_lists_due_and_start_within_30_days(client):
    from app import clock
    today = clock.today()
    from datetime import timedelta
    day = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    soon = client.post("/api/projects", json={"title": "보험 갱신", "start_date": day(-10), "due_date": day(5), "status": "in_progress"}).json()
    later = client.post("/api/projects", json={"title": "정수기 필터", "start_date": day(20), "due_date": day(60), "status": "planned"}).json()
    far = client.post("/api/projects", json={"title": "먼 일", "start_date": day(40), "due_date": day(90), "status": "planned"}).json()
    upcoming = client.get("/api/home").json()["this_week"]["upcoming"]
    ids = [item["id"] for item in upcoming["items"]]
    assert soon["id"] in ids and later["id"] in ids and far["id"] not in ids
    first = upcoming["items"][0]
    assert first["id"] == soon["id"] and first["kind"] == "due" and first["days"] == 5
    assert next(item for item in upcoming["items"] if item["id"] == later["id"])["kind"] == "start"
    assert upcoming["week"] == 1


def test_year_review_markdown(client):
    pid = client.post("/api/projects", json={"title": "욕실 수리", "start_date": "2026-01-05", "due_date": "2026-03-31",
                                             "effect_expected": 100, "owners": ["아빠"], "repeat": "1y"}).json()["id"]
    client.post(f"/api/projects/{pid}/entries", json={"date": "2026-02-01", "title": "타일", "spent": 40})
    assert client.patch(f"/api/projects/{pid}", json={"status": "done", "completed_at": "2026-03-01"}).status_code == 200
    response = client.get("/api/year-review/2026")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    text = response.text
    for piece in ("# 2026년 우리 가족 돌아보기", "## 한눈에", "**끝낸 과제** 1건", "## 끝낸 과제", "욕실 수리 ↻",
                  "## 달별 쓴 돈", "| 2월 | 40 |", "## 2027년에 다시 할 일 (반복)", "마감 2027-03-31"):
        assert piece in text, piece
    assert client.get("/api/year-review/20x6").status_code == 422


def test_tidy_title_drops_year_words():
    from app.services.projects import tidy_title
    assert tidy_title("26년 경조사 가계부") == "경조사 가계부"
    assert tidy_title("2026년 노후준비") == "노후준비"
    assert tidy_title("2026년도 차량관리") == "차량관리"
    assert tidy_title("차량관리 (2025)") == "차량관리"
    assert tidy_title("12월 연말 가족여행") == "12월 연말 가족여행"
    assert tidy_title("2026년") == "2026년"


def test_repeat_tidy_links_same_names_by_year(client):
    """가정용 TODO 22 C — 연도 말을 빼고, 해마다 · 마감 12-31 · 같은 이름끼리 해 순서로 잇는다."""
    old = _project(client, title="25년 경조사 가계부", start_date="2025-01-01", due_date=None, repeat=None)
    new = _project(client, title="26년 경조사 가계부", start_date="2026-01-01", due_date=None, repeat=None)
    other = _project(client, title="2026년 노후준비", start_date="2026-01-01", due_date="2026-06-30", repeat=None)
    ids = [new["id"], old["id"], other["id"]]

    plan = client.post("/api/projects/repeat-tidy", json={"ids": ids, "dry_run": True}).json()["plan"]
    assert {p["title"] for p in plan} == {"경조사 가계부", "노후준비"}
    assert client.get(f"/api/projects/{new['id']}").json()["title"] == "26년 경조사 가계부"   # 미리보기는 안 바꿈

    result = client.post("/api/projects/repeat-tidy", json={"ids": ids}).json()
    assert sorted(result["done"]) == sorted(ids) and result["failed"] == []
    a = client.get(f"/api/projects/{old['id']}").json()
    b = client.get(f"/api/projects/{new['id']}").json()
    c = client.get(f"/api/projects/{other['id']}").json()
    assert a["title"] == b["title"] == "경조사 가계부" and c["title"] == "노후준비"
    assert a["repeat"] == b["repeat"] == c["repeat"] == "1y"
    assert a["due_date"] == "2025-12-31" and b["due_date"] == "2026-12-31" and c["due_date"] == "2026-06-30"
    assert b["predecessors"] == [old["id"]] and b["repeat_from"] == old["id"] and a["repeat_next"] == new["id"]
    assert c["predecessors"] == [] and c["repeat_from"] is None

    # 두 번 해도 그대로
    again = client.post("/api/projects/repeat-tidy", json={"ids": ids}).json()
    assert again["failed"] == []
    assert client.get(f"/api/projects/{new['id']}").json()["predecessors"] == [old["id"]]
    assert client.post("/api/projects/repeat-tidy", json={"ids": []}).status_code == 400


def test_tidy_title_keeps_non_year_numbers():
    from app.services.projects import tidy_title
    assert tidy_title("10년 적금") == "10년 적금"
    assert tidy_title("경조사 가계부 2026년") == "경조사 가계부"


# ── 가정용 TODO 24 — 성격과 되풀이를 하나로 · 저장만으로 지난 회차와 잇기 ─────────────────────

def _family_natures(client):
    saved = client.put("/api/settings", json={"classifications": {"nature": "한 번\n철마다\n해마다\n기타"}})
    assert saved.status_code == 200, saved.text


def test_nature_is_the_rhythm(client):
    """가정용 TODO 26 — 성격 = 반복 주기. 성격을 고르면 반복 간격이 정해지고, 옛 요청(repeat)은 성격을 정한다."""
    _family_natures(client)
    p = _project(client, title="차량 점검", repeat=None, nature="매년 반복")
    got = client.get(f"/api/projects/{p['id']}").json()
    assert got["nature"] == "매년 반복" and got["repeat"] == "1y"
    client.patch(f"/api/projects/{p['id']}", json={"nature": "반기별 반복"})
    assert client.get(f"/api/projects/{p['id']}").json()["repeat"] == "6m"
    client.patch(f"/api/projects/{p['id']}", json={"nature": "분기별 반복"})
    assert client.get(f"/api/projects/{p['id']}").json()["repeat"] == "3m"
    client.patch(f"/api/projects/{p['id']}", json={"nature": "반복 없음"})
    got = client.get(f"/api/projects/{p['id']}").json()
    assert got["nature"] == "반복 없음" and got["repeat"] is None
    # 사용자 값(기타)은 반복하지 않는 이름표
    client.patch(f"/api/projects/{p['id']}", json={"nature": "기타"})
    got = client.get(f"/api/projects/{p['id']}").json()
    assert got["nature"] == "기타" and got["repeat"] is None
    # 옛 요청 — repeat 만 보내면 성격이 따라온다 · 매달 · 2년마다는 분기별 · 매년으로
    client.patch(f"/api/projects/{p['id']}", json={"repeat": "2y"})
    got = client.get(f"/api/projects/{p['id']}").json()
    assert got["nature"] == "매년 반복" and got["repeat"] == "1y"
    q = _project(client, title="정수기 필터", repeat="1m")
    got = client.get(f"/api/projects/{q['id']}").json()
    assert got["nature"] == "분기별 반복" and got["repeat"] == "3m"
    # 옛 낱말로 보내도 새 넷으로
    r = _project(client, title="옛 낱말", repeat=None, nature="해마다")
    assert client.get(f"/api/projects/{r['id']}").json()["nature"] == "매년 반복"
    # 반복하는 과제에서 반복을 끄면 반복 없음
    client.patch(f"/api/projects/{r['id']}", json={"repeat": ""})
    assert client.get(f"/api/projects/{r['id']}").json()["nature"] == "반복 없음"


def test_fixed_rhythms_cannot_be_changed_in_settings(client):
    """고정 넷은 설정에서 지우거나 이름을 바꿀 수 없고, 사용자 값만 더한다."""
    saved = client.put("/api/settings", json={"classifications": {"nature": "기타\n가끔"}})
    assert saved.status_code == 200, saved.text
    natures = next(c for c in client.get("/api/meta").json()["classifications"] if c["key"] == "nature")["items"]
    assert natures == ["매년 반복", "반기별 반복", "분기별 반복", "반복 없음", "기타", "가끔"]
    # 옛 낱말을 적어 보내도 목록에는 서지 않는다
    client.put("/api/settings", json={"classifications": {"nature": "해마다\n한 번\n가끔"}})
    natures = next(c for c in client.get("/api/meta").json()["classifications"] if c["key"] == "nature")["items"]
    assert natures == ["매년 반복", "반기별 반복", "분기별 반복", "반복 없음", "가끔"]
    bad = client.post("/api/settings/classifications/rename", json={"field": "nature", "old": "매년 반복", "new": "해마다"})
    assert bad.status_code == 400
    bad = client.post("/api/settings/classifications/rename", json={"field": "nature", "old": "가끔", "new": "매년 반복"})
    assert bad.status_code == 400
    ok = client.post("/api/settings/classifications/rename", json={"field": "nature", "old": "가끔", "new": "때때로"})
    assert ok.status_code == 200, ok.text


def test_old_files_are_read_and_saved_in_new_words(client):
    """옛 파일(성격 해마다 · 한 번 · 철마다, repeat 매달 · 2년마다)은 새 넷으로 읽고, 한 번 저장하면 파일도 새 꼴로."""
    from app.config import get_settings
    from app.vault import markdown as md

    made = {}
    for name, nature, repeat in (("옛1", "해마다", None), ("옛2", "철마다", "6m"), ("옛3", "한 번", None), ("옛4", None, "2y"), ("옛5", "철마다", None)):
        made[name] = _project(client, title=name, repeat=None, nature=None)["id"]
        path = next((get_settings().vault_dir / "projects").glob(f"{made[name]}*")) / "index.md"
        doc = md.load(path)
        doc.meta["nature"] = nature
        if repeat:
            doc.meta["repeat"] = repeat
        else:
            doc.meta.pop("repeat", None)
        md.save(path, doc)
    client.post("/api/reindex")
    want = {"옛1": ("매년 반복", "1y"), "옛2": ("반기별 반복", "6m"), "옛3": ("반복 없음", None), "옛4": ("매년 반복", "1y"), "옛5": ("분기별 반복", "3m")}
    for name, (nature, repeat) in want.items():
        got = client.get(f"/api/projects/{made[name]}").json()
        assert (got["nature"], got["repeat"]) == (nature, repeat), name
    # 다른 칸만 고쳐 저장해도 파일이 새 꼴로
    client.patch(f"/api/projects/{made['옛1']}", json={"group": "집"})
    path = next((get_settings().vault_dir / "projects").glob(f"{made['옛1']}*")) / "index.md"
    meta = md.load(path).meta
    assert meta["nature"] == "매년 반복" and meta["repeat"] == "1y"
    # 옛 파일의 반복 과제를 완료하면 다음 번이 생긴다(파일에 repeat 가 없던 것도)
    done = client.patch(f"/api/projects/{made['옛5']}", json={"status": "done", "completed_at": "2026-01-20"}).json()
    assert any("다음 번 과제" in w for w in done["warnings"])


def test_choosing_repeat_links_previous_round_and_fills_year_end(client):
    old = _project(client, title="경조사 가계부", start_date="2025-01-01", due_date=None, repeat=None)
    new = _project(client, title="26년 경조사 가계부", start_date="2026-01-01", due_date=None, repeat=None)
    response = client.patch(f"/api/projects/{new['id']}", json={"repeat": "1y"})
    warnings = response.json()["warnings"]
    got = client.get(f"/api/projects/{new['id']}").json()
    assert got["due_date"] == "2026-12-31" and got["predecessors"] == [old["id"]] and got["repeat_from"] == old["id"]
    assert client.get(f"/api/projects/{old['id']}").json()["repeat_next"] == new["id"]
    assert any("지난 회차" in w for w in warnings)
    assert any("「경조사 가계부」" in w for w in warnings)   # 이름 연도 빼기는 권하기만
    assert got["title"] == "26년 경조사 가계부"
    # 다시 저장해도 두 번 잇지 않는다
    client.patch(f"/api/projects/{new['id']}", json={"title": "경조사 가계부"})
    again = client.get(f"/api/projects/{new['id']}").json()
    assert again["predecessors"] == [old["id"]]


def test_tidy_and_form_give_same_result(client):
    """한꺼번에 정리와 과제 정보에서 성격 고르기가 같은 저장 길 — 성격 매년 반복."""
    _family_natures(client)
    a = _project(client, title="25년 노후준비", start_date="2025-01-01", due_date=None, repeat=None)
    b = _project(client, title="26년 노후준비", start_date="2026-01-01", due_date=None, repeat=None)
    client.post("/api/projects/repeat-tidy", json={"ids": [b["id"], a["id"]]})
    ga = client.get(f"/api/projects/{a['id']}").json()
    gb = client.get(f"/api/projects/{b['id']}").json()
    assert ga["nature"] == gb["nature"] == "매년 반복"
    assert gb["predecessors"] == [a["id"]] and ga["repeat_next"] == b["id"] and gb["due_date"] == "2026-12-31"


def test_tidy_finds_unpicked_previous_round(client):
    a = _project(client, title="차량관리", start_date="2025-01-01", due_date=None, repeat=None)
    b = _project(client, title="26년 차량관리", start_date="2026-01-01", due_date=None, repeat=None)
    plan = client.post("/api/projects/repeat-tidy", json={"ids": [b["id"]], "dry_run": True}).json()["plan"]
    assert plan[0]["previous"] == a["id"]
    client.post("/api/projects/repeat-tidy", json={"ids": [b["id"]]})
    assert client.get(f"/api/projects/{b['id']}").json()["predecessors"] == [a["id"]]


def test_old_enterprise_list_keeps_its_values_after_the_fixed_four(client):
    """기업용에서 갈아탄 옛 성격 목록 — 고정 넷이 앞에 서고 옛 값은 사용자 값으로 남는다."""
    natures = next(c for c in client.get("/api/meta").json()["classifications"] if c["key"] == "nature")["items"]
    assert natures[:4] == ["매년 반복", "반기별 반복", "분기별 반복", "반복 없음"] and "현장적용" in natures
    p = _project(client, title="옛 목록 과제", repeat="1y")
    got = client.get(f"/api/projects/{p['id']}").json()
    assert got["repeat"] == "1y" and got["nature"] == "매년 반복"


def test_links_survive_renumber_and_deleted_next_is_made_again(client):
    """가정용 TODO 26 점검 — 번호를 바꿔도 지난 번 · 다음 번이 따라가고, 다음 번을 지우면 다시 완료할 때 새로 생긴다."""
    first = _project(client, title="보일러 점검 둘", repeat=None, nature="매년 반복")
    client.patch(f"/api/projects/{first['id']}", json={"status": "done", "completed_at": "2026-01-20"})
    next_id = client.get(f"/api/projects/{first['id']}").json()["repeat_next"]
    assert next_id
    # 다음 번을 삭제 보관함으로 → 지난 번의 다음 번 링크는 비어 보이고, 다시 완료하면 새로 생긴다
    assert client.post(f"/api/projects/{next_id}/archive").status_code in (200, 204)
    assert client.get(f"/api/projects/{first['id']}").json()["repeat_next"] is None
    client.patch(f"/api/projects/{first['id']}", json={"status": "in_progress"})
    response = client.patch(f"/api/projects/{first['id']}", json={"status": "done", "completed_at": "2026-01-21"})
    assert any("다음 번 과제" in w for w in response.json()["warnings"])
    again = client.get(f"/api/projects/{first['id']}").json()["repeat_next"]
    assert again and again != next_id


def test_renumber_follows_repeat_links(client):
    from app.services import projects as svc
    from app.db import connect

    first = _project(client, title="정수기 점검", repeat=None, nature="반기별 반복")
    client.patch(f"/api/projects/{first['id']}", json={"status": "done", "completed_at": "2026-01-20"})
    next_id = client.get(f"/api/projects/{first['id']}").json()["repeat_next"]
    conn = connect()
    try:
        svc.rewrite_project_refs(conn, {first["id"]: "2026-999"})
    finally:
        conn.close()
    from app.config import get_settings
    from app.vault import markdown as md
    path = next((get_settings().vault_dir / "projects").glob(f"{next_id}*")) / "index.md"
    assert md.load(path).meta["repeat_from"] == "2026-999"

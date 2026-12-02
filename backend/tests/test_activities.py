"""팀원 역량 이력 (TODO 72).

사용자가 정한 세 가지를 지키는지 본다.
  1. 기록 단위는 **사람** — 한 행사에 세 명이 가면 기록도 세 건
  2. 시간·비용은 **옵션** — 비워 두는 것이 정상이고, 채운 것만 합계에 들어간다
  3. **지나간 이력만** — 면담에서 쓸 자료이므로 공백까지 드러나야 한다
"""
from __future__ import annotations

from datetime import date, timedelta
from app import clock


def add(client, person="권경락", **kwargs):
    payload = {
        "person": person,
        "date": "2026-05-12",
        "kind": "education",
        "title": "열처리 공정 심화 과정",
    }
    payload.update(kwargs)
    response = client.post("/api/activities", json=payload)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_one_event_three_people_makes_three_records(client, vault_dir):
    """한 행사에 세 명이 갔으면 기록도 세 건이다. 팀장이 보는 축은 사람이다."""
    for name in ("권경락", "김현우", "이수민"):
        add(client, person=name, title="스마트제조 박람회", kind="expo", date="2026-04-02")

    rows = client.get("/api/activities").json()
    assert len(rows) == 3
    assert {row["person"] for row in rows} == {"권경락", "김현우", "이수민"}
    # 사람마다 자기 폴더에 쌓인다 — 과제 폴더 밑이 아니다.
    assert (vault_dir / "people" / "권경락" / "activities").is_dir()
    assert not (vault_dir / "projects" / "권경락").exists()


def test_hours_and_cost_are_optional(client):
    """비워 두는 것이 정상이다. 채운 것만 합계에 들어간다."""
    add(client, title="비워 둔 기록")
    add(client, title="채운 기록", hours=16, cost=350000)

    person = next(p for p in client.get("/api/activities/summary").json()["people"]
                  if p["name"] == "권경락")
    assert person["count"] == 2
    assert person["hours"] == 16
    assert person["cost"] == 350000
    # 합계가 몇 건에서 나온 값인지 함께 준다 — 그러지 않으면 채운 사람만 커 보인다.
    assert person["with_hours"] == 1 and person["with_cost"] == 1


def test_a_bad_number_is_a_message_not_a_crash(client):
    response = client.post(
        "/api/activities",
        json={"person": "권경락", "title": "숫자가 아닌 시간", "hours": "열여섯"},
    )
    assert response.status_code == 400
    assert "숫자" in response.json()["detail"]


def test_people_on_the_roster_show_up_even_with_no_record(client):
    """면담 대상이 목록에서 빠지면 안 된다. 기록이 0건인 것 자체가 면담 거리다."""
    client.put("/api/people", json={"people": [{"name": "박지훈"}, {"name": "권경락"}]})
    add(client)

    people = {p["name"]: p for p in client.get("/api/activities/summary").json()["people"]}
    assert people["박지훈"]["count"] == 0
    assert people["박지훈"]["quiet"] is True
    assert people["권경락"]["quiet"] is False


def test_a_long_quiet_spell_is_flagged(client):
    """반년 넘게 아무것도 없으면 면담에서 가장 먼저 꺼낼 줄이다."""
    long_ago = (clock.today() - timedelta(days=400)).isoformat()
    add(client, person="김현우", date=long_ago, title="작년 세미나", kind="seminar")

    person = next(p for p in client.get("/api/activities/summary").json()["people"]
                  if p["name"] == "김현우")
    assert person["quiet"] is True
    assert person["days_since"] >= 365


def test_summary_keeps_a_multi_year_trend(client):
    """과거 이력을 보고 내년을 이야기하는 화면이라, 한 해만 보면 쓸모가 없다."""
    add(client, date="2024-03-02", title="2024 교육")
    add(client, date="2025-06-11", title="2025 학회", kind="conference")
    add(client, date="2026-05-12", title="2026 교육")

    data = client.get("/api/activities/summary", params={"year": "2026"}).json()
    person = next(p for p in data["people"] if p["name"] == "권경락")
    assert person["count"] == 1  # 올해만 센다
    assert person["trend"] == {"2024": 1, "2025": 1, "2026": 1}  # 추이는 전체를 본다
    assert data["years"] == ["2026", "2025", "2024"]


def test_editing_moves_the_file_when_the_person_changes(client, vault_dir):
    """사람을 잘못 골랐을 때 고칠 수 있어야 한다. 파일도 따라 옮겨진다."""
    activity_id = add(client, person="권경락", title="잘못 넣은 기록")
    client.patch(f"/api/activities/{activity_id}", json={"person": "김현우"})

    rows = client.get("/api/activities").json()
    assert rows[0]["person"] == "김현우"
    assert list((vault_dir / "people" / "김현우" / "activities").glob("*.md"))
    assert not list((vault_dir / "people" / "권경락" / "activities").glob("*.md"))


def test_delete_moves_to_trash_not_oblivion(client, vault_dir):
    activity_id = add(client, title="지울 기록")
    assert client.delete(f"/api/activities/{activity_id}").status_code == 204

    assert client.get("/api/activities").json() == []
    trash = client.get("/api/trash").json()
    assert any(item["kind"] == "activity" for item in trash)


def test_records_survive_a_full_reindex(client, vault_dir):
    """색인은 파생물이다. 지워도 md 파일에서 그대로 되살아나야 한다."""
    add(client, title="살아남을 기록", hours=8)
    assert client.post("/api/reindex").status_code in (200, 201)

    rows = client.get("/api/activities").json()
    assert len(rows) == 1 and rows[0]["title"] == "살아남을 기록" and rows[0]["hours"] == 8


def test_filters_narrow_the_list(client):
    add(client, person="권경락", title="교육 하나", kind="education", date="2026-01-05")
    add(client, person="김현우", title="학회 하나", kind="conference", date="2025-11-20")

    assert len(client.get("/api/activities", params={"person": "권경락"}).json()) == 1
    assert len(client.get("/api/activities", params={"kind": "conference"}).json()) == 1
    assert len(client.get("/api/activities", params={"year": "2026"}).json()) == 1
    assert len(client.get("/api/activities", params={"q": "학회"}).json()) == 1


# ── 여러 명 · 기간 (TODO 74) ────────────────────────────

def test_comma_separated_names_become_one_record_each(client, vault_dir):
    """실사용에서 난 사고 — `"A,B"` 한 덩이가 사람 하나로 굳어 집계에 유령이 생겼다.

    나누는 일은 **서버에서** 한다. 화면만 고치면 API 를 직접 부르는 길로 같은 일이 다시 난다.
    """
    response = client.post(
        "/api/activities",
        json={"person": "권경락, 김현우; 이수민", "title": "스마트제조 박람회", "kind": "expo"},
    )
    assert response.status_code == 201
    assert response.json()["count"] == 3

    rows = client.get("/api/activities").json()
    assert {row["person"] for row in rows} == {"권경락", "김현우", "이수민"}
    # 사람마다 자기 폴더가 생긴다 — "권경락,김현우" 라는 폴더는 없다.
    folders = {path.name for path in (vault_dir / "people").iterdir()}
    assert folders == {"권경락", "김현우", "이수민"}


def test_the_roster_never_gets_a_glued_name(client):
    """명부에 `"A,B"` 가 들어가면 지우기 전까지 사람별 표에 남는다. 애초에 못 들어가게 한다.

    TODO 214 D6 — 이제 명부에 자동으로 넣지 않는다. 대신 사람별 표와 안내(warnings)에 두 이름이 따로 선다.
    """
    response = client.post("/api/activities", json={"person": "권경락,김현우", "title": "공동 교육"})
    assert response.json()["warnings"] == ["명부에 없는 이름입니다: 권경락", "명부에 없는 이름입니다: 김현우"]

    assert client.get("/api/meta").json()["people"] == []
    names = [p["name"] for p in client.get("/api/activities/summary").json()["people"]]
    assert "권경락" in names and "김현우" in names
    assert not any("," in name for name in names)


def test_duplicate_and_blank_names_are_dropped(client):
    response = client.post(
        "/api/activities", json={"person": " 권경락 , ,권경락;", "title": "중복 이름"}
    )
    assert response.json()["count"] == 1
    assert len(client.get("/api/activities").json()) == 1


def test_editing_refuses_several_names(client):
    """고칠 때 나눠 주면 '고쳤는데 기록이 늘어났다' 가 된다. 막고 이유를 말한다."""
    activity_id = client.post(
        "/api/activities", json={"person": "권경락", "title": "혼자 간 교육"}
    ).json()["id"]

    response = client.patch(f"/api/activities/{activity_id}", json={"person": "권경락, 김현우"})
    assert response.status_code == 400
    assert "한 사람" in response.json()["detail"]


def test_a_multi_day_course_keeps_both_dates(client):
    """2~3일에 걸친 교육. 파일 이름과 연도 집계는 **시작일**을 따른다."""
    client.post("/api/activities", json={
        "person": "권경락", "title": "3일짜리 교육",
        "date": "2026-05-12", "end_date": "2026-05-14",
    })
    row = client.get("/api/activities").json()[0]
    assert row["date"] == "2026-05-12" and row["end_date"] == "2026-05-14"
    assert client.get("/api/activities", params={"year": "2026"}).json()


def test_one_day_course_leaves_the_end_date_empty(client):
    """같은 날짜를 두 번 적어도 기간으로 보지 않는다 — 화면이 '~' 를 괜히 붙인다."""
    client.post("/api/activities", json={
        "person": "권경락", "title": "하루 교육", "date": "2026-05-12", "end_date": "2026-05-12",
    })
    assert client.get("/api/activities").json()[0]["end_date"] is None


def test_an_end_date_before_the_start_is_refused(client):
    response = client.post("/api/activities", json={
        "person": "권경락", "title": "거꾸로", "date": "2026-05-12", "end_date": "2026-05-01",
    })
    assert response.status_code == 400
    assert "종료일" in response.json()["detail"]


def test_the_period_survives_a_reindex(client):
    client.post("/api/activities", json={
        "person": "권경락", "title": "기간 교육", "date": "2026-05-12", "end_date": "2026-05-14",
    })
    client.post("/api/reindex")
    assert client.get("/api/activities").json()[0]["end_date"] == "2026-05-14"


def test_a_new_name_is_not_added_to_the_roster_by_itself(client):
    """명부에 없는 이름으로 기록해도 명부에 **넣지 않는다** (TODO 214 D6 — 예전에는 넣었고, 오타가 명부에 굳었다).
    화면이 "명부에 없는 이름 — 추가할까요?" 를 묻고 POST /api/people 로 넣는다."""
    add(client, person="새로운사람")
    assert "새로운사람" not in client.get("/api/meta").json()["people"]


# ── 386 첨부 ─────────────────────────────────────────────────────────────────
import io  # noqa: E402


def _up(client, activity_id, name="수료증.pdf", data=b"%PDF-1.4 test"):
    return client.post(f"/api/activities/{activity_id}/attachments", files={"file": (name, io.BytesIO(data), "application/octet-stream")})


def test_386_attach_list_open_delete(client, vault_dir):
    activity_id = add(client, title="첨부 교육")
    made = _up(client, activity_id)
    assert made.status_code == 201, made.text
    info = made.json()
    assert info["orig_name"] == "수료증.pdf" and info["rel_path"].startswith("001-")
    row = next(r for r in client.get("/api/activities").json() if r["id"] == activity_id)
    assert [f["orig_name"] for f in row["files"]] == ["수료증.pdf"]
    got = client.get(info["url"])
    assert got.status_code == 200 and got.content == b"%PDF-1.4 test"
    # 색인은 첨부 폴더 안의 .md 를 기록으로 착각하지 않는다
    assert _up(client, activity_id, "메모.md", b"---\ntitle: x\n---\n").status_code == 201
    client.post("/api/reindex")
    assert len(client.get("/api/activities").json()) == 1
    # 밖으로 나가는 이름은 거절
    assert client.get(f"/api/activities/{activity_id}/files/..%2F..%2Fsecret.md").status_code in (400, 404)
    assert client.delete(f"/api/activities/{activity_id}/attachments", params={"path": info["rel_path"]}).status_code == 204
    assert client.get(info["url"]).status_code == 404
    assert client.delete(f"/api/activities/{activity_id}/attachments", params={"path": info["rel_path"]}).status_code == 404


def test_386_files_follow_rename_and_person_and_trash(client, vault_dir):
    activity_id = add(client, title="옮길 교육")
    assert _up(client, activity_id, "자료.xlsx", b"x").status_code == 201
    assert client.patch(f"/api/activities/{activity_id}", json={"title": "이름 바꾼 교육", "person": "김현우"}).status_code == 200
    rows = client.get("/api/activities").json()
    row = next(r for r in rows if r["title"] == "이름 바꾼 교육")
    assert [f["orig_name"] for f in row["files"]] == ["자료.xlsx"]
    assert client.get(row["files"][0]["url"]).content == b"x"
    folders = list(vault_dir.rglob("activities/assets/*"))
    assert len(folders) == 1 and "김현우" in folders[0].as_posix() and "교육" in folders[0].name
    # 지우면 함께 보관함으로 → 되돌리면 함께 돌아온다
    assert client.delete(f"/api/activities/{row['id']}").status_code == 204
    assert not list(vault_dir.rglob("activities/assets/*"))
    trash = client.get("/api/trash").json()
    owner = next(item for item in trash if item["kind"] == "activity")
    assert client.post(f"/api/trash/{owner['trash_name']}/restore").status_code == 200
    back = next(r for r in client.get("/api/activities").json() if r["title"] == "이름 바꾼 교육")
    assert [f["orig_name"] for f in back["files"]] == ["자료.xlsx"]


def test_386_too_large_and_missing_record(client, vault_dir):
    client.put("/api/settings", json={"attach_max_mb": 1})
    activity_id = add(client, title="큰 파일")
    assert _up(client, activity_id, "큰.bin", b"0" * (1024 * 1024 + 10)).status_code == 413
    assert _up(client, 999999, "a.txt", b"a").status_code == 404


def test_388_planned_filter_includes_today_and_ongoing(client):
    """388 — "예정만" 은 홈 "다가오는 팀원 일정" 과 같은 범위: 오늘 시작 · 진행 중 · 앞으로. 세는 셈(planned)은 그대로."""
    today = clock.today()
    add(client, title="어제 끝난 교육", date=(today - timedelta(days=1)).isoformat())
    add(client, title="오늘 교육", date=today.isoformat())
    add(client, title="진행 중 교육", date=(today - timedelta(days=1)).isoformat(), end_date=(today + timedelta(days=1)).isoformat())
    add(client, title="다음 주 교육", date=(today + timedelta(days=7)).isoformat())
    rows = client.get("/api/activities", params={"when": "planned"}).json()
    assert sorted(r["title"] for r in rows) == ["다음 주 교육", "오늘 교육", "진행 중 교육"]
    by = {r["title"]: r for r in client.get("/api/activities").json()}
    assert by["오늘 교육"]["upcoming"] and not by["오늘 교육"]["planned"]      # 오늘 것은 실적으로 센다
    assert by["진행 중 교육"]["upcoming"] and not by["어제 끝난 교육"]["upcoming"]
    assert by["다음 주 교육"]["planned"]
    # 홈의 다가오는 일정과 같은 줄들
    def find(node):
        if isinstance(node, dict):
            if "team_upcoming" in node:
                return node["team_upcoming"]
            for value in node.values():
                got = find(value)
                if got is not None:
                    return got
        return None
    upcoming = find(client.get("/api/home").json())
    assert upcoming is not None
    assert {item["title"] for item in upcoming["items"]} == {"오늘 교육", "진행 중 교육", "다음 주 교육"}


def test_391_event_fields_apply_to_whole_event_and_home_groups(client):
    """391 — 같은 행사(여러 명)의 한 기록을 고치면 행사 칸은 모두에게, 얻은 것 · 비용 · 본문은 그 사람만. 홈은 행사 하나로."""
    today = clock.today()
    day = (today + timedelta(days=3)).isoformat()
    made = client.post("/api/activities", json={"person": "권경락, 김현우, 이수민", "date": day, "kind": "education", "title": "함께 가는 교육"}).json()
    first, *others = made["ids"]
    changed = client.patch(f"/api/activities/{first}", json={"place": "본사 3층", "hours": 8, "takeaway": "나만의 소감", "cost": 1000,
                                                             "title": "함께 가는 교육(심화)", "apply_to_event": True})
    assert changed.status_code == 200 and changed.json()["together"] == 2
    rows = {r["person"]: r for r in client.get("/api/activities").json()}
    assert {r["title"] for r in rows.values()} == {"함께 가는 교육(심화)"} and {r["place"] for r in rows.values()} == {"본사 3층"}
    assert rows["권경락"]["takeaway"] == "나만의 소감" and rows["김현우"]["takeaway"] in (None, "")
    assert rows["권경락"]["cost"] == 1000 and rows["김현우"]["cost"] is None
    # 함께 적용을 끄면 그 사람만
    client.patch(f"/api/activities/{first}", json={"place": "온라인", "apply_to_event": False})
    rows = {r["person"]: r for r in client.get("/api/activities").json()}
    assert rows["권경락"]["place"] == "온라인" and rows["김현우"]["place"] == "본사 3층"
    client.patch(f"/api/activities/{first}", json={"place": "본사 3층", "apply_to_event": False})
    # 홈 — 다가오는 일정은 행사 하나, 이름을 나란히
    def find(node):
        if isinstance(node, dict):
            if "team_upcoming" in node:
                return node["team_upcoming"]
            for value in node.values():
                got = find(value)
                if got is not None:
                    return got
        return None
    items = [i for i in find(client.get("/api/home").json())["items"] if i["title"] == "함께 가는 교육(심화)"]
    assert len(items) == 1 and sorted(items[0]["people"]) == ["권경락", "김현우", "이수민"] and len(items[0]["ids"]) == 3

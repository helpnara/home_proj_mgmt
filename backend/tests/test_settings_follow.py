"""설정을 바꾸면 쓰는 곳도 따라가게 (TODO 275 — docs/검토-설정반영-2026-11-11.md 빈틈 1 ~ 4)."""
from __future__ import annotations

from tests.test_contributions import team  # noqa: F401


def test_rename_into_existing_merges_and_unlisted_old_value_shows(team):  # noqa: F811
    owner = team["owner"]
    owner.post("/api/projects", json={"title": "옛 값 과제", "type": "smart", "nature": "옛 성격"})
    usage = {u["value"]: u for u in owner.get("/api/settings/classifications/usage").json()["usage"]["nature"]}
    assert usage["옛 성격"]["listed"] is False and usage["옛 성격"]["projects"] == 1
    done = owner.post("/api/settings/classifications/rename", json={"field": "nature", "old": "옛 성격", "new": "기타"}).json()
    assert done["merged"] is True and done["projects"] == 1
    usage = {u["value"]: u for u in owner.get("/api/settings/classifications/usage").json()["usage"]["nature"]}
    assert "옛 성격" not in usage and usage["기타"]["projects"] == 1
    assert owner.post("/api/settings/classifications/rename", json={"field": "x", "old": "a", "new": "b"}).status_code == 400
    assert owner.post("/api/settings/classifications/rename", json={"field": "nature", "old": "a", "new": "a"}).status_code == 400


# ── 빈틈 2 — 명부 표에서 이름을 고칠 때 ──────────────────────────────────────────
def test_roster_keeps_account_when_renamed_and_counts_other_records(team):  # noqa: F811
    owner = team["owner"]
    people = owner.get("/api/people").json()["people"]
    rows = [{**p, "former": p["name"]} for p in people]
    for row in rows:
        if row["name"] == "가팀원":
            row["name"] = "가 팀원"
    assert owner.put("/api/people", json={"people": rows}).status_code == 200
    renamed = next(p for p in owner.get("/api/people").json()["people"] if p["name"] == "가 팀원")
    assert renamed["ips"]                                                               # PC 주소가 따라왔다(예전엔 잃음)
    # 과제 담당이 아닌 기록(면담)만 남은 옛 이름도 [통일] 목록에
    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


# ── 빈틈 4 — 스마트과제 속성 (가정용 TODO 12 — 이제 뺄 수 있고, 빼면 분류 칸은 모든 과제의 칸) ─────────────
def test_smart_type_can_be_removed_and_classes_apply_to_all(team):  # noqa: F811
    owner = team["owner"]
    assert owner.get("/api/meta").json()["classified_type"] == "smart"
    types = owner.get("/api/settings/project-types").json()["types"]
    renamed = [{"key": t["key"], "label": "스마트 과제" if t["key"] == "smart" else t["label"]} for t in types]
    assert owner.put("/api/settings/project-types", json={"types": renamed}).status_code == 200
    without = [t for t in types if t["key"] != "smart"]
    r = owner.put("/api/settings/project-types", json={"types": [{"key": t["key"], "label": t["label"]} for t in without]})
    assert r.status_code == 200
    assert owner.get("/api/meta").json()["classified_type"] == ""
    owner.post("/api/projects", json={"title": "분류 과제", "type": "rnd", "nature": "기타"})
    natures = {row["key"]: row["count"] for row in owner.get("/api/home").json()["natures"]}
    assert natures.get("기타") == 1
    # 쓰는 속성(rnd)이 남아 있으면 목록을 통째로 비울 수 없다
    assert owner.put("/api/settings/project-types", json={"types": []}).status_code == 400
    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


# ── 276 — 작은 보완 ──────────────────────────────────────────────────────────────
def test_orphan_type_key_survives_editing_other_fields(team, tmp_path):  # noqa: F811
    owner = team["owner"]
    made = owner.post("/api/projects", json={"title": "옛 속성 과제", "type": "maintenance"}).json()
    types = owner.get("/api/settings/project-types").json()["types"]
    from app.services import settings as settings_service
    settings_service.save({"project_types": [{"key": t["key"], "label": t["label"]} for t in types if t["key"] != "maintenance"]})
    owner.post("/api/reindex")
    assert owner.get(f"/api/projects/{made['id']}").json()["type"] is None
    assert owner.patch(f"/api/projects/{made['id']}", json={"title": "옛 속성 과제 고침", "type": None}).status_code == 200
    settings_service.save({"project_types": [{"key": t["key"], "label": t["label"]} for t in types]})
    owner.post("/api/reindex")
    assert owner.get(f"/api/projects/{made['id']}").json()["type"] == "maintenance"      # 되돌리니 살아났다


def test_add_and_unify_touch_only_that_person(team):  # noqa: F811
    """가정용 TODO 2 — 접수 과제리더 대신 유관부서 담당으로 같은 것을 본다(명부에 넣은 사람만 빠지고, 바꾸면 그 사람만)."""
    owner = team["owner"]
    p = owner.post("/api/projects", json={"title": "유관 과제", "partners": [{"team": "설비팀", "people": "박민수, 이영희"}]}).json()
    assert owner.post("/api/people", json={"name": "박민수"}).status_code in (200, 201)
    names = {u["name"] for u in owner.get("/api/people").json()["unregistered"]}
    assert "박민수" not in names and "이영희" in names
    owner.post("/api/people/rename", json={"old": "이영희", "new": "이영이"})
    partners = owner.get(f"/api/projects/{p['id']}").json()["partners"]
    assert partners[0]["people"] == ["박민수", "이영이"]


    # 가정용 TODO 2 — 여기부터는 뺀 기능(접수 · 역량 · 면담 · 경험 · 사람별 이력)을 보던 부분이라 덜어 냈다


# ── 가정용 TODO 12 — [기본값으로] 가 채울 가족용 목록 · 새 설치의 분류 목록 ─────────────────────
import pytest  # noqa: E402


@pytest.mark.family_types
def test_defaults_are_family_lists(team):  # noqa: F811
    owner = team["owner"]
    data = owner.get("/api/settings/defaults").json()
    assert [t["key"] for t in data["project_types"]][:2] == ["chores", "repair"]
    assert "업체에 맡김" in data["classifications"]["delivery"]
    assert "entry_template" in data


def test_old_settings_keep_old_class_lists(team):  # noqa: F811
    owner = team["owner"]
    natures = next(c for c in owner.get("/api/meta").json()["classifications"] if c["key"] == "nature")
    assert "현장적용" in natures["items"]   # 설정 파일이 있는 집(기업용에서 갈아탐)은 옛 목록 그대로

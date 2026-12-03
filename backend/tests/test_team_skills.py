"""팀 역량 · 기술 스택 (TODO 284) — 사람 · 과제는 지어낸 것이다(`test_contributions.team`)."""
from __future__ import annotations

from tests.test_contributions import team  # noqa: F401


def _exp(client, person, title, status="구조화", start="2026-03", skills=(), tools=(), end="", project=""):
    made = client.post("/api/experiences", json={"person": person, "title": title, "kind": "업무", "start": start, "end": end,
                                                 "skills": [{"axis": a, "name": n} for a, n in skills], "tools": list(tools),
                                                 **({"project": project} if project else {})})
    assert made.status_code in (200, 201), made.text
    eid = made.json()["id"]
    if status != "초안":
        from app.config import get_settings  # 상태는 파일 머리말로 바로 — 확정 절차는 다른 시험이 본다
        from app.vault import markdown as md
        path = next(get_settings().people_dir.rglob(f"{eid}*.md"))
        doc = md.load(path)
        doc.meta["status"] = status
        md.save(path, doc)
        client.post("/api/reindex")
    return eid


def test_overview_counts_structured_and_confirmed_only(team):  # noqa: F811
    owner, pid = team["owner"], team["shared"]
    _exp(owner, "가팀원", "분석 경험", "확정", skills=[("업무", "데이터 분석")], tools=["파이썬"])
    _exp(owner, "나팀원", "분석 경험 둘", "구조화", skills=[("업무", "데이터 분석")], tools=["Minitab"])
    _exp(owner, "나팀원", "초안 경험", "초안", skills=[("리더십", "코칭")], tools=["Docker"])
    owner.put(f"/api/projects/{pid}/contributions/가팀원", json={"skills": "Python, 사내툴X"})
    data = owner.get("/api/team-skills").json()
    assert data["period"] == "3y" and [p["name"] for p in data["people"]] == ["팀장", "가팀원", "나팀원"]
    row = next(r for r in data["skills"] if r["name"] == "데이터 분석")
    assert row["holders"] == 2 and row["cells"]["가팀원"]["count"] == 1 and row["cells"]["가팀원"]["last"] == "2026"
    assert not any(r["name"] == "코칭" and r["holders"] for r in data["skills"])   # 초안은 세지 않는다
    tools = {t["name"]: t for layer in data["stack"] for t in layer["tools"]}
    assert tools["Python"]["person_count"] == 1 and tools["Python"]["project_count"] == 1 and tools["Python"]["experience_count"] == 1
    assert "Docker" not in tools
    layer_of = {t["name"]: layer["layer"] for layer in data["stack"] for t in layer["tools"]}
    assert layer_of["Python"] == "언어" and layer_of["Minitab"] == "분석/AI" and layer_of["사내툴X"] == "층 없음 · 사전에 없음"
    assert "사내툴X" in data["completeness"]["unlisted_tools"]
    people = {p["name"]: p for p in data["completeness"]["people"]}
    assert people["나팀원"]["초안"] == 1 and people["나팀원"]["구조화"] == 1
    assert {"kind": "보유 기술", "group": "언어", "name": "Python", "person": "가팀원"} in data["only_one"]


def test_period_left_and_private(team):  # noqa: F811
    owner, member = team["owner"], team["member"]
    _exp(owner, "가팀원", "옛 경험", "확정", start="2020-01", end="2020-06", skills=[("업무", "데이터 분석")])
    assert not any(r["holders"] for r in owner.get("/api/team-skills", params={"period": "3y"}).json()["skills"] if r["name"] == "데이터 분석")
    assert any(r["holders"] for r in owner.get("/api/team-skills", params={"period": "all"}).json()["skills"] if r["name"] == "데이터 분석")
    people = owner.get("/api/people").json()["people"]
    people = [{**p, "left_on": "2026-06-30", "left_reason": "퇴사"} if p["name"] == "나팀원" else p for p in people] + [{"name": "TBD"}]
    owner.put("/api/people", json={"people": people})
    names = [p["name"] for p in owner.get("/api/team-skills").json()["people"]]
    assert "나팀원" not in names and "TBD" not in names
    assert "나팀원" in [p["name"] for p in owner.get("/api/team-skills", params={"left": "1"}).json()["people"]]
    assert member.get("/api/team-skills").status_code == 403
    assert owner.get("/api/team-skills", params={"period": "x"}).status_code == 422


def test_tool_layer_saved_and_old_dictionary_filled(team):  # noqa: F811
    owner = team["owner"]
    tools = owner.get("/api/experiences/tools").json()
    assert "언어" in tools["layers"] and next(d for d in tools["dictionary"] if d["name"] == "Python")["layer"] == "언어"
    # 층 칸이 없던 옛 사전 → 기본 층으로, 새 층 이름도 저장
    assert owner.put("/api/settings", json={"tool_dictionary": [{"name": "Python", "aliases": []}, {"name": "사내툴X", "aliases": [], "layer": "사내 개발"}]}).status_code == 200
    tools = owner.get("/api/experiences/tools").json()
    layer = {d["name"]: d["layer"] for d in tools["dictionary"]}
    assert layer == {"Python": "언어", "사내툴X": "사내 개발"} and "사내 개발" in tools["layers"]


def test_stage2_shape_new_by_year_class_groups_targets(team):  # noqa: F811
    """284 2단계 — 축별 모양 · 해마다 새로 생긴 것 · 과제 분류 × 역량 · 중분류 · 목표."""
    owner, pid = team["owner"], team["shared"]
    owner.patch(f"/api/projects/{pid}", json={"nature": "개선"})
    eid = _exp(owner, "가팀원", "분류 경험", "확정", start="2026-02", skills=[("기술", "예측 모델링"), ("업무", "품질 관리")], tools=["Python"])
    from app.config import get_settings
    from app.vault import markdown as md
    path = next(get_settings().people_dir.rglob(f"{eid}*.md"))
    doc = md.load(path)
    doc.meta["project"] = pid
    md.save(path, doc)
    owner.post("/api/reindex")
    _exp(owner, "나팀원", "옛 경험", "확정", start="2024-03", end="2024-09", skills=[("업무", "품질 관리")])
    data = owner.get("/api/team-skills").json()
    tech = next(s for s in data["shape"] if s["axis"] == "기술")
    assert tech["experiences"] == 1 and tech["held"] == 1 and tech["people"] == 1 and tech["total"] >= 13
    assert next(r for r in data["skills"] if r["name"] == "예측 모델링")["group"] == "AI 모델"
    years = {y["year"]: [i["name"] for i in y["items"]] for y in data["new_by_year"]}
    assert "예측 모델링" in years["2026"] and "Python" in years["2026"] and "품질 관리" in years["2024"] and "품질 관리" not in years["2026"]
    nature = data["by_class"]["nature"]
    assert nature["values"] == ["개선"] and next(r for r in nature["rows"] if r["name"] == "예측 모델링")["cells"] == {"개선": 1}
    saved = owner.put("/api/team-skills/targets", json={"targets": [{"kind": "역량", "name": "예측 모델링", "want": 3},
                                                                     {"kind": "보유 기술", "name": "파이썬", "want": 1}]})
    assert saved.status_code == 200, saved.text
    targets = {t["name"]: t for t in owner.get("/api/team-skills").json()["targets"]}
    assert targets["예측 모델링"]["have"] == 1 and targets["예측 모델링"]["gap"] == 2 and targets["파이썬"]["gap"] == 0
    bad = owner.put("/api/team-skills/targets", json={"targets": [{"kind": "역량", "name": "A", "want": 0}]})
    assert bad.status_code == 400
    assert team["member"].put("/api/team-skills/targets", json={"targets": []}).status_code == 403


def test_change_vs_last_year_kpis_and_insights(team):  # noqa: F811
    """290 — 지난해 → 올해 변동(새로 생김 · 늘어남 · 줄어듦 · 끊김) · 축 추이 · 한눈에 숫자 · 인사이트."""
    owner = team["owner"]
    for i in range(3):    # 지난해: 품질 관리 3건(가팀원) — 올해 0 → 끊김
        _exp(owner, "가팀원", f"지난해 품질 {i}", "확정", start="2025-02", end="2025-11", skills=[("업무", "품질 관리")])
    _exp(owner, "가팀원", "지난해 예측", "확정", start="2025-03", end="2025-06", skills=[("기술", "예측 모델링")], tools=["Excel"])
    for i in range(3):    # 올해: 예측 모델링 3건 → 늘어남, 비전 AI 새로 생김
        _exp(owner, "나팀원", f"올해 예측 {i}", "확정", start="2026-02", end="2026-05", skills=[("기술", "예측 모델링")], tools=["Python"])
    _exp(owner, "나팀원", "올해 비전", "구조화", start="2026-04", end="2026-06", skills=[("기술", "비전 AI 객체탐지")])
    data = owner.get("/api/team-skills", params={"period": "year"}).json()
    ch = data["change"]
    assert ch["this"] == "2026" and ch["last"] == "2025"
    assert "비전 AI 객체탐지" in ch["skills"]["new"] and "예측 모델링" not in ch["skills"]["new"]
    assert {"name": "예측 모델링", "last": 1, "this": 3} in ch["skills"]["up"]
    assert {"name": "품질 관리", "last": 3, "this": 0} in ch["skills"]["stopped"]
    assert "Python" in ch["tools"]["new"] and any(r["name"] == "Excel" for r in ch["tools"]["stopped"])
    ai = next(r for r in ch["groups"] if r["group"] == "AI 모델")
    assert ai["last"] == 1 and ai["this"] == 4 and ai["delta"] == 3
    tech = next(a for a in ch["axes_trend"] if a["axis"] == "기술")
    assert [y["year"] for y in tech["years"]][-2:] == ["2025", "2026"] and tech["years"][-1]["count"] == 4
    k = data["kpis"]
    assert k["skills_new"] >= 1 and k["experiences"] == 8 and k["skills_total"] >= 46
    texts = " / ".join(i["text"] for i in data["insights"])
    assert "올해 새로 생긴 역량" in texts and "AI 모델" in texts and "끊긴 역량" in texts and len(data["insights"]) <= 5


def test_question_cards_strengths_weak_risk_growth_actions(team):  # noqa: F811
    """291 — 강점 · 빈 곳 · 위험 · 성장(본인 지난해와만, 명부 순) · 할 일 · 한 줄 결론."""
    owner = team["owner"]
    _exp(owner, "가팀원", "지난해 예측", "확정", start="2025-03", end="2025-06", skills=[("기술", "예측 모델링")])
    for i in range(2):
        _exp(owner, "가팀원", f"올해 예측 {i}", "확정", start="2026-02", end="2026-05", skills=[("기술", "예측 모델링"), ("기술", "자연어 처리")], tools=["Python"])
    _exp(owner, "나팀원", "올해 예측 나", "확정", start="2026-03", end="2026-05", skills=[("기술", "예측 모델링")], tools=["Python"])
    owner.put("/api/team-skills/targets", json={"targets": [{"kind": "역량", "name": "품질 관리", "want": 2}]})
    data = owner.get("/api/team-skills", params={"period": "year"}).json()
    assert data["strengths"]["skills"][0] == {"name": "예측 모델링", "axis": "기술", "group": "AI 모델", "holders": 2, "experiences": 3}
    assert data["strengths"]["tools"][0]["name"] == "Python" and data["strengths"]["tools"][0]["people"] == 2
    assert any(g["group"] == "현업 · 도메인" for g in data["weak"]["empty"]) and data["weak"]["gaps"][0]["name"] == "품질 관리"
    assert data["risk"]["people"][0]["person"] == "가팀원" and {"kind": "역량", "name": "자연어 처리"} in data["risk"]["people"][0]["items"]
    growth = {g["person"]: g for g in data["growth"]}
    assert [g["person"] for g in data["growth"]] == ["팀장", "가팀원", "나팀원"]                # 명부 순
    assert growth["가팀원"]["skills"] == ["자연어 처리"] and growth["가팀원"]["tools"] == ["Python"] and growth["가팀원"]["last"] == 1
    kinds = [a["kind"] for a in data["actions"]]
    assert "짝" in kinds and "교육" in kinds and len(data["actions"]) <= 5
    pair = next(a for a in data["actions"] if a["kind"] == "짝")["text"]
    assert "자연어 처리" in pair and "{가팀원}" in pair and "{나팀원}" in pair
    assert "AI 모델" in data["headline"] and "예측 모델링" in data["headline"]


def test_leave_impact_and_evidence_strength(team):  # noqa: F811
    """292 — 떠나면 무엇을 잃나(잃는 것 · 이어받을 후보 · 얇아지는 것 · 맡은 과제) · 근거의 단단함(확정 · 정량)."""
    owner, pid = team["owner"], team["shared"]
    eid = _exp(owner, "가팀원", "비전 경험", "확정", start="2026-02", skills=[("기술", "비전 AI 객체탐지"), ("기술", "예측 모델링")], tools=["PyTorch"])
    from app.config import get_settings
    from app.vault import markdown as md
    path = next(get_settings().people_dir.rglob(f"{eid}*.md"))
    doc = md.load(path)
    doc.meta["quants"] = [{"metric": "정확도", "value": "92%", "baseline": "검증", "baseline_kind": "조건", "when": "2026"}]
    md.save(path, doc)
    owner.post("/api/reindex")
    _exp(owner, "나팀원", "예측 경험", "구조화", start="2026-03", skills=[("기술", "예측 모델링")], tools=["Python"])
    data = owner.get("/api/team-skills", params={"period": "year"}).json()
    leave = data["leave"]["가팀원"]
    lost = {x["name"]: x for x in leave["lost"]}
    assert "비전 AI 객체탐지" in lost and lost["비전 AI 객체탐지"]["candidates"] == ["나팀원"]     # 같은 중분류(AI 모델)를 가진 사람
    assert "PyTorch" in lost and lost["PyTorch"]["group"] == "분석/AI"
    assert {"kind": "역량", "name": "예측 모델링", "remaining": "나팀원"} in leave["thin"]
    assert [p["id"] for p in leave["projects"]] == [pid]                                             # 맡은 진행 중 과제
    rows = {r["name"]: r for r in data["skills"]}
    assert rows["비전 AI 객체탐지"]["evidence"] == {"confirmed": 1, "quant": 1, "level": 3}
    assert rows["예측 모델링"]["evidence"]["level"] == 3 and rows["예측 모델링"]["cells"]["나팀원"]["confirmed"] == 0


def test_384_read_cache_follows_file_changes(team):  # noqa: F811
    """384 — 읽은 경험 파일을 기억해 팀역량이 빨라졌어도, 파일이 바뀌면(저장 · 다른 편집기 · 지움) 바로 새 값이다."""
    from app.config import get_settings
    from app.services import experiences as exp
    from app.vault import markdown as md

    owner = team["owner"]
    eid = _exp(owner, "가팀원", "캐시 경험", "구조화", skills=[("업무", "데이터 분석")], tools=["파이썬"])
    path = next(get_settings().people_dir.rglob(f"{eid}*.md"))

    def holders(name):
        return next((r["holders"] for r in owner.get("/api/team-skills").json()["skills"] if r["name"] == name), 0)

    assert holders("데이터 분석") == 1
    first = exp.read_file_cached(path)
    first["tools"].append("고친 값")                      # 돌려받은 값을 고쳐도 기억은 그대로
    assert exp.read_file_cached(path) == exp.read_file(path)

    doc = md.load(path)                                    # 같은 길이의 상태 바꾸기(구조화 → 초안 아님, 확정 — 글자 수 같음)
    doc.meta["status"] = "확정"
    md.save(path, doc)
    assert exp.read_file_cached(path)["status"] == "확정"

    text = path.read_text(encoding="utf-8")                # 다른 편집기로 고침(그 자리에 덮어쓰기)
    path.write_text(text.replace("데이터 분석", "공정 개선"), encoding="utf-8")
    owner.post("/api/reindex")
    assert holders("공정 개선") == 1 and holders("데이터 분석") == 0

    path.unlink()                                          # 지우면 세지 않는다
    owner.post("/api/reindex")
    assert holders("공정 개선") == 0


def test_399_project_needs_become_gaps_and_education_demand(team):  # noqa: F811
    """399 — 끝나지 않은 과제의 필요 역량 중 가진 사람이 0 ~ 1명인 것 → 빈 곳(need_gaps) · 교육 수요."""
    owner = team["owner"]
    _exp(owner, "가팀원", "분석 경험", "확정", skills=[("업무", "데이터 분석")])
    _exp(owner, "나팀원", "분석 경험 둘", "구조화", skills=[("업무", "데이터 분석")])
    made = owner.post("/api/projects", json={"title": "필요 역량 과제", "status": "in_progress",
                                             "need_skills": ["데이터 분석", "비전 검사", "공정 개선"]}).json()
    _exp(owner, "가팀원", "개선 경험", "확정", skills=[("업무", "공정 개선")])
    gaps = {g["skill"]: g for g in owner.get("/api/team-skills").json()["need_gaps"]}
    assert "데이터 분석" not in gaps                      # 가진 사람 둘 — 빈 곳 아님
    assert gaps["비전 검사"]["holders"] == [] and gaps["비전 검사"]["projects"][0]["id"] == made["id"]
    assert gaps["공정 개선"]["holders"] == ["가팀원"]
    demand = {d["skill"]: d for d in owner.get("/api/team-skills/education").json()["demand"]}
    assert demand["비전 검사"]["projects"][0]["title"] == "필요 역량 과제"
    owner.patch(f"/api/projects/{made['id']}", json={"status": "done"})   # 끝난 과제는 빠진다
    assert owner.get("/api/team-skills").json()["need_gaps"] == []


def test_400_plan_holders_filled_by_server(team):  # noqa: F811
    """400 — 면담에서 바로 만든 승계 계획(가진 사람을 비워 보냄)은 서버가 가진 사람을 채운다."""
    owner = team["owner"]
    _exp(owner, "가팀원", "분석 경험", "확정", skills=[("업무", "데이터 분석")])
    plan = owner.post("/api/team-skills/succession", json={"kind": "역량", "name": "데이터 분석", "learner": "나팀원", "note": "면담 2026-11-20: 짝으로"})
    assert plan.status_code == 201, plan.text
    assert plan.json()["holders"] == ["가팀원"]


def test_403_skill_map_years_people_first_and_period(team):  # noqa: F811
    """403 — 역량 · 기술 맵: 해마다 경험 수 · 사람, 처음 나온 해 · 가져온 사람, 기간(시작 · 끝), 끝 해의 지난해, 근거 줄."""
    owner = team["owner"]
    _exp(owner, "가팀원", "옛 품질", "확정", start="2022-02", end="2022-10", skills=[("업무", "품질 관리")], tools=["Excel"])
    _exp(owner, "가팀원", "지난해 예측", "확정", start="2025-03", end="2025-06", skills=[("기술", "예측 모델링")], tools=["파이썬"])
    _exp(owner, "나팀원", "올해 예측", "구조화", start="2026-02", end="2026-05", skills=[("기술", "예측 모델링")], tools=["Python"])
    _exp(owner, "나팀원", "초안은 안 셈", "초안", start="2026-02", skills=[("업무", "요구사항 관리")])
    data = owner.get("/api/team-skills/map").json()
    assert data["end"] == "2026" and data["this_year"] == "2026" and data["start"] == data["min_year"] <= "2022"
    skills = {r["name"]: r for r in data["skills"]}
    assert "요구사항 관리" not in skills
    pm = skills["예측 모델링"]
    assert pm["group"] == "기술" and pm["first"] == "2025" and pm["first_people"] == ["가팀원"]
    assert pm["years"]["2025"] == {"exp": 1, "people": ["가팀원"]} and pm["years"]["2026"] == {"exp": 1, "people": ["나팀원"]}
    assert [u["title"] for u in pm["uses"]] == ["올해 예측", "지난해 예측"] and pm["uses"][0]["kind"] == "experience"
    py = next(r for r in data["tools"] if r["name"] == "Python")   # 같은 말(파이썬)은 사전 이름으로
    assert py["first"] == "2025" and set(py["years"]) >= {"2025", "2026"}
    # 최근 3년 — 2022 의 품질 관리는 기간 밖이고 지난해(2025)에도 없어 빠진다. 2025 는 끝 해의 지난해로 늘 온다
    three = owner.get("/api/team-skills/map", params={"start": "2024", "end": "2026"}).json()
    assert "품질 관리" not in {r["name"] for r in three["skills"]} and three["start"] == "2024"
    only = owner.get("/api/team-skills/map", params={"start": "2026", "end": "2026"}).json()
    assert next(r for r in only["skills"] if r["name"] == "예측 모델링")["years"]["2025"]["people"] == ["가팀원"]
    # 끝 해를 지난해로 — 올해 처음인 것은 아직 없다
    last = owner.get("/api/team-skills/map", params={"end": "2025"}).json()
    assert last["end"] == "2025" and all(r["first"] <= "2025" for r in last["skills"] + last["tools"])
    assert owner.get("/api/team-skills/map", params={"start": "2026", "end": "2024"}).status_code == 400
    assert owner.get("/api/team-skills/map", params={"start": "abc"}).status_code == 400
    assert team["member"].get("/api/team-skills/map").status_code in (403, 404)

"""AI 요약 프롬프트 (TODO 71 · T14 (가)안).

핵심은 **도구가 AI 를 부르지 않는다**는 것이다. 여기서 지키는 것은 셋이다.
  1. 붙여넣을 글에 과제·기간·진행 내용이 빠짐없이 담긴다
  2. 앞뒤에 붙는 글을 설정에서 바꿀 수 있다
  3. 설정을 비우면 기본 지시문이 쓰인다
"""
from __future__ import annotations


def _project(client, title="고강도 열연강판 소재 개발"):
    return client.post("/api/projects", json={"title": title, "status": "in_progress"}).json()


def _report(client, project_id, date="2026-09-08", audience="전사 주요업무 정리"):
    return client.post(
        f"/api/projects/{project_id}/reports/draft",
        json={"report_date": date, "audience": audience},
    ).json()


def test_prompt_carries_the_facts_and_the_body(client):
    project = _project(client)
    client.post(
        f"/api/projects/{project['id']}/entries",
        json={"date": "2026-09-02", "title": "1차 압연 시험", "body": "## 내용\n\n인장강도 780MPa 확보\n"},
    )
    report = _report(client, project["id"])

    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]

    assert "고강도 열연강판 소재 개발" in text
    assert project["id"] in text
    assert "정리일: 2026-09-08" in text
    assert "받는 사람: 전사 주요업무 정리" in text
    # 진행 내용이 통째로 실려야 요약할 거리가 있다.
    assert "인장강도 780MPa 확보" in text
    assert "--- 진행 내용 ---" in text


def test_default_instruction_is_used_when_the_setting_is_empty(client):
    from app.services.ai_prompt import DEFAULT_PREFIX

    report = _report(client, _project(client)["id"])
    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]
    assert text.startswith(DEFAULT_PREFIX.split("\n")[0])


def test_the_user_prompt_wins_and_sits_front_and_back(client):
    """사용자가 쓰던 프롬프트를 그대로 넣을 자리다. 위·아래 둘 다."""
    client.put(
        "/api/settings",
        json={"ai_prompt_prefix": "우리 팀 정리 서식대로 요약해줘.", "ai_prompt_suffix": "표로 만들어줘."},
    )
    report = _report(client, _project(client)["id"])
    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]

    assert text.startswith("우리 팀 정리 서식대로 요약해줘.")
    assert text.rstrip().endswith("표로 만들어줘.")
    # 기본 지시문은 밀려난다 — 둘이 겹쳐 나오면 AI 가 무엇을 따를지 알 수 없다.
    assert "3~5줄로 요약해 주세요" not in text


def test_empty_body_says_so_instead_of_going_silent(client):
    """진행 내용이 없는 채로 복사하면, 붙여넣은 쪽에서 이유를 알 수 있어야 한다."""
    project = _project(client)
    report = _report(client, project["id"])
    client.patch(f"/api/reports/{report['id']}", json={"body": "  "})

    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]
    assert "(진행 내용이 비어 있습니다)" in text


def test_missing_report_is_a_404(client):
    assert client.get("/api/reports/999999/ai-prompt").status_code == 404


def test_family_prompt_has_money_and_owners(client):
    """가정용 TODO 16 — 가족용 기본 지시문 · 담당 · 예산과 쓴 돈 줄."""
    project = client.post("/api/projects", json={
        "title": "욕실 수리", "owners": ["엄마"], "start_date": "2026-01-05", "due_date": "2026-12-20", "effect_expected": 100}).json()
    client.post(f"/api/projects/{project['id']}/entries", json={"date": "2026-02-01", "title": "견적", "body": "세 곳 견적", "spent": 40})
    report = client.post(f"/api/projects/{project['id']}/reports/draft", json={"report_date": "2026-02-10"}).json()
    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]
    assert "가족 살림꾼" in text and "함께 정할 일" in text
    assert "담당: 엄마" in text
    assert "돈: 예산 100만원 · 지금까지 쓴 돈 40만원 · 예산의 40%" in text


def test_family_prompt_asks_for_one_short_summary():
    """가정용 TODO 91 — 일지 묶음 전체를 한 건, 다섯 줄 안팎으로. 배경 → (필요하면) 목적 → 내용 → 진행 → 계획, 마크다운 그대로 복사."""
    import re

    from app.services.ai_prompt import DEFAULT_PREFIX

    form = DEFAULT_PREFIX.split("```markdown\n")[1].split("\n```")[0]
    assert re.findall(r"^- \*\*(.+?)\*\* : ", form, re.M) == ["배경", "목적", "내용", "진행", "계획"]
    assert len(form.split("\n")) == 5
    assert "한 건으로 합쳐 다섯 줄 안팎" in DEFAULT_PREFIX and "필요 없으면 줄째 뺀다" in DEFAULT_PREFIX
    assert len(DEFAULT_PREFIX) < 1500            # 지시문이 길면 정작 진행 내용이 묻힌다


def test_prompt_carries_past_frozen_reports(client):
    """가정용 TODO 30 (기업용 462) — 같은 과제의 지난 **확정** 정리를 최근 것부터 past 건, 받은 부탁과 함께."""
    project = _project(client, "보일러 교체")
    old = _report(client, project["id"], date="2026-08-01", audience="가족회의")
    client.patch(f"/api/reports/{old['id']}", json={"body": "## 지난 정리\n\n견적 둘 받음\n"})
    client.post(f"/api/reports/{old['id']}/freeze")
    draft_old = _report(client, project["id"], date="2026-08-15", audience="가족회의")   # 확정 안 함 → 빠짐
    now = _report(client, project["id"], date="2026-09-08", audience="가족회의")
    text = client.get(f"/api/reports/{now['id']}/ai-prompt").json()["text"]
    assert "--- 지난 정리(최근 것부터)" in text and "### 2026-08-01 · 가족회의" in text and "견적 둘 받음" in text
    assert "2026-08-15" not in text
    none = client.get(f"/api/reports/{now['id']}/ai-prompt?past=0").json()["text"]
    assert "지난 정리" not in none
    assert client.get(f"/api/reports/{now['id']}/ai-prompt?past=11").status_code == 422
    assert draft_old["id"]


def test_prompt_carries_why_and_until_when(client):
    """가정용 TODO 82 (기업용 527) — 진행 내용만으로는 왜 하는 일인지 · 언제까지인지 AI 가 모른다. 일의 정보와 **쓴** 개요를 참고로."""
    overview = "## 왜 하나\n\n베란다에 물이 샌다\n\n![사진](assets/leak.png)\n\n## 목표\n\n> 무엇이 되면 끝인지 — 예: 욕실 실리콘 다시 쏘기, 여권 갱신 접수\n"
    project = client.post("/api/projects", json={"title": "베란다 방수", "status": "in_progress", "start_date": "2026-10-01",
                                                 "due_date": "2026-11-30", "owners": ["김민호"], "effect_expected": 50, "body": overview}).json()
    report = _report(client, project["id"], date="2026-10-20")
    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]
    info = text.split("--- 일의 정보(참고) ---")[1].split("---")[0]
    assert "기간: 2026-10-01 ~ 2026-11-30" in info and "상태: 진행중" in info
    assert "일 번호" not in info and "담당" not in info            # 관리용 칸 · 위 사실 줄과 겹치는 것은 뺀다
    assert text.count("김민호") == 1
    written = text.split("--- 일의 개요(참고) ---")[1].split("--- 진행 내용 ---")[0]
    assert "베란다에 물이 샌다" in written and "leak.png" not in written
    assert "무엇이 되면 끝인지" not in written and "목표" not in written      # 서식의 안내만 있는 구분은 뺀다
    assert text.index("--- 일의 개요(참고) ---") < text.index("--- 진행 내용 ---")


def test_prompt_without_overview_has_no_overview_block(client):
    project = _project(client)
    report = _report(client, project["id"])
    text = client.get(f"/api/reports/{report['id']}/ai-prompt").json()["text"]
    assert "--- 일의 개요(참고) ---" not in text and "--- 일의 정보(참고) ---" in text

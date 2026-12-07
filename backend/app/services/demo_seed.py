"""체험 자료 만들기 (TODO 295) — 지어낸 제조 · 데이터 분석 팀.

가정용 TODO 2 — 접수 · 경험 · 교육 · 면담 · 목표 · 연말 카드 · 육성 목표 단계를 뺐다(기능을 뺐다).
과제 · 진행일지 · 보고 · 담당과 역할만 남는다. 가족 예시로 바꾸는 것은 따로 한다.

사용자(2026-11-17): *"가정을 팀원 수 10명, 수행과제 수 20건, 퇴사자 2명 제외 이런 시나리오로 체험버전을 만들어보자."*
→ 팀장 1 + 팀원 9(지금 10명) + 퇴사 2 · 과제 20(진행 9 · 마침 8 · 보류 1 · 중단 2, 접수에서 승격 6 · 로드맵 줄기 2 ·
퇴사자가 맡다 넘긴 과제 2) · 접수 2 더(판정 대기) · 진행일지 · 보고 · 담당과 역할 · 경험 20 · 교육 · 행사 · 면담 · 목표 · 연말 카드.

* **이 도구의 API 로 만든다**(앱 안에서 부르는 시험 손님) — 파일 모양 · 색인 · 검사가 진짜와 같다. 사람 · 과제 이름은 모두 지어낸 것.
* **날짜는 오늘 기준** — 언제 만들어도 "올해 · 지난해" 가 산다(지난해 시작해 올해 마친 과제, 올해의 일지 · 경험).
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Callable

from .. import clock

LEADER = "한도윤"
MEMBERS = ["김서연", "이준호", "박지민", "최민재", "정하은", "강태윤", "조유나", "윤성민", "임채원"]
LEFT = [("오승현", 120), ("신예린", 330)]          # (이름, 오늘에서 며칠 전에 떠났나)

# 과제 20 — (제목, 상태, 담당, 시작(달 전), 기한(달 뒤, -면 지난), 마친 때(달 전), 기대효과, 실증효과, 접수에서?, 앞 과제 번호, 태그)
PROJECTS: list[tuple] = [
    ("전기로 전극봉 원단위 절감", "done", ["김서연", "이준호"], 14, -6, 6, 0.8, 0.8, False, None, ["원가", "전기로"]),
    ("전극봉 원단위 2단계 — 투입 자동 제어", "in_progress", ["김서연", "윤성민"], 5, 4, None, 0.5, None, True, 0, ["원가", "전기로"]),
    ("표면 결함 비전 AI 판정", "done", ["박지민", "정하은"], 12, -3, 3, 1.2, 1.0, False, None, ["품질", "비전AI"]),
    ("표면 결함 판정 현장 확산(3개 라인)", "in_progress", ["박지민", "조유나"], 3, 5, None, 0.9, None, True, 2, ["품질", "비전AI"]),
    ("가열로 연료 원단위 최적화", "in_progress", ["최민재", "강태윤"], 9, 2, None, 0.6, None, False, None, ["에너지"]),
    ("수요 예측 모델 고도화", "done", ["이준호", "임채원"], 13, -5, 5, 0.4, 0.3, False, None, ["예측"]),
    ("시험 결과 자동 집계 시스템", "done", ["정하은"], 15, -2, 2, 0.2, 0.2, False, None, ["자동화"]),
    ("설비 이상 징후 조기 감지", "in_progress", ["강태윤", "윤성민"], 6, 3, None, 0.7, None, True, None, ["설비", "이상탐지"]),
    ("품질 판정 기준서 디지털화", "done", ["조유나"], 10, -4, 4, None, None, False, None, ["품질"]),
    ("MES 실적 연계 대시보드", "in_progress", ["임채원", "김서연"], 4, 3, None, None, None, False, None, ["MES"]),
    ("부원료 배합 최적화", "on_hold", ["최민재"], 7, 1, None, 0.5, None, False, None, ["원가"]),
    ("생성형 AI 보고서 초안 도우미", "in_progress", ["윤성민", "조유나"], 2, 4, None, None, None, True, None, ["생성형AI"]),
    ("공정 데이터 파이프라인 정비", "done", ["이준호", "강태윤"], 11, -7, 7, None, None, False, None, ["데이터"]),
    ("산소 원단위 절감 시험", "dropped", ["최민재"], 8, -2, None, 0.3, None, False, None, ["원가"]),
    ("재고 예측 PoC", "dropped", ["임채원"], 9, -3, None, None, None, False, None, ["예측"]),
    ("현업 AI 교육 과정(PBL) 운영", "done", [LEADER, "정하은"], 10, -1, 1, None, None, False, None, ["교육"]),
    ("설비 정비 이력 분석", "in_progress", ["박지민"], 3, 3, None, None, None, True, None, ["설비"]),
    ("에너지 사용량 모니터링", "in_progress", ["김서연"], 4, 2, None, 0.3, None, False, None, ["에너지"]),
    ("출하 검사 자동 판정", "in_progress", ["정하은", "박지민"], 2, 6, None, 0.6, None, True, None, ["품질", "비전AI"]),
    ("작업 표준서 검색 도우미", "done", ["조유나", "윤성민"], 6, -1, 1, None, None, False, None, ["생성형AI"]),
]
# 퇴사자가 맡다 넘긴 과제 — (과제 번호, 떠난 사람)
HANDOVER = [(4, "오승현"), (6, "신예린")]

# 담당과 역할의 결과 · 기술 — 과제 번호마다
RESULTS = {
    0: ("- 투입 시점 · 전력 패턴 분석\n- 시험 3회 설계와 현장 적용\n- 표준 작업서 개정", "- 원단위 2.10 → 1.85 kg/t (−12%)\n- 연 0.8억원 절감(연환산)", "Python, Minitab"),
    2: ("- 결함 이미지 3,000장 라벨링 기준 정리\n- 판정 모델 학습 · 검증\n- 현장 화면 연동", "- 판정 정확도 92.4%, 재현율 95%\n- 육안 검사 하루 2시간 줄임", "Python, PyTorch"),
    5: ("- 이동평균 방식 진단\n- 특성 설계 · 모델 비교", "- 예측 오차(MAPE) 18% → 9%", "Python, scikit-learn, SQL"),
    6: ("- 수기 집계 절차 분석\n- 자동 집계 스크립트 작성", "- 주 6시간 → 0.5시간", "Excel, VBA, Python"),
    8: ("- 판정 기준 12항목 정리\n- 기준서 검색 화면", "- 기준 문의 월 20 → 5건", "Excel"),
    12: ("- 수집 경로 정리\n- 실시간 적재 · 품질 검사", "- 데이터 지연 1일 → 10분", "Python, SQL, Linux"),
    15: ("- 과정 설계(PBL 6주)\n- 멘토링 운영", "- 수료 35명, 현업 과제 7건", "Teams Copilot"),
    19: ("- 표준서 1,200건 정리\n- 검색 도우미 시범", "- 표준서 찾는 시간 10분 → 1분", "Python, Teams Copilot"),
    1: ("- 투입량 제어 규칙 설계\n- 시범 라인 적용", "", "Python, PLC"),
    3: ("- 라인별 조명 · 카메라 맞춤\n- 판정 결과 MES 연계", "", "PyTorch, MES"),
    4: ("- 연소 데이터 분석\n- 운전 조건 시험", "- 연료 원단위 1.32 → 1.27 Gcal/t(시험)", "Python, MATLAB"),
    7: ("- 진동 · 전류 신호 수집\n- 이상 기준 만들기", "", "Python"),
    9: ("- 실적 항목 정의\n- 대시보드 시안", "", "Power BI, SQL, MES"),
    11: ("- 보고 서식 분석\n- 초안 도우미 시범", "", "Teams Copilot"),
    16: ("- 정비 이력 정리\n- 고장 유형 분류", "", "Excel, Python"),
    17: ("- 계량기 데이터 연결", "", "Power BI"),
    18: ("- 검사 항목 정리\n- 판정 모델 시안", "", "PyTorch"),
}
PRAISE = {0: "끝까지 데이터를 챙겨 줘서 고마워요", 2: "현장 분들과 끝까지 맞춰 준 덕분입니다", 6: "모두의 시간을 돌려줬어요"}

# 경험 — (사람, 과제 번호, 제목, 역량 [(축, 이름)], 보유 기술, 정량 [(지표, 값, 기준, 종류)], 상태)


class SeedError(RuntimeError):
    pass


def _months(today: date, months: int) -> date:
    """오늘에서 months 달 뒤(음수면 앞) — 일은 15일로."""
    y, m = today.year, today.month + months
    while m <= 0:
        m += 12
        y -= 1
    while m > 12:
        m -= 12
        y += 1
    return date(y, m, 15)


def build(progress: Callable[[int, int, str], None] | None = None) -> dict[str, int]:
    """지금 연 데이터 폴더(체험 폴더)에 체험 자료를 만든다. 폴더는 비어 있어야 한다."""
    from fastapi.testclient import TestClient

    from ..main import app

    from .mode import SEED_HEADER, seed_token

    # 서버 PC(관리자)로 — 쓰기 권한. 바꾸는 중(297)에도 이 손님만 지나간다
    client = TestClient(app, client=("127.0.0.1", 50295), headers={SEED_HEADER: seed_token()})
    steps = 6
    say = progress or (lambda *_: None)
    today = clock.today()

    def call(method: str, url: str, **kw: Any) -> Any:
        response = client.request(method, url, **kw)
        if response.status_code >= 400:
            raise SeedError(f"{method} {url} → {response.status_code}: {response.text[:300]}")
        return response.json() if response.content else None

    def iso(d: date) -> str:
        return d.isoformat()

    meta = call("GET", "/api/meta")
    classes = {c["key"]: c["items"] for c in meta.get("classifications", [])}
    types = [t["key"] for t in meta.get("types", [])] or [None]

    # 1 명부 · 작성자
    say(1, steps, "명부")
    people = [{"name": LEADER, "leader": True}] + [{"name": n} for n in MEMBERS] + [
        {"name": n, "left_on": iso(today - timedelta(days=days)), "left_reason": "퇴사"} for n, days in LEFT]
    call("PUT", "/api/people", json={"people": people})
    call("PUT", "/api/settings", json={"author": LEADER})

    # 2 과제
    say(2, steps, "과제 20건")
    ids: list[str] = []
    handed = dict(HANDOVER)
    for i, (title, status, owners, start, due, done, exp, ver, from_intake, pred, tags) in enumerate(PROJECTS):
        if i in handed:
            owners = [handed[i], *owners]      # 떠나기 전에는 함께 맡았다 — 담당과 역할을 남긴 뒤 담당에서 뺀다(3)
        pick = lambda key: (classes.get(key) or [None])[i % max(1, len(classes.get(key) or [None]))]  # noqa: E731
        start_d = _months(today, -start)
        due_d = _months(today, due)
        base = {"title": title, "start_date": iso(start_d), "due_date": iso(due_d), "nature": pick("nature"), "category": pick("category"),
                "delivery": pick("delivery"), "cost_kind": pick("cost_kind"), "tags": tags}
        made = call("POST", "/api/projects", json={**base, "owners": owners, "status": "in_progress", "type": types[i % len(types)],
                                                  "effect_expected": exp,
                                                  "body": f"## 배경\n{title}\n\n## 목표\n현장 지표를 개선한다.\n"})
        pid = made["id"]
        ids.append(pid)
    for i, (title, status, owners, start, due, done, exp, ver, _fi, pred, _tags) in enumerate(PROJECTS):
        patch: dict[str, Any] = {}
        if pred is not None:
            patch["predecessors"] = [ids[pred]]
        if status != "in_progress":
            patch["status"] = status
        if done is not None:
            patch["completed_at"] = iso(_months(today, -done))
        if ver is not None:
            patch["effect_verified"] = ver
        if patch:
            call("PATCH", f"/api/projects/{ids[i]}", json=patch)

    # 3 담당과 역할 · 퇴사자 넘김
    say(3, steps, "담당과 역할")
    for i, (_t, status, owners, start, due, done, *_rest) in enumerate(PROJECTS):
        did, result, skills = RESULTS.get(i, ("- 현황 파악", "", "Excel"))
        for j, name in enumerate(owners):
            body: dict[str, Any] = {"role": "주관" if j == 0 else "참여", "did": did, "skills": skills}
            if result:
                body["result"] = result
            if j == 0 and i in PRAISE:
                body["praise"] = PRAISE[i]
            call("PUT", f"/api/projects/{ids[i]}/contributions/{name}", json=body)
    for index, leaver in HANDOVER:
        days = dict(LEFT)[leaver]
        call("PUT", f"/api/projects/{ids[index]}/contributions/{leaver}", json={
            "role": "주관", "from": iso(_months(today, -PROJECTS[index][3])), "to": iso(today - timedelta(days=days)),
            "did": "- 초기 분석 · 시험 계획", "skills": "Excel"})
        call("PATCH", f"/api/projects/{ids[index]}", json={"owners": PROJECTS[index][2]})

    # 4 진행일지
    say(4, steps, "진행일지")
    entry_titles = ["착수 · 현황 파악", "데이터 수집 · 분석", "시험 결과 공유", "현장 적용 협의", "결과 정리"]
    for i, (_t, status, owners, start, due, done, *_rest) in enumerate(PROJECTS):
        span = max(1, (start - (done or 0)) * 30)
        count = 2 if status == "dropped" else 4 if status in ("done", "in_progress") else 3
        for k in range(count):
            when = _months(today, -start) + timedelta(days=int(span * (k + 1) / (count + 1)))
            when = min(when, today - timedelta(days=1))
            call("POST", f"/api/projects/{ids[i]}/entries", json={
                "date": iso(when), "title": entry_titles[k % len(entry_titles)], "author": owners[k % len(owners)],
                "body": f"- {entry_titles[k % len(entry_titles)]} 진행\n- 다음: 결과 확인 후 공유"})

    # 5 보고(초안 → 확정) — 진행 중 넷
    say(5, steps, "보고 이력")
    for i in (1, 3, 4, 7):
        draft = call("POST", f"/api/projects/{ids[i]}/reports/draft", json={"report_date": iso(today - timedelta(days=14)), "audience": "본부장"})
        rid = (draft or {}).get("id")
        if rid:
            try:
                call("POST", f"/api/reports/{rid}/freeze")
            except SeedError:
                pass     # 확정 조건이 바뀌었어도 초안으로 남긴다

    say(6, steps, "마무리")
    return {"projects": len(ids), "people": len(people)}

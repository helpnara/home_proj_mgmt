"""체험 자료 만들기 (TODO 295 · 가정용 TODO 8) — 지어낸 다섯 식구.

가정용 TODO 8 (2026-12-07 사용자 *"D 진행해줘"*) — 기업용의 제조 · 데이터 분석 팀(10명 · 과제 20)을 **가족 예시**로 바꿨다.
엄마(대표 · 관리자) · 아빠(관리자) · 아이 둘(구성원) · 할머니(보기만), 따로 나가 사는 삼촌(떠난 사람 — 맡다 넘긴 과제 하나).
과제 16(+ 마친 반복 과제의 다음 번 — 가정용 TODO 26: 성격 매년 · 반기별 반복은 완료하면 다음 번이 생긴다) — 집안일 · 수리 · 서류 · 재정 · 학교 · 여행(진행 7 · 마침 6 · 보류 1 · 그만둠 2, 이어진 과제 하나). 금액은 **만원**.

* **이 도구의 API 로 만든다**(앱 안에서 부르는 시험 손님) — 파일 모양 · 색인 · 검사가 진짜와 같다. 사람 · 과제 이름은 모두 지어낸 것.
* **날짜는 오늘 기준** — 언제 만들어도 "올해 · 지난해" 가 산다.
* 속성 목록이 가족용이 아니면(기업용 판에서 갈아탄 설정) 있는 속성을 돌려 쓴다.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Callable

from .. import clock

LEADER = "이수진"                       # 엄마 — 대표 · 관리자
MEMBERS = [("김민호", "admin"), ("김서윤", "member"), ("김도윤", "member"), ("박영자", "viewer")]   # 아빠 · 큰아이 · 작은아이 · 할머니
LEFT = [("김민수", 200)]                 # 삼촌 — (이름, 오늘에서 며칠 전에 따로 나갔나)
MOM, DAD, KID1, KID2, GRANDMA = LEADER, "김민호", "김서윤", "김도윤", "박영자"

# 과제 16 — (제목, 상태, 담당, 시작(달 전), 기한(달 뒤, -면 지난), 마친 때(달 전), 예산(만원), 쓴 돈(만원), 속성, 앞 과제 번호, 태그)
PROJECTS: list[tuple] = [
    ("욕실 타일 · 실리콘 보수", "done", [DAD, MOM], 8, -5, 5, 120, 98, "repair", None, ["집수리"]),
    ("주방 수전 교체", "in_progress", [DAD], 2, 1, None, 25, None, "repair", None, ["집수리"]),
    ("여권 갱신(아이 둘)", "done", [MOM], 6, -4, 4, 10, 8, "papers", None, ["서류"]),
    ("연말정산 서류 모으기", "in_progress", [MOM, DAD], 1, 1, None, None, None, "papers", None, ["세금"]),
    ("여름 가족 여행 — 바닷가 3박", "done", [MOM, KID1], 9, -4, 4, 250, 268, "travel", None, ["여행"]),
    ("겨울 가족 여행 계획", "in_progress", [DAD, KID2], 1, 2, None, 200, None, "travel", 4, ["여행"]),
    ("가계부 정리 · 고정비 줄이기", "in_progress", [MOM], 5, 2, None, None, None, "finance", None, ["가계부"]),
    ("보험 다시 살펴보기", "on_hold", [DAD], 4, 1, None, None, None, "finance", None, ["보험"]),
    ("서윤 고등학교 진학 준비", "in_progress", [MOM, KID1], 6, 3, None, 50, None, "school", None, ["학교"]),
    ("도윤 방과후 수업 고르기", "done", [DAD, KID2], 7, -5, 5, 30, 27, "school", None, ["학교"]),
    ("베란다 창고 정리", "done", [KID1, KID2], 3, -1, 1, 5, 3, "chores", None, ["정리"]),
    ("이사 대비 짐 줄이기", "dropped", [MOM], 10, -3, None, None, None, "chores", None, ["정리"]),
    ("에어컨 청소 · 필터 교체", "in_progress", [DAD, KID2], 1, 1, None, 15, None, "chores", None, ["계절"]),
    ("할머니 건강검진 예약", "done", [MOM], 3, -2, 2, 20, 18, "papers", None, ["건강"]),
    ("자동차 정기검사", "in_progress", [DAD], 1, 1, None, 5, None, "papers", None, ["자동차"]),
    ("거실 소파 바꾸기", "dropped", [MOM, DAD], 5, -1, None, 150, None, "chores", None, ["가구"]),
]
# 가정용 TODO 12 — 과제 분류(성격 · 분류 · 하는 방법 · 돈 구분). 설정의 [기본값으로] 목록과 같은 값 — 과제 번호마다
CLASSES = {
    0: ("반복 없음", "집", "업체에 맡김", "한 번 드는 돈"),
    1: ("반복 없음", "집", "직접", "한 번 드는 돈"),
    2: ("반복 없음", "돈", "직접", "한 번 드는 돈"),
    3: ("매년 반복", "돈", "가족이 함께", ""),
    4: ("매년 반복", "여가", "가족이 함께", "한 번 드는 돈"),
    5: ("매년 반복", "여가", "가족이 함께", "한 번 드는 돈"),
    6: ("반복 없음", "돈", "직접", "늘 드는 돈"),
    7: ("매년 반복", "돈", "직접", "늘 드는 돈"),
    8: ("반복 없음", "배움", "가족이 함께", "그때그때 드는 돈"),
    9: ("매년 반복", "배움", "가족이 함께", "늘 드는 돈"),
    10: ("반기별 반복", "집", "가족이 함께", ""),
    11: ("반복 없음", "집", "직접", ""),
    12: ("반기별 반복", "집", "직접", "그때그때 드는 돈"),
    13: ("매년 반복", "건강", "직접", "그때그때 드는 돈"),
    14: ("매년 반복", "돈", "업체에 맡김", "그때그때 드는 돈"),
    15: ("반복 없음", "집", "가족이 함께", "한 번 드는 돈"),
}
# 따로 나간 사람이 맡다 넘긴 과제 — (과제 번호, 떠난 사람)
HANDOVER = [(11, "김민수")]

# 담당과 역할의 내가 한 일 · 결과 · 쓴 도구 — 과제 번호마다
RESULTS = {
    0: ("- 업체 세 곳 견적 비교\n- 줄눈 · 실리콘 다시 시공", "- 예산 120만원 중 98만원\n- 석 달째 곰팡이 없음", "실리콘 건, 견적 비교표"),
    2: ("- 사진 찍기 · 신청서\n- 구청 두 번 다녀옴", "- 출국 한 달 전에 받음", "정부24"),
    4: ("- 숙소 · 렌터카 예약\n- 날마다 일정표", "- 예산보다 18만원 더 씀(항공료가 올랐다)", "엑셀, 지도 앱"),
    9: ("- 수업 세 개 체험\n- 도윤이와 함께 고름", "- 코딩 · 농구 두 과목", ""),
    10: ("- 버릴 것 · 둘 것 나누기\n- 선반 조립", "- 창고 절반을 비움", "전동 드릴"),
    13: ("- 병원 세 곳 비교 · 예약", "- 검진 마침, 결과 이상 없음", ""),
    1: ("- 수전 모델 고르기\n- 설치 영상 찾아보기", "", "몽키 스패너"),
    3: ("- 영수증 · 증명서 목록 만들기", "", "홈택스"),
    5: ("- 가고 싶은 곳 투표\n- 숙소 후보 세 곳", "", "지도 앱"),
    6: ("- 석 달 카드 내역 정리\n- 통신비 · 구독 줄일 것 찾기", "", "가계부 앱, 엑셀"),
    8: ("- 학교 설명회 두 곳\n- 원서 일정 정리", "", ""),
    12: ("- 필터 주문\n- 실외기 청소", "", ""),
}
PRAISE = {0: "주말마다 애써 줘서 고마워요", 4: "일정표 덕분에 편했어요", 10: "둘이 알아서 해 줘서 놀랐어"}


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
    known = [t["key"] for t in meta.get("types", [])] or [None]

    def type_of(i: int, key: str) -> str | None:
        return key if key in known else known[i % len(known)]

    listed = {c["key"]: set(c["items"]) for c in meta.get("classifications", [])}

    def classes_of(i: int) -> dict[str, str]:
        """목록에 있는 값만 — 기업용 옛 목록을 쓰는 집에서는 적지 않는다."""
        values = dict(zip(("nature", "category", "delivery", "cost_kind"), CLASSES.get(i, ())))
        return {k: v for k, v in values.items() if v and v in listed.get(k, set())}

    # 1 가족 구성원 · 작성자
    say(1, steps, "가족 구성원")
    people = [{"name": LEADER, "leader": True, "role": "admin"}] + [{"name": n, "role": r} for n, r in MEMBERS] + [
        {"name": n, "left_on": iso(today - timedelta(days=days)), "left_reason": "독립"} for n, days in LEFT]
    call("PUT", "/api/people", json={"people": people})
    call("PUT", "/api/settings", json={"author": LEADER})

    # 2 과제
    say(2, steps, f"과제 {len(PROJECTS)}건")
    ids: list[str] = []
    handed = dict(HANDOVER)
    for i, (title, status, owners, start, due, done, exp, ver, kind, pred, tags) in enumerate(PROJECTS):
        if i in handed:
            owners = [handed[i], *owners]      # 나가기 전에는 함께 맡았다 — 담당과 역할을 남긴 뒤 담당에서 뺀다(3)
        made = call("POST", "/api/projects", json={
            "title": title, "start_date": iso(_months(today, -start)), "due_date": iso(_months(today, due)), "tags": tags,
            "owners": owners, "status": "in_progress", "type": type_of(i, kind), "effect_expected": exp, **classes_of(i),
            "body": f"## 왜 하나\n\n{title} — 미루던 일을 이번에 마친다.\n\n## 목표\n\n가족 모두 편하게.\n"})
        ids.append(made["id"])
    for i, (title, status, owners, start, due, done, exp, ver, _kind, pred, _tags) in enumerate(PROJECTS):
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

    # 3 담당과 역할 · 떠난 사람 넘김
    say(3, steps, "담당과 역할")
    for i, (_t, status, owners, *_rest) in enumerate(PROJECTS):
        did, result, skills = RESULTS.get(i, ("- 할 일 정리", "", ""))
        for j, name in enumerate(owners):
            body: dict[str, Any] = {"role": "주관" if j == 0 else "참여", "did": did}
            if skills:
                body["skills"] = skills
            if result:
                body["result"] = result
            if j == 0 and i in PRAISE:
                body["praise"] = PRAISE[i]
            call("PUT", f"/api/projects/{ids[i]}/contributions/{name}", json=body)
    for index, leaver in HANDOVER:
        days = dict(LEFT)[leaver]
        call("PUT", f"/api/projects/{ids[index]}/contributions/{leaver}", json={
            "role": "주관", "from": iso(_months(today, -PROJECTS[index][3])), "to": iso(today - timedelta(days=days)),
            "did": "- 버릴 짐 목록 만들기"})
        call("PATCH", f"/api/projects/{ids[index]}", json={"owners": PROJECTS[index][2]})

    # 4 진행일지
    say(4, steps, "진행일지")
    entry_titles = ["시작 — 할 일 정리", "알아보기 · 비교", "가족과 의논", "진행", "마무리 정리"]
    for i, (_t, status, owners, start, due, done, *_rest) in enumerate(PROJECTS):
        span = max(1, (start - (done or 0)) * 30)
        count = 2 if status == "dropped" else 4 if status in ("done", "in_progress") else 3
        for k in range(count):
            when = _months(today, -start) + timedelta(days=int(span * (k + 1) / (count + 1)))
            when = min(when, today - timedelta(days=1))
            title = entry_titles[k % len(entry_titles)]
            call("POST", f"/api/projects/{ids[i]}/entries", json={
                "date": iso(when), "title": title, "author": owners[k % len(owners)],
                "body": f"- {title}\n- 다음: 가족회의에서 이야기하기"})

    # 5 정리(초안 → 확정) — 진행 중 넷
    say(5, steps, "정리이력")
    for i in (1, 3, 6, 8):
        draft = call("POST", f"/api/projects/{ids[i]}/reports/draft", json={"report_date": iso(today - timedelta(days=14)), "audience": "가족회의"})
        rid = (draft or {}).get("id")
        if rid:
            try:
                call("POST", f"/api/reports/{rid}/freeze")
            except SeedError:
                pass     # 확정 조건이 바뀌었어도 초안으로 남긴다

    say(6, steps, "마무리")
    return {"projects": len(ids), "people": len(people)}

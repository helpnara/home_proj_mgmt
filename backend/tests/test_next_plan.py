"""가정용 TODO 84 — "다음 할 일" 에 서식 기호 · 긴 주소가 그대로 보이지 않고, 링크 · 사진뿐인 줄은 올리지 않는다."""
from __future__ import annotations

import pytest

from app.services import plain
from app.services.edits import _excerpt
from app.services.entries import plan_section

URL = "https://youtu.be/AbCdEf12345?si=abc_def__GH"
PHOTO = "![a.png](../assets/2026-12-25/001-a.png)"


def plan(text: str) -> str:
    return plan_section(f"## 내용\n\n글\n\n## 계획\n\n{text}\n")


@pytest.mark.parametrize("text", [
    URL, f"- {URL}", f"<{URL}>", f"({URL})",
    f"**링크** {URL}", f"**링크**\n{URL}", f"**링크**\n\n- {URL}", f"참고 영상: {URL}", f"[링크]({URL})", f"[{URL}]({URL})",
    PHOTO, f"사진\n{PHOTO}\n{PHOTO}", "[견적서.pdf](../assets/2026-12-25/견적서.pdf)", "---", "- [x] 끝낸 일", "", "> 안내 글",
])
def test_links_photos_and_done_items_are_not_plans(text):
    assert plan(text) == ""


@pytest.mark.parametrize("text, shown", [
    ("- 다음 주 2차 점검\n- 정리 글 초안 작성", "다음 주 2차 점검\n정리 글 초안 작성"),
    (f"**숙소** 후보 보기 {URL}", "숙소 후보 보기 youtu.be 링크"),
    (f"- 숙소 예약\n- {URL}\n{PHOTO}", "숙소 예약"),
    ("[숙소 예약하기](https://www.example.com/a)", "숙소 예약하기"),
    ("견적 비교 [견적서.pdf](../assets/x/a.pdf)", "견적 비교 견적서.pdf"),
    ("- [ ] 전화하기", "전화하기"),
    ("1. 짐 싸기\n2) 문 잠그기", "짐 싸기\n문 잠그기"),
    ("*꼭* `장보기` 2*3개", "꼭 장보기 2*3개"),
    ("- 사진", "사진"),                      # 링크 · 사진이 없으면 적은 그대로
    ("https://www.example.com에서 표 사기", "example.com 링크에서 표 사기"),
    ("표 사기(https://m.example.com/x).", "표 사기(example.com 링크)."),
])
def test_plans_read_without_marks_and_long_addresses(text, shown):
    assert plan(text) == shown


def test_news_excerpt_shortens_bare_address():
    assert _excerpt(f"## 내용\n\n{URL}\n", "제목") == "youtu.be 링크"
    assert plain.short_urls("주소 없는 글") == "주소 없는 글"


def test_project_and_home_agree(client):
    linked = client.post("/api/projects", json={"title": "일기", "status": "in_progress"}).json()
    todo = client.post("/api/projects", json={"title": "여행", "status": "in_progress"}).json()
    client.post(f"/api/projects/{linked['id']}/entries", json={"title": "하루", "body": f"## 내용\n\n글\n\n## 계획\n\n**링크** {URL}\n"})
    client.post(f"/api/projects/{todo['id']}/entries", json={"title": "숙소", "body": f"## 계획\n\n{URL}\n- **예약** 확인\n"})
    assert client.get(f"/api/projects/{linked['id']}").json()["next_plan"] is None
    assert client.get(f"/api/projects/{todo['id']}").json()["next_plan"]["text"] == "예약 확인"
    week = client.get("/api/home").json()["this_week"]
    assert [(item["project_title"], item["text"]) for item in week["plans"]] == [("여행", "예약 확인")]

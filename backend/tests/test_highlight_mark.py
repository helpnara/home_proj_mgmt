"""가정용 TODO 110 — 형광펜 `==글==`."""
from __future__ import annotations


def _render(text: str) -> str:
    from markdown_it import MarkdownIt

    from app.services.export import _mark_rule

    renderer = MarkdownIt("commonmark", {"breaks": True, "linkify": True, "html": False}).enable("table")
    renderer.inline.ruler.before("emphasis", "mark", _mark_rule)
    return renderer.render(text).strip()


def test_mark_renders_like_the_screen():
    assert _render("여기는 ==꼭 볼 것== 입니다") == "<p>여기는 <mark>꼭 볼 것</mark> 입니다</p>"
    assert _render("==**굵은** 강조==") == "<p><mark><strong>굵은</strong> 강조</mark></p>"          # 안쪽 서식은 그대로
    assert _render("==하나== 그리고 ==둘==") == "<p><mark>하나</mark> 그리고 <mark>둘</mark></p>"
    # 형광펜이 아닌 것 — 빈칸으로 띄운 == · 닫지 않은 것 · 코드 안 · 줄을 넘는 것
    for text in ("a == b 그리고 c == d", "==닫지 않음", "`==코드==`", "==첫 줄\n둘째 줄=="):
        assert "<mark>" not in _render(text), text
    assert "<mark>" not in _render("==<script>alert(1)</script>==").replace("<mark>&lt;script", "") or "&lt;script&gt;" in _render("==<script>alert(1)</script>==")
    assert "<script>" not in _render("==<script>alert(1)</script>==")                               # 글 속 HTML 은 여전히 글자로


def test_marks_are_stripped_in_one_line_excerpts():
    from app.services.plain import strip_marks

    assert strip_marks("여기는 ==꼭 볼 것== 입니다") == "여기는 꼭 볼 것 입니다"
    assert strip_marks("a == b 그리고 c == d") == "a == b 그리고 c == d"                             # 형광펜이 아니면 그대로


def test_export_html_keeps_the_highlight(client):
    p = client.post("/api/projects", json={"title": "형광펜 시험 일", "status": "in_progress"}).json()
    client.post(f"/api/projects/{p['id']}/entries", json={"date": "2026-03-05", "title": "후보지", "body": "제주는 ==항공권 먼저== 봐야 함"})
    page = client.get(f"/api/projects/{p['id']}/export", params={"format": "html"})
    assert page.status_code == 200 and "<mark>항공권 먼저</mark>" in page.text

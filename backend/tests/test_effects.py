"""과제 효과 (억원/년).

기대효과와 실증효과는 시점이 다른 별개의 값이다. 한 칸에 담으면
"예상은 얼마였고 실제로 얼마였나"를 되짚을 수 없다.
비어 있는 것과 0인 것도 다른 뜻이다 — 전자는 "아직 안 정했다", 후자는 "효과가 없다".
"""
from __future__ import annotations


def make(client, **kwargs):
    payload = {"title": "효과 과제"}
    payload.update(kwargs)
    response = client.post("/api/projects", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_effects_round_trip_through_the_markdown_file(client, vault_dir):
    project = make(client, title="수율 개선", effect_expected=1.2)
    assert project["effect_expected"] == 1.2
    assert project["effect_verified"] is None

    raw = (vault_dir / "projects" / f"{project['id']}-수율-개선" / "index.md").read_text(
        encoding="utf-8"
    )
    assert "effect_expected: 1.2" in raw
    # 사람이 파일을 열었을 때도 읽히는 이름이어야 한다.
    assert "effect_verified:" in raw


def test_overview_template_asks_for_qualitative_effect_and_basis(client):
    project = make(client)
    body = client.get(f"/api/projects/{project['id']}").json()["body"]
    assert "## 예산" in body   # 가정용 TODO 6 — 가족용 개요 서식
    assert "견적" in body   # 예산을 어떻게 잡았는지


def test_verified_effect_is_filled_in_later(client):
    project = make(client, effect_expected=1.2)
    updated = client.patch(
        f"/api/projects/{project['id']}", json={"effect_verified": 1.45}
    ).json()
    # 실증효과를 채워도 기대효과는 그대로 남아야 비교가 된다.
    assert updated["effect_expected"] == 1.2
    assert updated["effect_verified"] == 1.45


def test_empty_and_zero_are_different(client):
    blank = make(client, title="아직 미정")
    zero = make(client, title="효과 없음", effect_expected=0)
    assert blank["effect_expected"] is None
    assert zero["effect_expected"] == 0


def test_effect_can_be_cleared(client):
    project = make(client, effect_expected=1.2)
    cleared = client.patch(
        f"/api/projects/{project['id']}", json={"effect_expected": None}
    ).json()
    assert cleared["effect_expected"] is None


# ── 소수 둘째 자리 (TODO 76) ────────────────────────────

def test_two_decimals_are_kept(client, vault_dir):
    """단위가 억원/년이라 둘째 자리는 100만 원이다. 1억 2,500만 원을 적을 수 있어야 한다."""
    project = make(client, title="둘째 자리", effect_expected=1.25, effect_verified=0.08)
    assert project["effect_expected"] == 1.25
    assert project["effect_verified"] == 0.08

    raw = (vault_dir / "projects" / f"{project['id']}-둘째-자리" / "index.md").read_text(
        encoding="utf-8"
    )
    assert "1.25" in raw and "0.08" in raw


def test_a_third_decimal_is_rounded_when_it_is_saved(client, vault_dir):
    """화면이 두 자리로 보여 준다면 **파일에도 두 자리만** 있어야 한다.

    여기서 자르지 않으면 API 로 넣은 1.234 가 화면에는 1.23 인데 파일에는 그대로 남아
    둘이 어긋난다. 파일이 진실의 원천이므로 자르는 자리는 저장 쪽이다.
    """
    project = make(client, title="셋째 자리", effect_expected=1.234)
    assert project["effect_expected"] == 1.23

    raw = (vault_dir / "projects" / f"{project['id']}-셋째-자리" / "index.md").read_text(
        encoding="utf-8"
    )
    assert "1.234" not in raw


def test_two_decimals_survive_a_reindex(client):
    project = make(client, title="재색인", effect_expected=3.07)
    client.post("/api/reindex")
    assert client.get(f"/api/projects/{project['id']}").json()["effect_expected"] == 3.07


def test_rejects_negative_effect(client):
    response = client.post("/api/projects", json={"title": "음수", "effect_expected": -1})
    assert response.status_code == 400


def test_sorted_by_effect_uses_verified_first_and_puts_blanks_last(client):
    make(client, title="기대만 큼", effect_expected=5.0)
    make(client, title="실증으로 줄어듦", effect_expected=9.0, effect_verified=1.0)
    make(client, title="실증으로 늘어남", effect_expected=0.5, effect_verified=7.0)
    make(client, title="안 적음")

    titles = [
        item["title"] for item in client.get("/api/projects", params={"sort": "effect"}).json()
    ]
    # 실증효과가 있으면 그것을 기준으로 본다 (9.0을 기대했지만 실제 1.0인 과제는 뒤로).
    assert titles == ["실증으로 늘어남", "기대만 큼", "실증으로 줄어듦", "안 적음"]


def test_broken_effect_value_does_not_stop_indexing(client, vault_dir):
    """손으로 파일을 고쳐 숫자가 아닌 값이 들어와도 과제 전체가 사라지면 안 된다."""
    project = make(client, title="손으로 고침", effect_expected=1.2)
    index_md = vault_dir / "projects" / f"{project['id']}-손으로-고침" / "index.md"
    index_md.write_text(
        index_md.read_text(encoding="utf-8").replace("effect_expected: 1.2", "effect_expected: 많이"),
        encoding="utf-8",
    )

    # 버리되 알린다 (TODO 214 D18) — 예전에는 말없이 버렸다
    problems = client.post("/api/reindex").json()["problems"]
    assert len(problems) == 1 and "effect_expected" in problems[0]["reason"], problems
    again = client.get(f"/api/projects/{project['id']}").json()
    assert again["title"] == "손으로 고침"
    assert again["effect_expected"] is None


def test_attachment_can_be_added_to_the_project_itself(client, vault_dir):
    """효과 산출 근거(엑셀·PPT)는 특정 진행일지가 아니라 과제에 딸린 자료다."""
    project = make(client, title="근거 첨부")
    response = client.post(
        f"/api/projects/{project['id']}/attachments",
        files={"file": ("효과산출.xlsx", b"fake xlsx", "application/vnd.ms-excel")},
    )
    assert response.status_code == 201, response.text
    saved = response.json()
    assert saved["rel_path"].startswith("assets/과제/")
    # 개요 문서는 과제 폴더 바로 아래에 있으므로 링크에 ../ 가 붙지 않아야 한다.
    assert saved["markdown"] == "[효과산출.xlsx](assets/과제/001-효과산출.xlsx)"
    assert (vault_dir / "projects" / f"{project['id']}-근거-첨부" / saved["rel_path"]).exists()

    listed = client.get(f"/api/projects/{project['id']}/attachments").json()
    assert [item["orig_name"] for item in listed["items"]] == ["효과산출.xlsx"]


def test_upload_to_missing_project_is_404(client):
    response = client.post(
        "/api/projects/2099-999/attachments", files={"file": ("x.txt", b"x", "text/plain")}
    )
    assert response.status_code == 404

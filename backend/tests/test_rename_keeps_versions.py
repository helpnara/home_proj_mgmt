"""이름을 바꿔도 [이전 버전]이 남는다 (TODO 142) · 접수 첨부 엑셀 미리보기 (138) · 검색의 접수 (144).

보관본(`.versions/`)은 **경로를 열쇠로** 쓴다. 과제명·진행일지 제목·보고일·접수명·역량 기록을
고치면 폴더나 파일 이름이 따라 바뀌는데, 예전에는 보관본을 두고 와서 [이전 버전]이 0건이 됐다.
"""
from __future__ import annotations

import io


def _count(client, path: str) -> int:
    return len(client.get("/api/versions", params={"path": path}).json()["items"])


def test_project_title_keeps_overview_versions(client):
    pid = client.post("/api/projects", json={"title": "가나다"}).json()["id"]
    client.patch(f"/api/projects/{pid}", json={"body": "## 배경\n\n첫\n"})
    client.patch(f"/api/projects/{pid}", json={"body": "## 배경\n\n둘\n"})
    before_dir = client.get(f"/api/projects/{pid}").json()["dir_name"]
    before = _count(client, f"projects/{before_dir}/index.md")
    assert before >= 2
    client.patch(f"/api/projects/{pid}", json={"title": "라마바"})
    after_dir = client.get(f"/api/projects/{pid}").json()["dir_name"]
    assert after_dir != before_dir
    # 이름을 바꾸는 저장도 한 벌을 남기므로 줄지만 않으면 된다
    assert _count(client, f"projects/{after_dir}/index.md") >= before
    # 진행일지 · 보고도 같은 폴더 아래라 함께 따라왔다
    assert _count(client, f"projects/{before_dir}/index.md") == 0


def test_entry_title_and_report_date_keep_versions(client):
    pid = client.post("/api/projects", json={"title": "과제"}).json()["id"]
    directory = client.get(f"/api/projects/{pid}").json()["dir_name"]
    eid = client.post(f"/api/projects/{pid}/entries",
                      json={"date": "2026-09-01", "title": "첫기록", "body": "a"}).json()["id"]
    client.patch(f"/api/entries/{eid}", json={"body": "b"})
    client.patch(f"/api/entries/{eid}", json={"title": "고친기록"})
    rel = client.get(f"/api/entries/{eid}").json()["rel_path"]
    assert rel.endswith("고친기록.md")
    assert _count(client, f"projects/{directory}/{rel}") >= 2

    report = client.post(f"/api/projects/{pid}/reports/draft", json={"report_date": "2026-09-02"}).json()
    client.patch(f"/api/reports/{report['id']}", json={"body": "x"})
    client.patch(f"/api/reports/{report['id']}", json={"report_date": "2026-09-09"})
    moved = client.get(f"/api/reports/{report['id']}").json()["rel_path"]
    assert moved.startswith("reports/2026-09-09/")
    assert _count(client, f"projects/{directory}/{moved}") >= 2


def test_trash_does_not_move_versions(client):
    """지울 때는 보관본을 옮기지 않는다 — 되돌리면 원래 자리로 오므로 거기 있어야 한다."""
    pid = client.post("/api/projects", json={"title": "지울과제"}).json()["id"]
    client.patch(f"/api/projects/{pid}", json={"body": "첫"})
    client.patch(f"/api/projects/{pid}", json={"body": "둘"})
    directory = client.get(f"/api/projects/{pid}").json()["dir_name"]
    before = _count(client, f"projects/{directory}/index.md")
    client.post(f"/api/projects/{pid}/archive")
    assert _count(client, f"projects/{directory}/index.md") == before


def _xlsx_bytes() -> bytes:
    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    sheet.append(["항목", "값"])
    sheet.append(["온도편차", 12])
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()

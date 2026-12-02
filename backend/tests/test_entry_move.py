"""진행일지를 다른 과제로 옮기기 · 다음 단계로 이어 쓰기 (TODO 390)."""
from __future__ import annotations

import io

from app.config import get_settings


def _project(client, title, predecessors=None, status="in_progress"):
    payload = {"title": title, "status": status}
    if predecessors:
        payload["predecessors"] = predecessors
    return client.post("/api/projects", json=payload).json()["id"]


def _entry(client, project_id, title="옮길 일지", body="본문 줄\n- [ ] 남은 일", date="2026-10-01"):
    return client.post(f"/api/projects/{project_id}/entries", json={"date": date, "title": title, "body": body}).json()["id"]


def test_390_move_with_attachment_trace_and_undo(client):
    one = _project(client, "1단계")
    two = _project(client, "2단계", predecessors=[one])
    entry_id = _entry(client, one)
    up = client.post(f"/api/entries/{entry_id}/attachments", files={"file": ("측정.png", io.BytesIO(b"png-bytes"), "image/png")})
    assert up.status_code in (200, 201), up.text
    client.patch(f"/api/entries/{entry_id}", json={"body": f"본문 줄\n- [ ] 남은 일\n{up.json()['markdown']}"})
    client.post(f"/api/entries/{entry_id}/memo", json={"text": "확인해 주세요"})

    targets = client.get(f"/api/projects/{one}/move-targets").json()["items"]
    assert targets[0]["id"] == two and targets[0]["relation"] == "다음 단계"

    moved = client.post(f"/api/entries/{entry_id}/move", json={"project_id": two})
    assert moved.status_code == 200, moved.text
    new_id = moved.json()["id"]
    entry = client.get(f"/api/entries/{new_id}").json()
    assert entry["project_id"] == two and "확인해 주세요" in entry["body"] and "- [ ] 남은 일" in entry["body"]
    # 첨부가 함께 가고, 링크가 산다
    files = client.get(f"/api/projects/{two}/attachments").json()["items"]
    assert any(f["orig_name"] == "측정.png" and f["entry_id"] == new_id for f in files)
    assert not [f for f in client.get(f"/api/projects/{one}/attachments").json()["items"] if f["orig_name"] == "측정.png"]
    url = next(f["url"] for f in files if f["orig_name"] == "측정.png")
    assert client.get(url).content == b"png-bytes"
    # 앞 과제에는 흔적, 남은 할 일은 뒤 과제의 것
    assert client.get(f"/api/projects/{one}").json()["moved_entries"][0]["to"] == two
    assert [t["text"] for t in client.get(f"/api/projects/{two}/tasks").json()["items"]] == ["남은 일"]
    assert client.get(f"/api/projects/{one}/entries").json() == []

    # 되돌리기 — 같은 끝점으로 원래 과제에. 흔적이 지워진다
    back = client.post(f"/api/entries/{new_id}/move", json={"project_id": one})
    assert back.status_code == 200
    assert client.get(f"/api/projects/{one}").json()["moved_entries"] == []
    assert any(f["orig_name"] == "측정.png" for f in client.get(f"/api/projects/{one}/attachments").json()["items"])
    # 같은 과제로는 400 · 없는 과제는 404
    assert client.post(f"/api/entries/{back.json()['id']}/move", json={"project_id": one}).status_code == 400
    assert client.post(f"/api/entries/{back.json()['id']}/move", json={"project_id": "1999-999"}).status_code == 404


def test_390_shared_attachment_is_copied_not_moved(client):
    one = _project(client, "공유 첨부 과제")
    two = _project(client, "받는 과제")
    first = _entry(client, one, "첫 일지")
    up = client.post(f"/api/entries/{first}/attachments", files={"file": ("공용.txt", io.BytesIO(b"shared"), "text/plain")}).json()
    client.patch(f"/api/entries/{first}", json={"body": up["markdown"]})
    second = _entry(client, one, "둘째 일지", body=up["markdown"])
    assert client.post(f"/api/entries/{second}/move", json={"project_id": two}).status_code == 200
    # 첫 일지가 여전히 쓰므로 원래 과제에도 남는다
    assert any(f["orig_name"] == "공용.txt" for f in client.get(f"/api/projects/{one}/attachments").json()["items"])
    assert any(f["orig_name"] == "공용.txt" for f in client.get(f"/api/projects/{two}/attachments").json()["items"])


def test_390_reported_entry_is_not_moved_but_can_continue(client):
    one = _project(client, "보고한 과제")
    two = _project(client, "이어 갈 과제", predecessors=[one])
    entry_id = _entry(client, one, "보고된 일지", date="2026-08-25")
    report = client.post(f"/api/projects/{one}/reports/draft", json={"report_date": "2026-09-08"}).json()
    client.post(f"/api/reports/{report['id']}/freeze")
    refused = client.post(f"/api/entries/{entry_id}/move", json={"project_id": two})
    assert refused.status_code == 409 and "이어 쓰기" in refused.json()["detail"]
    made = client.post(f"/api/entries/{entry_id}/continue", json={"project_id": two})
    assert made.status_code == 200, made.text
    copy = client.get(f"/api/entries/{made.json()['id']}").json()
    assert copy["project_id"] == two and "에서 이어짐" in copy["body"] and one in copy["body"]
    assert client.get(f"/api/entries/{entry_id}").json()["project_id"] == one   # 원문은 그대로

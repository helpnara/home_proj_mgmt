"""가정용 TODO 77 — 진행일지 도구 기록의 "까닭" → "변경사유".

사용자: "마감일을 변경하면서 사유를 넣으면 진행일지에 '까닭'으로 나오는데, 용어를 '변경사유'로 표현하자 … 전수조사해서 수정 반영하자."
정한 것: 옛 기록도 바꾼다 · 상태 변경의 "사유:" 도 "변경사유:" 로 맞춘다.
"""
from __future__ import annotations

from app.config import get_settings
from app.services import reason_words
from app.vault import markdown as md


def _logs(client, project_id):
    return client.get(f"/api/projects/{project_id}/entries").json()


def _project(client, **extra):
    return client.post("/api/projects", json={"title": "변경사유 시험", "status": "in_progress",
                                               "due_date": "2026-12-31", **extra}).json()


def test_due_change_writes_change_reason(client):
    made = _project(client)
    done = client.patch(f"/api/projects/{made['id']}", json={"due_date": "2027-01-03", "change_reason": "일정 변경",
                                                             "base_updated_at": made["updated_at"]})
    assert done.status_code == 200, done.text
    line = next(e for e in _logs(client, made["id"]) if e["title"].startswith("(마감)"))
    assert "변경사유: 일정 변경" in line["body"] and "까닭" not in line["body"]


def test_status_change_writes_change_reason(client):
    made = _project(client)
    done = client.patch(f"/api/projects/{made['id']}", json={"status": "on_hold", "hold_reason": "돈 들어올 때까지",
                                                             "base_updated_at": made["updated_at"]})
    assert done.status_code == 200, done.text
    line = next(e for e in _logs(client, made["id"]) if e["title"].startswith("(상태)"))
    assert "변경사유: 돈 들어올 때까지" in line["body"]


def _write(folder, name, title, body, tags=("상태변경",)):
    path = folder / "logs" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    md.save(path, md.MarkdownDoc({"date": "2026-12-01", "title": title, "tags": list(tags), "author": "권경락",
                                  "created_at": "2026-12-01T09:00:00+09:00", "updated_at": "2026-12-01T09:00:00+09:00"}, body))
    return path


def test_old_records_are_rewritten_once_and_only_tool_lines(client, vault_dir):
    made = _project(client)
    folder = next(p for p in (vault_dir / "projects").iterdir() if p.name.startswith(made["id"]))
    due = _write(folder, "a.md", "(마감) 2026-12-31 → 2027-01-03", "마감을(를) **2026-12-31** 에서 **2027-01-03** 로 바꿨다.\n\n까닭: 일정 변경\n")
    status = _write(folder, "b.md", "(상태) 진행중 → 보류", "상태를 바꿨다.\n\n사유: 돈 기다림\n")
    reply = _write(folder, "c.md", "(요청 답) 그대로 둠", "그대로 둔다.\n\n까닭: 아직 이르다\n")
    human = _write(folder, "d.md", "가족 회의", "까닭: 사람이 쓴 줄은 그대로\n", tags=())
    (get_settings().index_dir / reason_words.MARK_NAME).unlink(missing_ok=True)

    result = reason_words.convert_once()
    assert result["converted"] == 3 and result["failed"] == []
    assert "변경사유: 일정 변경" in md.load(due).body and "까닭" not in md.load(due).body
    assert "변경사유: 돈 기다림" in md.load(status).body
    assert "사유: 아직 이르다" in md.load(reply).body and "까닭" not in md.load(reply).body
    assert md.load(human).body.startswith("까닭: 사람이 쓴 줄은 그대로")
    assert md.load(due).meta["updated_at"] == "2026-12-01T09:00:00+09:00"      # 고친 시각은 그대로(소식에 "고침" 으로 뜨지 않는다)
    # 두 번째는 표시가 있어 훑지 않는다 — 표시가 없어도 고칠 것이 없다
    assert reason_words.convert_once()["skipped"] == "done"
    (get_settings().index_dir / reason_words.MARK_NAME).unlink()
    assert reason_words.convert_once()["converted"] == 0


def test_rewrite_only_line_heads():
    body = "본문에 까닭: 이라고 쓴 글\n까닭: 줄머리\n"
    assert reason_words.rewrite("(마감) a → b", body) == "본문에 까닭: 이라고 쓴 글\n변경사유: 줄머리\n"
    assert reason_words.rewrite("다른 제목", body) == body

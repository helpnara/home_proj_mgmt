"""두 단계 작업의 원자성 · 한 파일 때문에 멈추지 않는 색인 (검토-전수점검-2026-10-15, TODO 199 · 200 · 201 · 206).

중간에 파일이 잠겨 실패하면(윈도우에서 엑셀이 첨부를 잡고 있을 때) 다시 실행했을 때 **같은 것이 둘 생기거나
참조가 옛 번호로 남지 않아야** 한다. 실패는 재현 스크립트(docs/review/전수점검-2026-10-15/)의 모양을 그대로 쓴다.
"""
from __future__ import annotations

import threading

from app.vault import paths


def _project(client, title, **extra):
    response = client.post("/api/projects", json={"title": title, **extra})
    assert response.status_code == 201, response.text
    return response.json()


# ── 201 ③ 번호 변경이 중간에 멈춰도 참조가 남지 않는다 ────────────────────────


def test_renumber_plan_treats_old_folder_name_as_pending(client, vault_dir):
    """index.md 의 id 는 새 번호인데 폴더는 옛 번호(지난 변경이 폴더 이동에서 멈춘 자국) → 변경 대상."""
    project = _project(client, "폴더만 남은 과제")
    folder = next((vault_dir / "projects").glob(f"{project['id']}-*"))
    index_md = folder / "index.md"
    index_md.write_text(index_md.read_text(encoding="utf-8").replace(f"id: {project['id']}", "id: 2026-X-001"), encoding="utf-8")
    assert client.post("/api/reindex").status_code == 200
    plan = client.post("/api/settings/project-code/renumber/preview", json={"code": "X"}).json()
    assert [(item["id"], item["new_id"], item["folder_only"]) for item in plan["changes"]] == [("2026-X-001", "2026-X-001", True)]
    client.post("/api/settings/project-code/renumber", json={"code": "X"})
    assert sorted(path.name for path in (vault_dir / "projects").iterdir()) == ["2026-X-001-폴더만-남은-과제"]


# ── 201 ④ 되돌리기가 423 뒤 다시 눌러도 접수는 하나 ──────────────────────────


# ── 199 ⑪ 사전점검 값 하나가 재색인을 멈추지 않는다 ───────────────────────────


# ── 201 ㉑ 승격이 과제를 만든 뒤 실패해도 과제가 둘 되지 않는다 ───────────────


# ── 200 ⑩ 접수의 파일 오류는 507 + 영문 errno 가 아니다 ─────────────────────


# ── 206 ㉚ 쓰기 잠금은 영원히 기다리지 않는다 ────────────────────────────────


def test_write_lock_times_out_with_503(client, monkeypatch):
    from app import deps

    monkeypatch.setattr(deps, "WRITE_LOCK_TIMEOUT", 0.2)
    assert deps._write_lock.acquire(timeout=1)
    try:
        response = client.post("/api/projects", json={"title": "기다리다 지침"})
    finally:
        deps._write_lock.release()
    assert response.status_code == 503
    assert "다른 저장이 끝나기를" in response.json()["detail"]
    assert client.post("/api/projects", json={"title": "이제 된다"}).status_code == 201


# ── 206 ㉕ 이전 버전 보관 실패는 삼키되 점검에 남는다 ──────────────────────────


def test_version_keep_failure_is_recorded_once_and_shown(client, monkeypatch):
    from app.vault import versions

    monkeypatch.setattr(versions, "KEEP_FAILURES", {})

    def too_long(bucket):
        raise OSError(36, "File name too long")

    monkeypatch.setattr(versions, "_free_name", too_long)
    project = _project(client, "긴 경로 과제")
    assert client.patch(f"/api/projects/{project['id']}", json={"status": "done"}).status_code == 200  # 저장은 된다
    assert client.patch(f"/api/projects/{project['id']}", json={"status": "in_progress"}).status_code == 200
    failures = client.get("/api/settings").json()["version_keep_failures"]
    assert len(failures) == 1 and failures[0]["path"].endswith("index.md") and "경로가 너무 깁니다" in failures[0]["reason"]
    assert client.get("/api/health").json()["version_keep_failures"] == failures

"""가정용 TODO 35 S2 · S3 — 백업을 끝까지 읽어 확인 · 되살릴 수 있는지 점검 · 둘째 위치."""
from __future__ import annotations

import zipfile
from datetime import datetime, timedelta

from app.services import backup


def make(client, title="보일러 점검"):
    response = client.post("/api/projects", json={"title": title, "status": "in_progress"})
    assert response.status_code == 201, response.text
    return response.json()


def folders(client, tmp_path, second=True):
    first = tmp_path / "백업"
    first.mkdir()
    assert client.put("/api/settings", json={"backup_dir": str(first)}).status_code == 200
    other = tmp_path / "외장"
    if second:
        other.mkdir()
        response = client.put("/api/settings", json={"backup_dir2": str(other)})
        assert response.status_code == 200, response.text
    return first, other


def test_a_fresh_backup_is_read_back_to_the_end(client, tmp_path):
    make(client)
    first, _ = folders(client, tmp_path, second=False)
    result = client.post("/api/settings/backup/run").json()
    assert result["verified"] is True and result["second"] is None
    status = client.get("/api/settings/backup/status").json()
    assert status["last"]["verified"] is True
    assert status["second"] is None


def test_a_broken_zip_is_caught_even_when_the_listing_is_fine(tmp_path):
    """목차는 멀쩡하고 본문만 깨진 zip — 수만 세면 통과한다. 끝까지 읽어야 잡힌다."""
    path = tmp_path / "깨진.zip"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("일/2026-001/index.md", "개요 " * 2000)
        archive.writestr("일/2026-001/진행일지.md", "기록 " * 2000)
    raw = bytearray(path.read_bytes())
    raw[60] ^= 0xFF  # 첫 파일의 압축된 본문 한 바이트
    path.write_bytes(bytes(raw))
    with zipfile.ZipFile(path) as archive:
        assert len(archive.namelist()) == 2  # 목차는 그대로다
    try:
        backup._verify_zip(path, 2)
    except OSError as exc:
        assert "읽을 수 없습니다" in str(exc)
    else:
        raise AssertionError("깨진 zip 이 통과했다")


def test_the_copy_lands_in_the_second_place_with_the_same_rule(client, tmp_path):
    make(client)
    first, other = folders(client, tmp_path)
    result = client.post("/api/settings/backup/run").json()
    assert result["second"]["ok"] is True and result["second"]["file"] == result["file"]
    copied = other / result["file"]
    assert copied.exists() and copied.stat().st_size == (first / result["file"]).stat().st_size
    assert not list(other.glob("*.part"))
    status = client.get("/api/settings/backup/status").json()
    assert status["second"]["count"] == 1 and status["second"]["reachable"] is True and status["second"]["last"]["ok"] is True


def test_a_missing_second_place_does_not_fail_the_backup(client, tmp_path):
    make(client)
    first, other = folders(client, tmp_path)
    other.rmdir()
    response = client.post("/api/settings/backup/run")
    assert response.status_code == 200, response.text
    result = response.json()
    assert (first / result["file"]).exists()
    assert result["second"]["ok"] is False and "찾을 수 없습니다" in result["second"]["error"]
    status = client.get("/api/settings/backup/status").json()
    assert status["last"]["ok"] is True
    assert status["second"]["reachable"] is False and status["second"]["last"]["ok"] is False


def test_the_second_place_cannot_be_the_first(client, tmp_path):
    first, _ = folders(client, tmp_path, second=False)
    response = client.put("/api/settings", json={"backup_dir2": str(first)})
    assert response.status_code == 400 and "첫째와 같은" in response.json()["detail"]
    # 비우면 끈다
    assert client.put("/api/settings", json={"backup_dir2": ""}).status_code == 200


def test_same_disk_is_told(client, tmp_path, vault_dir):
    # 시험 폴더는 데이터 폴더와 같은 디스크다 — 경고가 서야 한다
    folders(client, tmp_path)
    assert backup.same_disk(tmp_path, vault_dir) is True
    status = client.get("/api/settings/backup/status").json()
    assert status["same_disk"] is True and status["second"]["same_disk"] is True
    assert backup.same_disk(tmp_path / "없는 폴더", vault_dir) is False


def test_checking_the_latest_backup(client, tmp_path):
    make(client, "자동차 정기검사")
    first, _ = folders(client, tmp_path, second=False)
    # 파일이 없을 때 — 그 사실이 결과다
    empty = client.post("/api/settings/backup/check").json()
    assert empty["ok"] is False and "없습니다" in empty["message"]
    name = client.post("/api/settings/backup/run").json()["file"]
    good = client.post("/api/settings/backup/check").json()
    assert good["ok"] is True and good["file"] == name and good["docs"] >= 1 and good["files"] >= good["docs"]
    assert client.get("/api/settings/backup/status").json()["check"]["ok"] is True
    # 백업을 새로 해도 점검 기록은 남는다
    client.post("/api/settings/backup/run")
    assert client.get("/api/settings/backup/status").json()["check"]["ok"] is True

    # 가장 새 파일이 깨지면 점검이 알린다
    newest = sorted(first.glob("*.zip"))[-1]
    raw = bytearray(newest.read_bytes())
    raw[len(raw) // 3] ^= 0xFF
    newest.write_bytes(bytes(raw))
    bad = client.post("/api/settings/backup/check").json()
    assert bad["ok"] is False and bad["message"]


def test_the_monthly_check_is_due_after_thirty_days(client, tmp_path):
    make(client)
    folders(client, tmp_path, second=False)
    assert backup.check_due() is False  # 파일이 없으면 점검할 것도 없다
    client.post("/api/settings/backup/run")
    assert backup.check_due() is True   # 한 번도 안 했다
    client.post("/api/settings/backup/check")
    assert backup.check_due() is False
    assert backup.check_due(datetime.now() + timedelta(days=29)) is False
    assert backup.check_due(datetime.now() + timedelta(days=31)) is True

"""가정용 TODO 35 S1 — PC 를 켜면 함께 켜기: 시작프로그램 폴더의 실행 파일 하나."""
from __future__ import annotations

from pathlib import Path

import pytest

from app.services import autostart


@pytest.fixture
def windows(tmp_path, monkeypatch):
    """윈도우 서버 PC 에서 run.bat --share 로 켠 것처럼."""
    folder = tmp_path / "Startup"
    folder.mkdir()
    monkeypatch.setenv("MD_MGMT_STARTUP_DIR", str(folder))
    monkeypatch.setattr(autostart, "is_windows", lambda: True)
    monkeypatch.setattr(autostart.sys, "argv", ["run.py", "--share", "--no-browser"])
    return folder


def test_not_offered_outside_windows(client, monkeypatch):
    monkeypatch.setattr(autostart, "is_windows", lambda: False)
    body = client.get("/api/settings/autostart").json()
    assert body["supported"] is False and body["windows"] is False and body["enabled"] is False
    response = client.post("/api/settings/autostart", json={"enabled": True})
    assert response.status_code == 400 and "윈도우" in response.json()["detail"]


def test_not_offered_when_not_started_by_run_bat(client, windows, monkeypatch):
    monkeypatch.setattr(autostart.sys, "argv", ["uvicorn", "app.main:app"])
    body = client.get("/api/settings/autostart").json()
    assert body["supported"] is False and "run.bat" in body["reason"]


def test_turning_on_writes_one_file_and_off_removes_it(client, windows):
    assert client.get("/api/settings/autostart").json() == {
        "supported": True, "windows": True, "enabled": False, "path": str(windows / autostart.FILE_NAME),
        "folder": str(windows), "args": ["--share"],
    }
    body = client.post("/api/settings/autostart", json={"enabled": True}).json()
    assert body["enabled"] is True and body["stale"] is False
    assert [p.name for p in windows.iterdir()] == [autostart.FILE_NAME]      # 임시 파일이 남지 않는다
    text = (windows / autostart.FILE_NAME).read_bytes().decode("utf-8")
    lines = text.split("\r\n")
    assert lines[0] == "@echo off"
    assert f'cd /d "{autostart.REPO_ROOT}"' in lines
    assert 'if not exist "run.bat" exit /b 0' in lines                       # 폴더를 옮기면 조용히 끝난다
    # 지금 켠 옵션 그대로, 브라우저는 열지 않고, 창은 작게
    assert 'start "Slow Family" /min cmd /c run.bat --share --no-browser' in lines
    assert all(ord(ch) < 128 for line in lines if not line.startswith("cd /d") for ch in line)   # 설명은 영문만

    body = client.post("/api/settings/autostart", json={"enabled": False}).json()
    assert body["enabled"] is False and list(windows.iterdir()) == []
    # 이미 꺼져 있어도 끄기는 탈이 없다
    assert client.post("/api/settings/autostart", json={"enabled": False}).status_code == 200


def test_stale_when_started_with_other_options(client, windows, monkeypatch):
    client.post("/api/settings/autostart", json={"enabled": True})
    monkeypatch.setattr(autostart.sys, "argv", ["run.py", "--share", "--port", "8010"])
    body = client.get("/api/settings/autostart").json()
    assert body["enabled"] is True and body["stale"] is True and body["args"] == ["--share", "--port", "8010"]
    # 다시 켜면 지금 옵션으로 맞춰진다
    body = client.post("/api/settings/autostart", json={"enabled": True}).json()
    assert body["stale"] is False
    assert "run.bat --share --port 8010 --no-browser" in (windows / autostart.FILE_NAME).read_text(encoding="utf-8")


def test_script_quotes_spaces_and_percent_and_refuses_shell_characters():
    text = autostart.script(Path("/앱/느린 가족 100%"), ["--vault", "D:\\내 자료", "--no-browser"])
    assert 'cd /d "/앱/느린 가족 100%%"' in text
    assert 'run.bat --vault "D:\\내 자료" --no-browser' in text
    with pytest.raises(autostart.AutostartError):
        autostart.script(Path("/앱"), ["--vault", 'D:\\a" & del x'])
    with pytest.raises(autostart.AutostartError):
        autostart.script(Path("/앱/a&b"), [])


def test_rollback_and_no_browser_are_not_carried_over():
    assert autostart.launch_args(["--rollback", "--share", "--no-browser"]) == ["--share", "--no-browser"]


def test_only_the_server_pc_may_change_it(client, windows, monkeypatch):
    from app import who
    from app.api import settings as api

    # 다른 PC 에서 로그인한 관리자 — 설정은 다루지만 서버 PC 는 아니다
    monkeypatch.setattr(api.who if hasattr(api, "who") else who, "of", lambda request: who.User(role=who.LEADER, name="엄마"))
    assert client.get("/api/settings/autostart").status_code == 403
    assert client.post("/api/settings/autostart", json={"enabled": True}).status_code == 403
    assert list(windows.iterdir()) == []

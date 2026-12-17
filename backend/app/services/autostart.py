"""PC 를 켜면 함께 켜기 (가정용 TODO 35 S1).

서버 PC 를 켠 뒤 `run.bat` 을 손으로 켜야 했다 — 잊으면 가족이 다른 기기에서 열 수 없다.
윈도우 **시작프로그램 폴더**(로그인하면 그 안의 것을 켜 준다)에 작은 실행 파일 하나를 두고, 끌 때는 그 파일을 지운다.

- 레지스트리 · 예약 작업은 건드리지 않는다 — 파일 하나라 지우기 쉽고 관리자 권한이 필요 없다.
  작업 관리자 › 시작 앱에서도 그 이름으로 보이고 거기서 꺼도 된다.
- 지금 켠 옵션(`--share` · `--port` · `--vault`) 그대로 켠다. 브라우저는 열지 않고 창은 작게(최소화) 뜬다.
- 프로그램 폴더를 옮기거나 지우면 그 파일은 아무 일도 하지 않고 끝난다(`if not exist`).
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

from ..config import REPO_ROOT

FILE_NAME = "SlowFamily-autostart.cmd"
# 다시 켤 때마다 붙는 것 · 한 번만 쓰는 것은 싣지 않는다
SKIP_ARGS = {"--no-browser", "--rollback"}
# 명령 파일 안에서 뜻이 달라지는 글자 — 이런 옵션으로 켠 서버는 등록하지 않는다(경로에 올 일이 거의 없다)
UNSAFE = set('"&|<>^!\r\n')


class AutostartError(Exception):
    """등록 · 해제를 못 했다 — 사용자에게 그대로 보여 줄 말."""


def is_windows() -> bool:
    return os.name == "nt"


def startup_dir() -> Path | None:
    """윈도우 시작프로그램 폴더. 없으면 None."""
    override = os.environ.get("MD_MGMT_STARTUP_DIR")    # 시험 · 특수한 PC
    if override:
        return Path(override)
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return None
    return Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"


def launched_by_run() -> bool:
    """`run.bat`(run.py)로 켜졌나 — 아니면 어떤 옵션으로 다시 켜야 할지 모른다."""
    return Path(sys.argv[0]).name == "run.py"


def launch_args(argv: list[str] | None = None) -> list[str]:
    """지금 켠 옵션에서 다시 켤 때 쓸 것만. 브라우저는 열지 않는다."""
    given = list(sys.argv[1:] if argv is None else argv)
    return [a for a in given if a not in SKIP_ARGS] + ["--no-browser"]


def _quote(arg: str) -> str:
    if UNSAFE & set(arg):
        raise AutostartError(f"지금 켠 옵션에 명령 파일에 적을 수 없는 글자가 있습니다: {arg}")
    text = arg.replace("%", "%%")      # 명령 파일에서 % 는 변수 표시
    return f'"{text}"' if (" " in text or "\t" in text or not text) else text


def script(root: Path, args: list[str]) -> str:
    """시작프로그램 폴더에 둘 명령 파일의 내용. 설명은 영문만 — 명령 창의 글자 표(코드 페이지)를 타지 않게."""
    folder = str(root)
    if UNSAFE & set(folder):
        raise AutostartError(f"프로그램 폴더 경로에 명령 파일에 적을 수 없는 글자가 있습니다: {folder}")
    folder = folder.replace("%", "%%")
    line = " ".join(["run.bat", *[_quote(a) for a in args]])
    return "\r\n".join([
        "@echo off",
        "rem Slow Family (home_proj_mgmt) - start with this PC.",
        "rem Made by Settings > Backup > Start with this PC. Turn it off there, or delete this file.",
        f'cd /d "{folder}"',
        'if not exist "run.bat" exit /b 0',
        f'start "Slow Family" /min cmd /c {line}',
        "",
    ])


def _encode(text: str) -> bytes:
    """명령 창이 읽는 글자 표(OEM)로. 한글 윈도우면 한글 경로도 그대로 읽힌다."""
    try:
        return text.encode("oem")
    except LookupError:                 # 윈도우가 아닌 곳(시험)
        return text.encode("utf-8")
    except UnicodeEncodeError as error:
        raise AutostartError(
            "프로그램 폴더 경로에 이 PC 의 명령 창이 읽지 못하는 글자가 있습니다 — "
            "폴더를 영문 · 숫자 · 한글 이름의 자리로 옮긴 뒤 다시 켜 주세요."
        ) from error


def _decode(raw: bytes) -> str:
    for encoding in ("oem", "utf-8"):
        try:
            return raw.decode(encoding)
        except (LookupError, UnicodeDecodeError):
            continue
    return raw.decode("utf-8", errors="replace")


def status() -> dict:
    """화면에 보여 줄 지금 상태."""
    folder = startup_dir() if is_windows() else None
    if not is_windows():
        # windows 가 거짓이면 화면은 칸을 아예 숨긴다
        return {"supported": False, "windows": False, "reason": "윈도우 PC 에서만 됩니다.", "enabled": False}
    if folder is None or not folder.is_dir():
        return {"supported": False, "windows": True, "reason": "이 PC 에서 시작프로그램 폴더를 찾지 못했습니다.", "enabled": False}
    if not launched_by_run():
        return {"supported": False, "windows": True, "reason": "run.bat 으로 켠 서버에서만 됩니다.", "enabled": False}
    path = folder / FILE_NAME
    enabled = path.is_file()
    result: dict = {
        "supported": True, "windows": True, "enabled": enabled, "path": str(path), "folder": str(folder),
        "args": [a for a in launch_args() if a != "--no-browser"],
    }
    if enabled:
        try:
            current = _decode(path.read_bytes())
            # 폴더를 옮겼거나 옵션(공유 · 포트)을 바꿔 켰으면 적힌 것이 지금과 다르다 — 다시 켜면 맞춰진다
            result["stale"] = current != script(REPO_ROOT, launch_args())
        except (OSError, AutostartError):
            result["stale"] = True
    return result


def set_enabled(enabled: bool) -> dict:
    current = status()
    if not current["supported"]:
        raise AutostartError(current["reason"])
    path = Path(current["path"])
    try:
        if enabled:
            data = _encode(script(REPO_ROOT, launch_args()))
            temp = path.with_name(path.name + ".part")
            temp.write_bytes(data)
            os.replace(temp, path)
        elif path.exists():
            path.unlink()
    except OSError as error:
        raise AutostartError(f"시작프로그램 폴더에 쓰지 못했습니다: {error}") from error
    return status()

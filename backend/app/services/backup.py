"""자동 백업 — 바깥쪽 안전망.

이전 버전 보관(`.versions`)은 **잘못 고쳤을 때**를 막아 준다. 그런데 그것도 vault 안에
있어서, **PC가 고장 나거나 폴더가 통째로 사라지면 함께 없어진다.** 그래서 vault 밖으로
한 벌을 내보내는 길이 따로 있어야 한다.

방식은 단순하게 잡았다 (2026-09-04 사용자 결정) — **백업 폴더를 설정에 정해 두면
그리로 zip 을 떨어뜨린다.** 그 폴더를 네트워크 드라이브나 외장 디스크로 잡으면
곧바로 "다른 곳에 한 벌"이 된다.

마지막 백업 시각은 따로 적지 않고 **폴더에 있는 파일에서 읽는다.** 상태 파일을 따로
두면 그것과 실제가 어긋날 수 있고, 백업은 파일이 있느냐가 전부이기 때문이다.
다만 **실패**는 파일이 안 생기므로 그것만 기록한다.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, NamedTuple

from ..config import get_settings
from ..vault.paths import write_text_atomic

PREFIX = "과제이력-백업-"
STAMP = "%Y%m%d-%H%M"
STATE_FILE = "backup-state.json"
# 화면에 세우는 줄 수. 나머지는 접어 둔다 (TODO 119).
RECENT_LIMIT = 5
# 쓰는 중인 백업의 꼬리표 (TODO 202 ⑤). 다 쓴 뒤에만 `.zip` 으로 이름을 바꾼다 — 디스크가 차거나
# 네트워크가 끊겨 중간에 멈추면 잘린 zip 이 `.zip` 이름으로 남아, `due()` 가 24시간 다시 안 하고
# 회전이 멀쩡한 옛 백업을 밀어냈다.
PART_SUFFIX = ".part"
# 수동 백업(설정 화면)과 자동 백업이 겹치지 않게 (TODO 202).
_run_lock = threading.Lock()
_state_lock = threading.Lock()   # 가정용 TODO 41 — 내려받은 날 적기(읽고 고쳐 쓰기)


class Keep(NamedTuple):
    """몇 벌을 남기나 — 일 · 주 · 월 (TODO 119)."""

    daily: int
    weekly: int
    monthly: int

    @property
    def total(self) -> int:
        return self.daily + self.weekly + self.monthly


class BackupError(Exception):
    """백업할 수 없는 이유 — 그대로 화면에 보여 준다."""


def validate_dir(raw: str) -> str:
    """백업 폴더를 검사한다. 비우면 자동 백업을 끈다는 뜻이다."""
    raw = (raw or "").strip()
    if not raw:
        return ""
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise BackupError("백업 폴더는 전체 경로로 적어 주세요. (예: D:\\백업\\과제이력)")
    if not path.exists():
        raise BackupError(f"그런 폴더가 없습니다: {path}")
    if not path.is_dir():
        raise BackupError("폴더가 아니라 파일을 가리키고 있습니다.")

    # vault 안에 백업하면 백업이 다음 백업에 담겨 눈덩이처럼 커진다.
    vault = get_settings().vault_dir.resolve()
    resolved = path.resolve()
    if resolved == vault or vault in resolved.parents:
        raise BackupError(
            "백업 폴더를 데이터 폴더 안에 둘 수 없습니다. "
            "백업이 다음 백업에 담겨 계속 커집니다. 다른 디스크나 공유 폴더를 지정해 주세요."
        )
    try:
        probe = resolved / ".백업쓰기확인"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
    except OSError as exc:
        raise BackupError(f"그 폴더에 쓸 수 없습니다: {exc}") from exc
    return str(resolved)


def validate_dir2(raw: str, first: str) -> str:
    """가정용 TODO 35 S3 — 둘째 백업 위치. 검사는 첫째와 같고, **첫째와 같은 폴더면 안 된다**(같은 파일을 두 번 쓸 뿐이다)."""
    resolved = validate_dir(raw)
    if resolved and first and Path(resolved) == Path(first).expanduser().resolve():
        raise BackupError("둘째 백업 위치가 첫째와 같은 폴더입니다. 다른 디스크(외장 디스크 · 동기화 폴더)를 지정해 주세요.")
    return resolved


def same_disk(a: str | Path, b: str | Path) -> bool:
    """두 폴더가 같은 디스크(볼륨)에 있나 — 그러면 그 디스크가 고장 날 때 원본과 백업이 함께 사라진다.
    윈도우는 드라이브 글자(`D:`) · 공유 이름으로, 그 밖은 장치 번호로 본다. 알 수 없으면 False(괜한 경고를 하지 않는다)."""
    try:
        left, right = Path(a).resolve(), Path(b).resolve()
        if os.name == "nt":
            return bool(left.anchor) and left.anchor.lower() == right.anchor.lower()
        return os.stat(left).st_dev == os.stat(right).st_dev
    except OSError:
        return False


def _state_path() -> Path:
    return get_settings().logs_dir / STATE_FILE


def _read_state() -> dict[str, Any]:
    try:
        return json.loads(_state_path().read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


CARRIED_KEYS = ("downloaded_at", "hosted_since")   # 가정용 TODO 41 — 백업 결과를 새로 적어도 남아야 하는 것


def _write_state(data: dict[str, Any]) -> None:
    previous = _read_state()
    for key in CARRIED_KEYS:   # 백업이 성공 · 실패할 때마다 "서버 밖으로 내려받은 날"이 지워지면 알림이 틀린다
        if key not in data and previous.get(key):
            data = {**data, key: previous[key]}
    path = _state_path()
    tmp = path.with_name(path.name + ".tmp")
    try:
        get_settings().logs_dir.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)  # TODO 202 — 쓰다 멈춰도 지난 기록은 남는다
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def read_state_text() -> str | None:
    """되살리기가 맞바꾸기 전에 지금 기록을 그대로 들고 있게 (TODO 289)."""
    try:
        return _state_path().read_text(encoding="utf-8")
    except OSError:
        return None


def write_state_text(text: str | None) -> None:
    if text is None:
        return
    try:
        get_settings().logs_dir.mkdir(parents=True, exist_ok=True)
        write_text_atomic(_state_path(), text)  # 356
    except OSError:
        pass


def _last(state: dict[str, Any], files: list[Path]) -> dict[str, Any] | None:
    """마지막 백업 — 기록과 백업 폴더의 마지막 zip 중 늦은 쪽 (TODO 289). 자동 백업이 때를 보는 기준(`due`)과 같게.

    기록이 실패이고 마지막 zip 보다 늦으면 실패를 그대로 보인다(고쳐야 할 일). 기록이 없거나 zip 보다 이르면 zip 시각을 성공으로.
    """
    newest = None
    if files:
        try:
            newest = datetime.fromtimestamp(files[-1].stat().st_mtime)
        except OSError:
            newest = None
    try:
        at = datetime.fromisoformat(str(state.get("at"))) if state.get("at") else None
    except ValueError:
        at = None
    if (state.get("ok") and at is not None and any(path.name == state.get("file") for path in files)
            and (newest is None or newest <= at + timedelta(seconds=2))):
        return state   # 336 — 그 기록이 가장 새 백업이면 기록 그대로(빠진 파일 수 등이 함께 간다)
    if newest and (at is None or newest > at):
        return {"at": newest.isoformat(timespec="seconds"), "ok": True, "reason": "file", "file": files[-1].name}
    return state if state.get("at") else None   # 가정용 TODO 41 — 내려받은 날만 적힌 기록은 "마지막 백업"이 아니다


def _fail(reason: str, message: str) -> None:
    _write_state({"at": datetime.now().isoformat(timespec="seconds"), "ok": False,
                  "reason": reason, "error": message})


def _files(directory: Path) -> list[Path]:
    """이 도구가 만든 백업만. 폴더에 다른 파일이 있어도 건드리지 않는다.

    **다 쓴 `.zip` 만** 센다 — 쓰는 중이거나 쓰다 멈춘 `.zip.part` 는 백업이 아니다 (TODO 202 ⑤).
    """
    if not directory.is_dir():
        return []
    return sorted(
        (item for item in directory.glob(f"{PREFIX}*.zip")
         if item.is_file() and item.name.endswith(".zip")),
        key=lambda item: item.name,
    )


# ── 가정용 TODO 41 — 인터넷 서버 모드의 자동 백업 ──────────────────────────────────────────────────
# 백업 자리는 **고정**이다(서버 디스크 안, 데이터 폴더 옆) — 집 PC 에서 옮겨 온 설정의 `D:\\백업` 같은 경로는 거기 없다.
# 벌 수도 고정(하루 한 벌 · 3벌) — 서버 디스크는 작고(1GB 부터) 설정의 보관 개수 칸은 서버 PC 의 것이라 고칠 사람이 없다.
# 디스크가 통째로 사라지는 사고는 서버 쪽의 디스크 스냅샷과 **서버 밖으로 내려받기**(30일마다 알림)가 막는다.
HOSTED_KEEP = 3
HOSTED_EVERY_HOURS = 24
DOWNLOAD_REMIND_DAYS = 30
DOWNLOAD_FIRST_DAYS = 7      # 한 번도 내려받지 않았으면 옮긴 지 7일 뒤부터 알린다


def hosted_dir() -> str:
    """인터넷 서버 모드의 백업 폴더 — `MD_MGMT_BACKUP_DIR` 이 없으면 데이터 폴더 옆 `backups`. 없으면 만든다."""
    raw = os.environ.get("MD_MGMT_BACKUP_DIR", "").strip()
    path = Path(raw).expanduser() if raw else get_settings().vault_dir.resolve().parent / "backups"
    try:
        path.mkdir(parents=True, exist_ok=True)
    except OSError:
        return ""
    return str(path.resolve())


def _hosted() -> bool:
    from .. import share

    return share.hosted()


def note_download(now: datetime | None = None) -> None:
    """전체 백업을 내려받았다 — 서버 밖에 한 벌이 생긴 날을 적어 둔다(30일 알림의 기준)."""
    with _state_lock:
        state = _read_state()
        state["downloaded_at"] = (now or datetime.now()).isoformat(timespec="seconds")
        state.setdefault("hosted_since", state["downloaded_at"])
        _write_state(state)


def download_status(now: datetime | None = None) -> dict[str, Any]:
    """서버 밖 백업 — 마지막으로 내려받은 날 · 며칠 지났나 · 알릴 때인가. 인터넷 서버 모드에서만 뜻이 있다."""
    now = now or datetime.now()
    state = _read_state()
    if not state.get("hosted_since"):
        with _state_lock:
            state = _read_state()
            state.setdefault("hosted_since", now.isoformat(timespec="seconds"))
            _write_state(state)

    def days_since(key: str) -> int | None:
        try:
            return max(0, (now - datetime.fromisoformat(str(state.get(key)))).days)
        except (TypeError, ValueError):
            return None

    last = days_since("downloaded_at")
    since = days_since("hosted_since") or 0
    due = last >= DOWNLOAD_REMIND_DAYS if last is not None else since >= DOWNLOAD_FIRST_DAYS
    return {"downloaded_at": state.get("downloaded_at") or None, "days": last, "due": due, "remind_days": DOWNLOAD_REMIND_DAYS}


def _settings_values() -> tuple[str, Keep, int]:
    from . import settings as settings_service

    if _hosted():
        return hosted_dir(), Keep(daily=HOSTED_KEEP, weekly=0, monthly=0), HOSTED_EVERY_HOURS
    data = settings_service.load()
    return (
        str(data.get("backup_dir") or "").strip(),
        Keep(
            daily=max(1, int(data.get("backup_keep") or 7)),
            weekly=max(0, int(data.get("backup_keep_weekly") or 0)),
            monthly=max(0, int(data.get("backup_keep_monthly") or 0)),
        ),
        int(data.get("backup_every_hours") or 24),
    )


def _second_dir() -> str:
    from . import settings as settings_service

    if _hosted():
        return ""   # 둘째 위치는 "다른 디스크" 라는 뜻인데 서버에는 디스크가 하나다 — 서버 밖 내려받기가 그 몫
    return str(settings_service.load().get("backup_dir2") or "").strip()


def _stamp_of(path: Path) -> datetime | None:
    """파일 이름에 박힌 시각. 이름이 곧 시각이라 파일 시각보다 믿을 만하다."""
    text = path.name[len(PREFIX):].split(".")[0]
    try:
        return datetime.strptime(text[: len(("20260916-1230"))], STAMP)
    except ValueError:
        return None


def keep_set(files: list[Path], keep: Keep) -> set[Path]:
    """남길 파일을 고른다 — 일 · 주 · 월 세 층 (TODO 119).

    **하루에 한 벌**만 후보로 삼는다. 같은 날 여러 번 백업하면 그날의 마지막 것만 남는다 —
    "하루 한 벌" 이라야 개수를 정리 기간을 셀 수 있고, 손으로 여러 번 돌린 날이 주·월 자리를
    차지해 오래된 백업을 밀어내는 일도 없다.

    그다음 최근 것부터 층을 채운다 — 일 `daily` 벌, 그 앞은 주마다 한 벌 `weekly` 주,
    그 앞은 달마다 한 벌 `monthly` 달.

    이름을 읽지 못하는 파일(사람이 손으로 바꾼 것 등)은 **건드리지 않는다.**
    지우는 쪽이 조심스러워야 한다.
    """
    keeping: set[Path] = set()
    candidates: list[tuple[datetime, Path]] = []
    seen_day: set[str] = set()

    for path in reversed(files):  # 최근 것부터
        when = _stamp_of(path)
        if when is None:
            keeping.add(path)  # 우리가 만든 이름이 아니다 — 판단하지 않는다
            continue
        day = when.date().isoformat()
        if day in seen_day:
            continue  # 같은 날 더 이른 백업
        seen_day.add(day)
        candidates.append((when, path))

    seen_week: set[tuple[int, int]] = set()
    seen_month: set[tuple[int, int]] = set()
    daily_left = keep.daily
    for when, path in candidates:
        if daily_left > 0:
            daily_left -= 1
            keeping.add(path)
            continue
        week = when.isocalendar()[:2]
        if len(seen_week) < keep.weekly and week not in seen_week:
            seen_week.add(week)
            keeping.add(path)
            continue
        month = (when.year, when.month)
        if len(seen_month) < keep.monthly and month not in seen_month:
            seen_month.add(month)
            keeping.add(path)
    return keeping


def _skip_assets() -> bool:
    """설정의 「첨부 제외 백업」 (TODO 197 ③). 켜면 자동 · 수동 백업이 `assets/` 를 뺀다."""
    from . import settings as settings_service

    try:
        return bool(settings_service.load().get("backup_skip_assets", False))
    except Exception:  # 설정을 못 읽어도 백업은 한다 — 통째로가 안전한 쪽이다
        return False


def run(conn: sqlite3.Connection, reason: str = "manual") -> dict[str, Any]:
    """지금 한 벌 내보낸다."""
    with _run_lock:
        return _run_locked(reason)


def _run_locked(reason: str) -> dict[str, Any]:
    from . import running
    from .export import write_backup_all

    directory, keep, _ = _settings_values()
    if not directory:
        raise BackupError("백업 폴더가 정해져 있지 않습니다. 설정에서 먼저 지정해 주세요.")
    target_dir = Path(directory)
    if not target_dir.is_dir():
        message = f"백업 폴더를 찾을 수 없습니다: {directory}"
        _fail(reason, message)
        raise BackupError(message)

    # 지난번에 쓰다 멈춘 조각은 치운다 — 잠금 안이라 지금 쓰는 것은 없다 (TODO 202 ⑤)
    for stale in target_dir.glob(f"{PREFIX}*.zip{PART_SUFFIX}"):
        try:
            stale.unlink()
        except OSError:
            pass

    skip_assets = _skip_assets()
    target = target_dir / f"{PREFIX}{datetime.now().strftime(STAMP)}.zip"
    counter = 2
    while target.exists():
        target = target_dir / f"{PREFIX}{datetime.now().strftime(STAMP)}-{counter}.zip"
        counter += 1
    part = target.with_name(target.name + PART_SUFFIX)

    # `.part` 에 흘려 쓰고(메모리에 올리지 않는다 — TODO 202 ⑬) 다 쓴 뒤에만 `.zip` 으로 바꾼다 (⑤).
    # 어떤 예외든(MemoryError 포함) 조각을 지우고 실패를 기록한다 — 설정 화면이 그것을 보여 준다.
    stats: dict[str, int] = {}
    try:
        write_backup_all(part, assets=not skip_assets, progress=running.phase("zip 만들기"), stats=stats)  # 화면 진행(TODO 268)
        if stats.get("skipped"):
            # 336 — 백업하는 동안 옮겨진 파일(번호 바꾸기 · 되살리기)이 빠졌다. 한 번 더 훑어 다시 쓴다
            _discard(part)
            stats = {}
            write_backup_all(part, assets=not skip_assets, progress=running.phase("zip 다시 만들기"), stats=stats)
        _verify_zip(part, stats.get("files", 0), progress=running.phase("백업 확인"))
        os.replace(part, target)
    except Exception as exc:
        _discard(part)
        if isinstance(exc, OSError):
            message = f"백업을 쓰지 못했습니다: {exc}"
        else:
            message = f"백업을 만들지 못했습니다 ({type(exc).__name__}): {exc}".rstrip(": ")
        _fail(reason, message)
        raise BackupError(message) from exc
    except BaseException:
        _discard(part)
        raise
    size = target.stat().st_size

    # 층을 나눠 남기고 나머지를 버린다 (TODO 119).
    files = _files(target_dir)
    keeping = keep_set(files, keep)
    for stale in files:
        if stale not in keeping:
            stale.unlink(missing_ok=True)

    state: dict[str, Any] = {"at": datetime.now().isoformat(timespec="seconds"), "ok": True,
                             "reason": reason, "file": target.name, "bytes": size,
                             # S2 — 쓴 zip 을 끝까지 다시 읽어(CRC) 확인했다
                             "verified": True}
    # S3 — 둘째 위치에 한 벌 더. 실패해도 첫째 백업은 성공이다 — 무엇이 안 됐는지만 남긴다
    second = _copy_to_second(target, keep, progress=running.phase("둘째 위치에 복사"))
    if second:
        state["second"] = second
    # S2 — 되살릴 수 있는지 점검한 기록은 백업을 새로 해도 남긴다
    previous = _read_state()
    if isinstance(previous.get("check"), dict):
        state["check"] = previous["check"]
    if skip_assets:
        state["skip_assets"] = True
    if stats.get("skipped"):
        # 336 — 다시 써도 빠진 것이 있으면 "성공" 만 남기지 않고 몇 개인지 남긴다(설정 화면이 보인다)
        state["skipped"] = stats["skipped"]
    _write_state(state)
    return {"file": target.name, "bytes": size, "directory": str(target_dir), "skip_assets": skip_assets,
            "skipped": stats.get("skipped", 0), "verified": True, "second": second}


def _copy_to_second(source: Path, keep: Keep, progress=None) -> dict[str, Any] | None:
    """S3 — 방금 만든 백업을 둘째 위치로 복사한다(`.part` 에 쓰고 크기가 같을 때만 바꿔치기). 보관 규칙은 첫째와 같다.
    둘째 위치를 정하지 않았으면 None. 실패는 예외로 올리지 않고 `{"ok": False, "error": …}` 로 돌려준다."""
    import shutil

    directory = _second_dir()
    if not directory:
        return None
    result: dict[str, Any] = {"directory": directory, "at": datetime.now().isoformat(timespec="seconds")}
    folder = Path(directory)
    if not folder.is_dir():
        return {**result, "ok": False, "error": f"둘째 백업 위치를 찾을 수 없습니다: {directory}"}
    part = folder / (source.name + PART_SUFFIX)
    try:
        for stale in folder.glob(f"{PREFIX}*.zip{PART_SUFFIX}"):
            stale.unlink(missing_ok=True)
        if progress:
            progress(0, 1)
        shutil.copyfile(source, part)
        if part.stat().st_size != source.stat().st_size:
            raise OSError("복사한 파일의 크기가 원본과 다릅니다.")
        os.replace(part, folder / source.name)
        if progress:
            progress(1, 1)
        files = _files(folder)
        keeping = keep_set(files, keep)
        for stale in files:
            if stale not in keeping:
                stale.unlink(missing_ok=True)
    except OSError as exc:
        _discard(part)
        return {**result, "ok": False, "error": f"둘째 위치에 복사하지 못했습니다: {exc}"}
    return {**result, "ok": True, "file": source.name}


def _verify_zip(path: Path, expected: int, progress=None) -> int:
    """336 — 다 쓴 zip 을 다시 열어 담은 수가 맞는지 본다. 어긋나면 실패로.

    가정용 TODO 35 S2 — 목차만이 아니라 **파일마다 끝까지 읽어 CRC 를 맞춘다**. 목차는 멀쩡한데 본문이 깨진 zip(디스크 오류 ·
    쓰다 끊긴 네트워크 폴더)은 수만 세어서는 잡히지 않고, 정작 되살릴 때에야 드러난다. 담긴 파일 수를 돌려준다."""
    import zipfile

    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        if expected and len(infos) != expected:
            raise OSError(f"백업 zip 을 다시 열어 보니 담은 파일 수가 다릅니다({len(infos)} / {expected}).")
        for index, info in enumerate(infos):
            try:
                with archive.open(info) as handle:
                    while handle.read(1 << 20):
                        pass
            except (zipfile.BadZipFile, zlib_error(), OSError, EOFError) as exc:
                raise OSError(f"백업 zip 안의 파일을 읽을 수 없습니다({info.filename}): {exc}") from exc
            if progress and (index % 50 == 0 or index + 1 == len(infos)):
                progress(index + 1, len(infos))
    return len(infos)


def zlib_error() -> type[Exception]:
    import zlib

    return zlib.error


# ── S2 — 되살릴 수 있는지 점검 ──────────────────────────────────────────────
CHECK_EVERY_DAYS = 30


def check_latest(reason: str = "manual") -> dict[str, Any]:
    """가장 새 백업 파일을 **실제로 열어** 되살릴 수 있는지 본다 — 파일마다 끝까지 읽고(CRC), 일 문서가 들어 있는지 센다.
    결과는 상태 파일에 남아 설정 화면이 보인다. 백업 폴더가 없거나 파일이 없으면 그 사실이 결과다(예외로 올리지 않는다)."""
    import zipfile

    directory, _, _ = _settings_values()
    now = datetime.now().isoformat(timespec="seconds")
    result: dict[str, Any] = {"at": now, "reason": reason, "ok": False}
    files = _files(Path(directory)) if directory and Path(directory).is_dir() else []
    if not directory:
        result["message"] = "백업 폴더가 정해져 있지 않습니다."
    elif not files:
        result["message"] = "점검할 백업 파일이 없습니다."
    else:
        latest = files[-1]
        result["file"] = latest.name
        try:
            count = _verify_zip(latest, 0)
            with zipfile.ZipFile(latest) as archive:
                names = archive.namelist()
            # 일 폴더의 문서(개요 · 진행일지 · 정리) — 하나도 없으면 빈 백업이다
            docs = sum(1 for name in names if name.endswith(".md"))
            result.update({"files": count, "docs": docs})
            if docs == 0:
                result["message"] = "백업 안에 문서(.md)가 하나도 없습니다."
            else:
                result["ok"] = True
        except (OSError, zipfile.BadZipFile) as exc:
            result["message"] = str(exc)
    with _run_lock:
        state = _read_state()
        state["check"] = result
        _write_state(state)
    return result


def check_due(now: datetime | None = None) -> bool:
    """마지막 점검에서 30일이 지났나(한 번도 안 했으면 True). 백업이 꺼져 있거나 파일이 없으면 False."""
    directory, _, _ = _settings_values()
    if not directory or not Path(directory).is_dir() or not _files(Path(directory)):
        return False
    last = (_read_state().get("check") or {}).get("at")
    try:
        when = datetime.fromisoformat(str(last))
    except (TypeError, ValueError):
        return True
    return ((now or datetime.now()) - when).days >= CHECK_EVERY_DAYS


def _discard(part: Path) -> None:
    try:
        part.unlink(missing_ok=True)
    except OSError:
        pass


def due(now: datetime | None = None) -> bool:
    """지금 백업할 때가 됐나. 마지막 백업 **파일**의 시각을 기준으로 본다."""
    directory, _, every_hours = _settings_values()
    if not directory or every_hours <= 0:
        return False
    files = _files(Path(directory))
    if not files:
        return True  # 한 번도 안 했다
    try:
        last = datetime.fromtimestamp(files[-1].stat().st_mtime)
    except OSError:
        return True
    return (now or datetime.now()) - last >= _hours(every_hours)


def _hours(count: int):
    from datetime import timedelta

    return timedelta(hours=count)


def maybe_run(conn: sqlite3.Connection) -> dict[str, Any] | None:
    """때가 됐으면 백업한다. **실패해도 프로그램을 멈추지 않는다.**"""
    try:
        # 295 — 체험 모드에서는 자동 백업을 하지 않는다(가상 자료가 백업 폴더에 섞이지 않게)
        if get_settings().mode == "demo":
            return None
        if not due():
            # S2 — 백업할 때는 아니어도 한 달에 한 번은 가장 새 백업을 열어 본다
            if check_due():
                check_latest(reason="auto")
            return None
        result = run(conn, reason="auto")
        if check_due():
            check_latest(reason="auto")
        return result
    except BackupError:
        return None  # run 이 이미 실패를 기록했다
    except Exception as exc:
        # 어떤 예외든 설정 화면에 남긴다 (TODO 202 ⑬) — 예전에는 루프가 조용히 삼켜 실패 기록조차 없었다.
        _fail("auto", f"백업을 만들지 못했습니다 ({type(exc).__name__}): {exc}".rstrip(": "))
        return None


def status() -> dict[str, Any]:
    """설정 화면에 세우는 현황."""
    directory, keep, every_hours = _settings_values()
    files = _files(Path(directory)) if directory else []

    # **총 용량은 전체 기준이다** (TODO 119). 예전에는 화면에 세우는 몇 개만 더해서,
    # 파일이 그보다 많으면 실제보다 작게 보였다 (TODO 82·103-B 와 같은 부류).
    total_bytes = 0
    for item in files:
        try:
            total_bytes += item.stat().st_size
        except OSError:
            continue
    oldest = None
    if files:
        when = _stamp_of(files[0])
        oldest = (when.date().isoformat() if when else None)

    items = []
    for item in reversed(files[-RECENT_LIMIT:]):
        try:
            stat = item.stat()
        except OSError:
            continue
        items.append(
            {
                "name": item.name,
                "size_bytes": stat.st_size,
                "at": datetime.fromtimestamp(stat.st_mtime).isoformat(sep=" ", timespec="seconds"),
            }
        )
    state = _read_state()
    return {
        "directory": directory,
        "enabled": bool(directory),
        "keep": keep.total,
        "keep_daily": keep.daily,
        "keep_weekly": keep.weekly,
        "keep_monthly": keep.monthly,
        "every_hours": every_hours,
        # 첨부 제외 백업 (TODO 197 ③)
        "skip_assets": _skip_assets(),
        "count": len(files),
        "total_bytes": total_bytes,
        # 되돌릴 수 있는 범위 — 개수보다 이 날짜가 백업의 뜻이다.
        "oldest": oldest,
        "recent": items,
        "last": _last(state, files),
        "reachable": bool(directory) and Path(directory).is_dir(),
        # 가정용 TODO 35 S2 · S3
        "check": state.get("check") if isinstance(state.get("check"), dict) else None,
        "check_every_days": CHECK_EVERY_DAYS,
        "same_disk": bool(directory) and Path(directory).is_dir() and same_disk(directory, get_settings().vault_dir),
        "second": _second_status(state),
        **_hosted_status(),
    }


def _hosted_status() -> dict[str, Any]:
    """인터넷 서버 모드에서만 — 서버 디스크의 남은 자리 · 서버 밖 백업(내려받기) 현황. 집 PC 판은 `hosted: False` 뿐."""
    if not _hosted():
        return {"hosted": False}
    import shutil

    try:
        usage = shutil.disk_usage(get_settings().vault_dir)
        disk = {"free_bytes": usage.free, "total_bytes": usage.total}
    except OSError:
        disk = None
    return {"hosted": True, "disk": disk, "download": download_status()}


def _second_status(state: dict[str, Any]) -> dict[str, Any] | None:
    """둘째 위치의 현황 — 폴더 · 닿는지 · 몇 벌 · 마지막 복사 결과 · 원본과 같은 디스크인지."""
    directory = _second_dir()
    if not directory:
        return None
    folder = Path(directory)
    reachable = folder.is_dir()
    last = state.get("second") if isinstance(state.get("second"), dict) else None
    if last and last.get("directory") != directory:
        last = None  # 위치를 바꿨다 — 예전 위치의 결과는 지금 것이 아니다
    return {
        "directory": directory,
        "reachable": reachable,
        "count": len(_files(folder)) if reachable else 0,
        "last": last,
        "same_disk": reachable and same_disk(directory, get_settings().vault_dir),
    }

"""vault 안의 경로 계산과 안전성 검사.

이 모듈을 거치지 않고 사용자 입력으로 경로를 만들지 않는다.
"""
from __future__ import annotations

import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any, Callable, TypeVar

_T = TypeVar("_T")

_SLUG_STRIP = re.compile(r"[^0-9A-Za-z가-힣ㄱ-ㅎㅏ-ㅣ\s_-]+")
_SLUG_SPACE = re.compile(r"[\s_]+")
_SLUG_DASH = re.compile(r"-{2,}")
MAX_SLUG_LEN = 60
MAX_FILENAME_LEN = 90  # 윈도우 260자 경로 제한을 감안한 여유값

# 윈도우에서 파일/폴더 이름으로 쓸 수 없는 예약어 (확장자가 붙어도 금지된다)
WINDOWS_RESERVED = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def _windows_safe(name: str) -> str:
    """윈도우 파일시스템 규칙을 맞춘다.

    - 이름 끝의 점과 공백은 탐색기에서 잘려 나가므로 제거한다.
    - CON, NUL 같은 예약어는 뒤에 밑줄을 붙여 피한다.
    """
    name = name.rstrip(" .")
    stem = name.split(".", 1)[0]
    if stem.upper() in WINDOWS_RESERVED:
        name = f"{stem}_{name[len(stem):]}"
    return name


class FileInUseError(RuntimeError):
    """다른 프로그램이 파일을 잡고 있어 옮기지 못할 때 (윈도우에서 흔하다)."""


# 윈도우의 일시적인 거부를 다시 시도하는 간격 (TODO 215). 합쳐 0.75초 — 사람이 느끼지 못할 만큼.
RETRY_DELAYS = (0.05, 0.1, 0.2, 0.4)
# 280 — 문서 · 설정 **저장**(바꿔 끼우기)의 다시 시도. 네트워크 드라이브 · 백신이 막 쓴 임시 파일을 잡는 시간은 더 길었다
# (역량 태그 정리함이 경험 수십 개를 잇달아 쓸 때 "액세스가 거부되었습니다"). 합쳐 약 3초까지
SAVE_RETRY_DELAYS = (0.05, 0.1, 0.2, 0.4, 0.8, 1.5)


def retry_os(fn: Callable[..., _T], *args: Any, delays: tuple[float, ...] = RETRY_DELAYS, **kwargs: Any) -> _T:
    """파일 지우기 · 바꿔 끼우기를 윈도우의 **잠깐** 거부(`WinError 5` 액세스 거부 · `WinError 32` 공유 위반)에 몇 번 다시 (TODO 215).

    리눅스는 열려 있는 파일도 지워지지만, 윈도우는 다른 요청이 그 파일을 읽느라 열고 있거나 앞의 삭제가 아직
    끝나지 않았으면(삭제 대기) PermissionError 를 낸다. 백신 · 색인 프로그램이 막 쓴 파일을 잠깐 여는 것도 같다.
    우리 자신과 겹친 것이라 잠깐 뒤에는 풀린다. **끝내 안 되면 마지막 PermissionError 를 그대로 낸다** —
    다른 프로그램이 계속 잡고 있는 경우(TODO 200 의 잠김 안내)의 뜻은 바뀌지 않는다.
    """
    for delay in delays:
        try:
            return fn(*args, **kwargs)
        except PermissionError:
            time.sleep(delay)
    return fn(*args, **kwargs)


def move(source: Path, target: Path, *, retry: bool = False) -> None:
    """파일/폴더를 옮긴다.

    윈도우에서는 엑셀·뷰어가 파일을 열어 두면 이동이 실패한다.
    500으로 터뜨리지 않고 무엇을 닫아야 하는지 알려 준다.

    `retry=True` 면 **파일 하나**를 옮길 때 윈도우의 일시적 거부를 몇 번 다시 시도한다(TODO 215 ④ — `retry_os`).
    폴더는 다시 시도하지 않는다 — shutil.move 가 복사 뒤 지우기로 넘어가 반쯤 옮긴 상태를 되풀이할 수 있다.
    """
    import shutil

    try:
        if retry and source.is_file():
            retry_os(shutil.move, str(source), str(target))
        else:
            shutil.move(str(source), str(target))
    except PermissionError as exc:
        raise FileInUseError(
            f"'{source.name}' 을(를) 다른 프로그램이 사용 중이라 옮길 수 없습니다. "
            "파일을 연 프로그램(엑셀·뷰어 등)을 닫고 다시 시도하세요."
        ) from exc


class InvalidDateError(ValueError):
    """날짜 형식이 올바르지 않을 때."""


def validate_date(value: object, default: str | None = None) -> str:
    """YYYY-MM-DD 만 받아들인다.

    날짜는 파일명과 폴더명에 그대로 들어가므로, 검증하지 않으면
    "../../" 같은 값이 과제 폴더 밖에 파일을 만들 수 있다.
    """
    from datetime import date as date_cls

    from .. import clock

    if value is None or value == "":
        return default or clock.today().isoformat()
    if isinstance(value, date_cls):
        return value.isoformat()
    text = str(value).strip()
    try:
        return date_cls.fromisoformat(text).isoformat()
    except ValueError as exc:
        raise InvalidDateError(f"날짜는 YYYY-MM-DD 형식이어야 합니다: {text!r}") from exc


def windows_safe_filename(name: str) -> str:
    """확장자를 가진 파일명에 윈도우 규칙을 적용한다."""
    return _windows_safe(name)


def slugify(text: str) -> str:
    """한글을 보존하는 슬러그. 파일 탐색기에서 사람이 읽을 수 있어야 한다."""
    # 자모 분리 상태(NFD)로 들어온 한글을 합쳐 둔다 (맥에서 복사해 온 이름 대비).
    slug = unicodedata.normalize("NFC", text or "")
    slug = _SLUG_STRIP.sub("", slug).strip()
    slug = _SLUG_SPACE.sub("-", slug)
    slug = _SLUG_DASH.sub("-", slug).strip("-")
    if len(slug) > MAX_SLUG_LEN:
        slug = slug[:MAX_SLUG_LEN].rstrip("-")
    return _windows_safe(slug) or "untitled"


def project_dir_name(project_id: str, title: str) -> str:
    return f"{project_id}-{slugify(title)}"


def safe_join(root: Path, *parts: str) -> Path:
    """root 밖으로 나가는 경로를 거부한다 (경로 traversal 방어)."""
    root = root.resolve()
    candidate = root.joinpath(*parts).resolve()
    if candidate != root and root not in candidate.parents:
        raise ValueError(f"vault 밖의 경로입니다: {candidate}")
    return candidate


def unique_path(directory: Path, stem: str, suffix: str) -> Path:
    """같은 이름이 있으면 -2, -3 … 을 붙여 충돌을 피한다."""
    candidate = directory / f"{stem}{suffix}"
    counter = 2
    while candidate.exists():
        candidate = directory / f"{stem}-{counter}{suffix}"
        counter += 1
    return candidate


def next_sequence_prefix(directory: Path) -> str:
    """첨부 폴더용 3자리 순번 (001-, 002- …)."""
    used = 0
    if directory.exists():
        for child in directory.iterdir():
            head = child.name.split("-", 1)[0]
            if head.isdigit():
                used = max(used, int(head))
    return f"{used + 1:03d}"


def write_text_atomic(path: Path, text: str) -> None:
    """356 (A7) — 임시 파일에 다 쓴 뒤 `os.replace` 로 바꿔 끼운다. 정전 · 강제 종료에도 옛 파일이든 새 파일이든 온전한 것만 남는다."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with open(temp, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        retry_os(os.replace, temp, path)
    except BaseException:
        try:
            temp.unlink()
        except OSError:
            pass
        raise

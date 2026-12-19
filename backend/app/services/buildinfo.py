"""지금 실행 중인 배포본이 무엇인가 (TODO 117).

`tools/make_dist.py` 가 배포본 맨 위에 `배포본-정보.txt` 를 남긴다. 그것을 읽어 화면에
보여 준다 — "덮어썼는데 새 기능이 없다" 는 문의에 가장 먼저 필요한 것이 *지금 무엇이
돌고 있는가* 다. 저장소에서 바로 실행하면 파일이 없고, 그때는 그렇다고 말한다.
"""
from __future__ import annotations

from pathlib import Path

from ..config import REPO_ROOT

INFO_FILE = "배포본-정보.txt"


def _hosted(root: Path) -> dict[str, str] | None:
    """가정용 TODO 41 — 인터넷 서버에는 배포본 zip 이 없다(저장소를 그대로 올린다). 판 이름은 그 커밋의 빌드 기록
    (`tools/releases.txt` 의 마지막 줄), 소스는 서버가 알려 주는 커밋(`RENDER_GIT_COMMIT`)."""
    import os

    try:
        lines = [line.strip() for line in (root / "tools" / "releases.txt").read_text(encoding="utf-8").splitlines() if line.strip()]
    except OSError:
        return None
    if not lines:
        return None
    return {"name": lines[-1], "source": os.environ.get("RENDER_GIT_COMMIT", "").strip()[:7]}


def read(root: Path = REPO_ROOT) -> dict[str, str] | None:
    path = root / INFO_FILE
    if not path.is_file():
        from .. import share

        return _hosted(root) if share.hosted() else None
    fields: dict[str, str] = {}
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            for key, label in (("name", "배포본 이름"), ("built", "만든 날"), ("source", "소스 버전")):
                if line.startswith(label):
                    fields[key] = line[len(label):].strip()
    except OSError:
        return None
    return fields if fields.get("name") else None

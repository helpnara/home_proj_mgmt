from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

# 시험의 '오늘' 을 고정한다 (TODO 219) — 시험은 2026년 날짜를 글자 그대로 쓴다. 실제 오늘을 읽으면 보고 날짜
# ±365일 같은 규칙에 밀려 2027년 가을쯤부터 멀쩡한 시험이 깨진다. 시험 안에서 오늘이 필요하면 `clock.today()`.
# 모듈을 읽을 때 정하는 값(`TODAY = clock.today()`)도 같은 날이 되도록 여기서, 맨 먼저.
FIXED_TODAY = "2026-10-20"
os.environ["MD_MGMT_TODAY"] = FIXED_TODAY


@pytest.fixture(autouse=True)
def _quick_password_hash(monkeypatch):
    """가정용 TODO 48 — 비밀번호 해시의 반복 횟수(60만)를 시험에서는 줄인다. 시험마다 사람 서넛의 비밀번호를 정하고 로그인해
    그대로 두면 서버 시험이 몇 분 늘어난다. 횟수 자체와 "옛 횟수 → 다시 저장"은 `test_hosted.py` 가 따로 본다."""
    from app.services import auth

    monkeypatch.setattr(auth, "ITERATIONS", 2_000)
    monkeypatch.setattr(auth, "_DUMMY_HASH", None)
    yield


def pytest_configure(config):
    config.addinivalue_line("markers", "family_types: 가정용 기본 속성(집안일 · 수리 …)으로 — 표시가 없으면 기업용 옛 기본 속성")
    config.addinivalue_line("markers", "login: 가정용 로그인(쿠키)으로 사람을 알아본다 — 표시가 없으면 기업용의 IP 방식")


@pytest.fixture(autouse=True)
def _enterprise_types_unless_family(request, monkeypatch):
    """가정용 TODO 6 — 새로 설치한 집의 기본 속성은 가족용(집안일 · 수리 …)이다. 기업용에서 물려받은 시험은 smart · rnd 같은
    옛 기본 속성을 쓰므로 그 목록으로 돈다. 가족용 기본값 시험은 `@pytest.mark.family_types`."""
    if request.node.get_closest_marker("family_types"):
        yield
        return
    from app import config

    monkeypatch.setattr(config, "PROJECT_TYPES", config.LEGACY_PROJECT_TYPES)
    monkeypatch.setattr(config, "CLASSIFICATIONS", config.LEGACY_CLASSIFICATIONS)  # 가정용 TODO 12 — 분류 목록도 옛 기본값으로
    yield


@pytest.fixture(autouse=True)
def _identify_by_ip_unless_login(request, monkeypatch):
    """가정용 TODO 5 — 사람 알아보기는 로그인으로 바뀌었다. 기업용에서 물려받은 시험(등록한 IP 의 팀원 · 팀장)은
    그 규칙을 그대로 지키는지 보도록 IP 방식으로 돌린다. 로그인 시험은 `@pytest.mark.login`."""
    if request.node.get_closest_marker("login"):
        yield
        return
    from app import who

    monkeypatch.setattr(who, "identify", who.identify_by_ip)
    yield


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MD_MGMT_VAULT", str(tmp_path / "vault"))
    from app.config import get_settings

    get_settings.cache_clear()

    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as test_client:
        yield test_client

    get_settings.cache_clear()


@pytest.fixture()
def vault_dir(client):
    from app.config import get_settings

    return get_settings().vault_dir


@pytest.fixture()
def db(client):
    """서버가 쓰고 있는 그 커넥션. 서비스 함수를 직접 부르는 시험에 쓴다."""
    from app import deps

    return deps._conn

"""가정용 TODO 7 ① — 기업용 판에서 갈아탄 집의 금액을 억원 → 만원(× 10000)으로, 켤 때 한 번만."""
import json

from fastapi.testclient import TestClient


def _restart():
    from app.main import app

    return TestClient(app)


def _enterprise_settings(vault_dir, **extra):
    """기업용 판이 남긴 설정 파일 — 만원 표시가 없다."""
    (vault_dir / "settings.json").write_text(json.dumps({"author": "엄마", **extra}, ensure_ascii=False), encoding="utf-8")


def _project_file(vault_dir, project_id):
    return next(p for p in (vault_dir / "projects").glob("*/index.md") if f"id: {project_id}" in p.read_text(encoding="utf-8"))


def test_old_amounts_are_multiplied_once_with_a_log_line(client, vault_dir):
    made = client.post("/api/projects", json={"title": "욕실 수리", "status": "done", "effect_expected": 1.5,
                                              "effect_verified": 0.25}).json()
    plain = client.post("/api/projects", json={"title": "금액 없는 과제"}).json()
    gone = client.post("/api/projects", json={"title": "버린 과제", "effect_expected": 0.3}).json()
    client.post(f"/api/projects/{gone['id']}/archive")
    _enterprise_settings(vault_dir)
    before_plain = _project_file(vault_dir, plain["id"]).read_text(encoding="utf-8")

    with _restart() as again:
        project = again.get(f"/api/projects/{made['id']}").json()
        assert project["effect_expected"] == 15000 and project["effect_verified"] == 2500
        stored = json.loads((vault_dir / "settings.json").read_text(encoding="utf-8"))
        assert stored["money_unit"] == "만원" and stored["money_unit_projects"] == 2   # 휴지통 1건 포함 and stored["author"] == "엄마"
        # 진행일지에 한 줄 — 언제 왜 바뀌었나
        logs = [p.read_text(encoding="utf-8") for p in _project_file(vault_dir, made["id"]).parent.glob("logs/*.md")]
        assert any("(예산 단위) 억원 → 만원" in text and "1.5 억원 → **15000 만원**" in text for text in logs)
        # 금액 없는 과제는 건드리지 않는다
        assert _project_file(vault_dir, plain["id"]).read_text(encoding="utf-8") == before_plain
        # 휴지통의 과제도 같이(되살렸을 때 혼자 억원이면 안 된다)
        trashed = [p.read_text(encoding="utf-8") for p in (vault_dir / ".trash").rglob("index.md")]
        assert any("effect_expected: 3000" in text for text in trashed)

    with _restart() as twice:   # 두 번째 켤 때는 다시 곱하지 않는다
        assert twice.get(f"/api/projects/{made['id']}").json()["effect_expected"] == 15000


def test_new_home_is_not_converted(client, vault_dir):
    """새로 설치한 집 — 첫 저장이 만원 표시를 적으므로 처음부터 만원으로 적은 값은 그대로."""
    assert client.put("/api/settings", json={"author": "엄마"}).status_code == 200
    assert json.loads((vault_dir / "settings.json").read_text(encoding="utf-8"))["money_unit"] == "만원"
    made = client.post("/api/projects", json={"title": "가족 여행", "effect_expected": 300}).json()
    with _restart() as again:
        assert again.get(f"/api/projects/{made['id']}").json()["effect_expected"] == 300


def test_no_settings_file_means_a_new_home(client, vault_dir):
    made = client.post("/api/projects", json={"title": "가족 여행", "effect_expected": 300}).json()
    (vault_dir / "settings.json").unlink(missing_ok=True)
    with _restart() as again:
        assert again.get(f"/api/projects/{made['id']}").json()["effect_expected"] == 300
        assert not (vault_dir / "settings.json").exists()   # 켤 때 설정 파일을 만들지 않는다(자료 있는 폴더로 보이게 된다)


def test_unreadable_settings_are_left_alone(client, vault_dir):
    made = client.post("/api/projects", json={"title": "욕실 수리", "effect_expected": 1.5}).json()
    (vault_dir / "settings.json").write_text("{깨짐", encoding="utf-8")
    with _restart() as again:
        assert again.get(f"/api/projects/{made['id']}").json()["effect_expected"] == 1.5
        assert (vault_dir / "settings.json").read_text(encoding="utf-8") == "{깨짐"

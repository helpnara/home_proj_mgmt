"""전역 설정. 상태 목록처럼 자주 바뀔 값은 모두 여기 모아 둔다."""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

# 진행 상태 — 오직 '얼마나 진행됐는가'만 담는다.
# (키, 화면 라벨, 정리 후보에 기본 포함할지)
STATUSES: list[tuple[str, str, bool]] = [
    ("planned", "예정", True),
    ("reviewing", "검토중", True),
    ("in_progress", "진행중", True),
    ("on_hold", "보류", False),
    ("done", "완료", False),
    ("dropped", "중단", False),
]
STATUS_KEYS: list[str] = [key for key, _, _ in STATUSES]
STATUS_LABELS: dict[str, str] = {key: label for key, label, _ in STATUSES}
DEFAULT_STATUS = "in_progress"

# 과제 금액의 단위. 사내에서 쓰는 표기를 그대로 따른다.
# 값은 이 단위의 숫자로만 저장하고(예: 1.2), 화면에서 단위를 붙여 보여 준다.
EFFECT_UNIT = "만원"
# 예산(착수 시 예상) / 쓴 돈(끝난 뒤 확인). 둘은 반드시 나눠 둔다 —
# 한 칸에 담으면 "예상은 얼마였고 실제로 얼마였나"를 되짚을 수 없다.
EFFECT_FIELDS = ("effect_expected", "effect_verified")

# 진행일지 기본 서식. 설정에서 속성별로 바꿀 수 있다 (services/settings.py).
# 빈칸에서 시작하면 무엇을 적을지부터 고민하게 되므로 뼈대를 준다.
DEFAULT_ENTRY_TEMPLATE = """## 내용

## 진행

## 계획
"""
# 보드에서 기본 접어 두는 상태
COLLAPSED_STATUSES = {"done", "dropped"}
# 끝난 과제 — 마감이 지났다고 경고하지 않는다.
# (보류는 멈춰 있을 뿐 끝난 것이 아니라서 그대로 경고한다. util.ts 의 FINISHED_STATUSES 와 같은 뜻)
FINISHED_STATUSES: tuple[str, ...] = ("done", "dropped")

# 과제 속성 — 과제의 '성격'. 상태와 달리 시간이 지나도 잘 바뀌지 않는다.
# 과제당 하나만 지정한다.
PROJECT_TYPES: list[tuple[str, str]] = [
    # 가정용 TODO 6 — 집의 일. **새로 설치할 때만** 이 목록이다(사용자 결정 2026-12-07):
    # 이미 쓰던 설정 파일에 속성 목록이 없으면 아래 LEGACY_PROJECT_TYPES(기업용 기본값)를 그대로 쓴다 — services/settings.project_types
    ("chores", "집안일"),
    ("repair", "수리"),
    ("papers", "서류"),
    ("finance", "재정"),
    ("school", "학교"),
    ("travel", "여행"),
]
# 기업용 원본의 기본 속성 — 기업용 판에서 갈아탄 집의 설정이 속성 목록을 따로 적어 두지 않았을 때(기본값을 쓰던 집)
LEGACY_PROJECT_TYPES: list[tuple[str, str]] = [
    ("smart", "스마트과제"),
    ("rnd", "R&D"),
    ("investment", "투자"),
    ("plan_report", "기획보고"),
    ("national", "국책과제"),
    # 이미 돌아가는 것을 고쳐 가며 유지하는 일. 시작과 끝이 뚜렷한 위 넷과 성격이 다르지만
    # 가족이 실제로 시간을 쓰는 축이라 과제로 세운다 (TODO 99).
    ("maintenance", "유지보수"),
]
TYPE_KEYS: list[str] = [key for key, _ in PROJECT_TYPES]

# 과제 분류 넷 (TODO 136). **속성과 다른 축**이다 — 속성은 과제의 종류(스마트과제·기획보고…)이고,
# 이 넷은 주로 스마트과제 안에서 거르고 세는 축이다: 성격 · 기술 분류 · 수행 방식 · 예산의 비용 구분.
# 값은 **글자 그대로** 파일에 적는다(키를 따로 두지 않는다). 목록은 설정에서 고치고,
# 목록에서 빠진 값도 파일에서 지우지 않는다 — 구성원 목록에 없는 담당자 이름을 지우지 않는 것과 같다.
# 가정용 TODO 12 — 새로 설치한 집의 기본 목록은 가족 말(체험 자료와 같은 값). 이름표도 가족 말(수행 방식 → 하는 방법 · 비용구분 → 돈 구분).
# 기업용 판에서 갈아탄 집(설정 파일에 목록이 없는 집)은 아래 LEGACY_CLASSIFICATIONS 의 목록을 그대로 쓴다 — services/settings.classifications
CLASSIFICATIONS: list[tuple[str, str, list[str]]] = [
    ("nature", "성격", ["매년 반복", "반기별 반복", "분기별 반복", "반복 없음"]),   # 가정용 TODO 26 — 고정 넷(RHYTHMS)
    ("category", "분류", ["집", "돈", "건강", "배움", "여가", "기타"]),
    ("delivery", "하는 방법", ["직접", "가족이 함께", "업체에 맡김", "지인 도움"]),
    ("cost_kind", "돈 구분", ["늘 드는 돈", "그때그때 드는 돈", "한 번 드는 돈"]),
]
LEGACY_CLASSIFICATIONS: list[tuple[str, str, list[str]]] = [
    ("nature", "성격", ["연구과제/PoC", "현장적용", "확대전개", "기타"]),
    ("category", "분류", ["스마트 센싱", "원인분석/이상탐지", "예측/분류모델 개발", "가이던스/제어", "기타"]),
    ("delivery", "하는 방법", ["현업 자체 개발", "전문부서 개발", "외부 전문업체 협업"]),
    # KPI 가 여럿이면 고정비·변동비가 섞일 수 있다. 과제 칸은 대표값 하나다 — 그래서 '혼합'.
    ("cost_kind", "돈 구분", ["고정비", "변동비", "혼합"]),
]
# ── 가정용 TODO 26 — 성격 = 반복 주기 ────────────────────────────────────────────────────────────────
# 성격의 고정 넷. 설정에서 고치기 · 지우기 · 이름 바꾸기를 못 하고 늘 목록 맨 앞에 선다(사용자 값은 그 뒤에 더하기만).
# 반복하는 셋은 완료하면 다음 번 과제가 생긴다(간격 = 파일의 `repeat`: 1y · 6m · 3m — 성격에서 도구가 정한다).
# 사용자가 더한 값(기타 등)은 반복하지 않는 이름표다.
RHYTHM_YEARLY, RHYTHM_HALF, RHYTHM_QUARTER, RHYTHM_NONE = "매년 반복", "반기별 반복", "분기별 반복", "반복 없음"
RHYTHMS: list[str] = [RHYTHM_YEARLY, RHYTHM_HALF, RHYTHM_QUARTER, RHYTHM_NONE]
REPEAT_OF_RHYTHM: dict[str, str] = {RHYTHM_YEARLY: "1y", RHYTHM_HALF: "6m", RHYTHM_QUARTER: "3m"}
# 옛 값(가정용 TODO 12 ~ 25) — 읽을 때 · 저장할 때 새 넷으로. 매달 · 2년마다는 없앴다(분기별 · 매년으로)
OLD_RHYTHM_WORDS: dict[str, str] = {"해마다": RHYTHM_YEARLY, "한 번": RHYTHM_NONE, "철마다": RHYTHM_QUARTER}
RHYTHM_OF_REPEAT: dict[str, str] = {"1y": RHYTHM_YEARLY, "2y": RHYTHM_YEARLY, "6m": RHYTHM_HALF, "3m": RHYTHM_QUARTER, "1m": RHYTHM_QUARTER}


def normalize_rhythm(nature: object, repeat: object = None) -> str | None:
    """파일 · 요청의 성격(과 옛 `repeat`)을 새 넷 기준으로. 고정 넷이면 그대로, 옛 간격(repeat)이 있으면 그 간격의 넷,
    옛 낱말(해마다 · 한 번 · 철마다)은 새 넷으로, 사용자 값 · 빈 값은 그대로."""
    text = " ".join(str(nature or "").split()) or None
    if text in RHYTHMS:
        return text
    old_repeat = str(repeat or "").strip()
    if old_repeat in RHYTHM_OF_REPEAT:
        return RHYTHM_OF_REPEAT[old_repeat]
    if text in OLD_RHYTHM_WORDS:
        return OLD_RHYTHM_WORDS[text]
    return text


CLASSIFICATION_KEYS: list[str] = [key for key, _, _ in CLASSIFICATIONS]
CLASSIFICATION_LABELS: dict[str, str] = {key: label for key, label, _ in CLASSIFICATIONS}
# 이 칸들을 입력 화면에 세우는 속성. 다른 속성에는 의미가 없어 칸만 늘어난다.
# 가정용 TODO 12 — 속성 목록에 이 속성이 없으면(가족용 속성) 분류 칸은 **모든 과제**의 칸이다 — services/settings.classified_type
CLASSIFIED_TYPE = "smart"

# 가정용 TODO 21 — 접수 상태 · 판정 · 우선순위와 구성원 역량 이력 구분은 뺐다(기능은 TODO 2 에서 빠짐)
TYPE_LABELS: dict[str, str] = {key: label for key, label in [*LEGACY_PROJECT_TYPES, *PROJECT_TYPES]}

# 예전 값 → 새 값. 상태로 잘못 들어가 있던 '성격'은 속성으로 옮긴다.
# (기획보고 상태의 과제는 영영 '완료'가 될 수 없었다)
LEGACY_STATUS_MAP: dict[str, tuple[str, str | None]] = {
    "plan_report": ("planned", "plan_report"),   # 기획보고: 상태는 예정, 속성은 기획보고
    "proposal": ("planned", None),               # 제안: 아직 시작 전
    "review": ("reviewing", None),               # 검토: 검토중
}


def normalize_status(value: str | None) -> tuple[str, str | None]:
    """상태 값을 새 체계로 맞춘다. (상태, 함께 채울 속성) 을 돌려준다."""
    if not value:
        return DEFAULT_STATUS, None
    if value in STATUS_KEYS:
        return value, None
    if value in LEGACY_STATUS_MAP:
        return LEGACY_STATUS_MAP[value]
    return DEFAULT_STATUS, None


@dataclass(frozen=True)
class Settings:
    vault_dir: Path
    # 295 — 체험 자료(demo) · 내 자료(mine). `--vault` 로 켜면 내 자료로 고정(fixed)
    mode: str = "mine"
    mode_fixed: bool = True
    report_cycle_days: int = 30  # 정리 후보 점수의 기준 주기 (가정용 TODO 21 — 한 달)
    version_keep_days: int = 365  # 이전 버전 보관 기간 (2026-09-02 사용자 확정)

    @property
    def projects_dir(self) -> Path:
        return self.vault_dir / "projects"

    @property
    def people_dir(self) -> Path:
        """구성원 역량 이력. 과제가 아니므로 projects 밑에 두지 않는다 (TODO 72)."""
        return self.vault_dir / "people"

    @property
    def intakes_dir(self) -> Path:
        """접수 풀 (TODO 136). 요청 하나가 폴더 하나 — 과제와 같은 짜임이다."""
        return self.vault_dir / "intakes"

    @property
    def trash_dir(self) -> Path:
        return self.vault_dir / ".trash"

    @property
    def index_dir(self) -> Path:
        return self.vault_dir / ".index"

    @property
    def versions_dir(self) -> Path:
        """이전 버전 보관. vault 안에 두어 vault 를 옮기면 안전망도 함께 간다."""
        return self.vault_dir / ".versions"

    @property
    def logs_dir(self) -> Path:
        """오류 기록. vault 안에 두어 vault 를 옮기면 기록도 함께 간다."""
        return self.vault_dir / ".logs"

    @property
    def drafts_dir(self) -> Path:
        """쓰다 만 글 (TODO 170). 브라우저가 아니라 **이 PC 의 데이터 폴더**에 둔다 — 창 · 프로필 · 주소가
        달라도 같은 글이 돌아온다. 밖으로 나가는 것은 없다."""
        return self.vault_dir / ".drafts"

    @property
    def db_path(self) -> Path:
        return self.index_dir / "index.sqlite3"

    def ensure_dirs(self) -> None:
        """데이터 폴더들을 만든다. 못 만들면 **어느 경로가 왜** 안 되는지 한글로 말하는 OSError (TODO 206 ㉝).

        `--vault E:\\…` 의 USB 가 빠져 있거나 네트워크 드라이브가 끊겼을 때 영어 traceback 만 났다.
        errno · filename 은 그대로 두어 부르는 쪽이 종류를 가릴 수 있다.
        """
        for path in (self.vault_dir, self.projects_dir,  # 가정용 TODO 2 — people/ · intakes/ 는 만들지 않는다(있으면 그대로 둔다)
                     self.trash_dir, self.index_dir, self.logs_dir):
            try:
                path.mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                raise OSError(
                    exc.errno,
                    f"데이터 폴더를 만들거나 쓸 수 없습니다: {path} — 드라이브(USB · 네트워크)가 연결되어 있는지, "
                    f"폴더에 쓸 권한이 있는지 확인하세요. ({exc.strerror or type(exc).__name__})",
                    str(path),
                ) from exc


# ── 체험 · 내 자료 (TODO 295) ─────────────────────────────────────────────────────────────
# 모드는 데이터 폴더 **밖**(프로그램 폴더)의 파일에 적는다 — 폴더를 바꿔 끼우는 일이라 폴더 안에 둘 수 없다.
MODE_FILE = "data-mode.json"
DEMO_DIR = "demo-vault"


def program_home() -> Path:
    """모드 파일 · 체험 폴더 · 기본 내 자료 폴더가 있는 곳(시험은 MD_MGMT_HOME 으로 바꾼다)."""
    home = os.environ.get("MD_MGMT_HOME")
    return Path(home).expanduser().resolve() if home else REPO_ROOT


def read_mode() -> dict:
    import json

    try:
        data = json.loads((program_home() / MODE_FILE).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    vault = os.environ.get("MD_MGMT_VAULT")
    if vault:
        # 폴더를 정해 켰다(run.bat --vault · 시험) — 내 자료로 고정, 모드 바꾸기 없음
        return Settings(vault_dir=Path(vault).expanduser().resolve())
    home = program_home()
    mode = read_mode()
    if mode.get("mode") == "demo":
        return Settings(vault_dir=home / DEMO_DIR, mode="demo", mode_fixed=False)
    mine = str(mode.get("mine_dir") or "").strip()
    return Settings(vault_dir=Path(mine).expanduser().resolve() if mine else home / "vault", mode="mine", mode_fixed=False)

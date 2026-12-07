> **이 저장소는 가정용이다** (`helpnara/home_proj_mgmt`, 2026-12-07 기업용 `md_mgmt_tool` 에서 갈라짐).
> 세션을 시작하면 [docs/가정용-갈라진지점.md](docs/가정용-갈라진지점.md) 부터 읽는다. 기업용 저장소에 커밋 · 푸시하지 않는다.
> 아래 규칙은 기업용 원본 그대로이며 가정용으로 고쳐 가는 중이다.

# 작업 규칙 (느린 나이테)

- 답은 **한국어**로.
- 요청마다 TODO 번호를 붙이고 `docs/TODO.md` 에 절을 만든다. 맨 위 "남은 것" 줄 · vNN 체크리스트 확인 현황 표 · `docs/DESIGN.md` 한 줄도 함께.
- 시험 순서: `cd backend && ../.venv/bin/python -m pytest -q` → `node tests/ui/md-edit.mjs` → `node tests/ui/screens.mjs`(뒤에서, 약 30분 — 돌리는 동안 화면을 다시 빌드하거나 서버 코드를 고치지 않는다. 먼저 `pkill -f "uvicorn app.main:app --app-dir backend --port 876"`) → `node tests/ui/overlap.mjs <dir>` 가 `{}`.
- 빌드: `.venv/bin/python tools/make_dist.py > log 2>&1` (이름은 날짜 기준 `느린나이테-YYYYMMDD-vN`). 커밋 · 푸시 뒤 zip 과 `.sha256` 을 보낸다.

## 체크리스트 (빌드를 넘길 때)

열은 **① 들어가는 길 / ② 할 일 / ③ 정상이면 보이는 것**, 데이터를 바꾸는 줄은 ✏️.

**0번(설치)은 늘 이렇게 안내한다** — zip 을 풀거나 `run.bat` 을 다시 켜라고 하지 않는다(2026-12-01 사용자 지적).

| # | ① 들어가는 길 | ② 할 일 | ③ 정상이면 보이는 것 |
|---|---|---|---|
| 0 | 빌드 파일 2개(`느린나이테-….zip` · `.zip.sha256`)를 서버 PC 의 **`updates` 폴더**(설정 › 보관과 백업 › 업데이트 카드에 적힌 폴더)에 넣기 | 서버 PC 화면 › 설정 › 보관과 백업 › **업데이트** 카드 [다시 찾기] → 그 판의 **[이 판으로 업데이트]** → [백업하고 업데이트] | 서버가 잠깐 꺼졌다 새 판으로 다시 열리고, 업데이트 카드의 지금 판이 `YYYYMMDD-vN` |

> **이 저장소는 가정용이다** (`helpnara/home_proj_mgmt`, 2026-12-07 기업용 `md_mgmt_tool` 에서 갈라짐).
> 세션을 시작하면 [docs/가정용-갈라진지점.md](docs/가정용-갈라진지점.md) 부터 읽는다. 기업용 저장소에 커밋 · 푸시하지 않는다.
> 아래 규칙은 기업용 원본 그대로이며 가정용으로 고쳐 가는 중이다.

# 작업 규칙 (느린 나이테)

- 답은 **한국어**로. **작업 진행 과정(중간 보고 · 진행 상황 알림 · 도구 실행 설명 · 커밋 메시지 포함)도 반드시 한국어로** — 영어로 쓰지 않는다(2026-12-15 사용자 지적, 원칙).
- 요청마다 TODO 번호(가정용 1번부터)를 붙이고 `docs/TODO.md` 에 절을 만든다. 맨 위 "남은 것" 줄 · vNN 체크리스트 확인 현황 표 · `docs/DESIGN.md` 한 줄도 함께.
- 시험 순서: `cd backend && ../.venv/bin/python -m pytest -q` → `node tests/ui/md-edit.mjs` → `node tests/ui/screens.mjs`(뒤에서, 약 30분 — 돌리는 동안 화면을 다시 빌드하거나 서버 코드를 고치지 않는다. 먼저 `pkill -f "uvicorn app.main:app --app-dir backend --port 876"`) → `node tests/ui/overlap.mjs <dir>` 가 `{}`. 휴대폰 배치(폭 720px 아래 · `styles.css` 의 TODO 40 띠 · `MobileTabs` · 시트)를 건드렸으면 `node tests/ui/mobile.mjs`(약 1분)도. 로그인 · 자격 · 백업 · 설정 화면을 건드렸으면 `node tests/ui/hosted.mjs`(인터넷 서버 모드, 약 1분)도.
- 빌드: `.venv/bin/python tools/make_dist.py > log 2>&1`. **빌드 번호는 가정용만 따로 매긴다** — 기업용(`md_mgmt_tool`)의 번호와 섞지 않는다. 첫 한 번만 기업용 판이 알아보는 다리 판 `느린나이테-YYYYMMDD-vN`, 그 뒤 가정용 이름(docs/DESIGN.md 4). 커밋 · 푸시 뒤 zip 과 `.sha256` 을 보낸다.
- **인터넷 서버(Render)**: `release` 가지에 올리면 Render 가 그 판을 지어 켠다 — **시험이 끝나고 빌드한 커밋만** `git push origin <빌드 커밋>:release` 로 올린다(작업 가지를 그대로 물리지 않는다). 순서 · 문제 대응은 [docs/배포-Render.md](docs/배포-Render.md). 인터넷 서버 모드는 `MD_MGMT_HOSTED=1` 일 때만 — 집 PC 판의 동작을 바꾸지 않는다.

## 체크리스트 (빌드를 넘길 때)

열은 **① 들어가는 길 / ② 할 일 / ③ 정상이면 보이는 것**, 데이터를 바꾸는 줄은 ✏️.

**0번(설치)은 늘 이렇게 안내한다** — zip 을 풀거나 `run.bat` 을 다시 켜라고 하지 않는다(2026-12-01 사용자 지적).

| # | ① 들어가는 길 | ② 할 일 | ③ 정상이면 보이는 것 |
|---|---|---|---|
| 0 | 빌드 파일 2개(`느린나이테-….zip` · `.zip.sha256`)를 서버 PC 의 **`updates` 폴더**(설정 › 보관과 백업 › 업데이트 카드에 적힌 폴더)에 넣기 | 서버 PC 화면 › 설정 › 보관과 백업 › **업데이트** 카드 [다시 찾기] → 그 판의 **[이 판으로 업데이트]** → [백업하고 업데이트] | 서버가 잠깐 꺼졌다 새 판으로 다시 열리고, 업데이트 카드의 지금 판이 `YYYYMMDD-vN` |

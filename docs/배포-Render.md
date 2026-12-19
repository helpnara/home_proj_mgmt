# 인터넷 서버(Render)에 올리기 (가정용 TODO 41)

느린 가족을 집 PC 대신 **Render** 에서 늘 켜 두는 방법입니다. 집 PC 판(run.bat)과 **같은 코드**를 인터넷 서버 모드로 켭니다 —
언제든 전체 백업 zip 한 벌로 집 PC 판으로 되돌아갈 수 있습니다.

```
가족의 휴대폰 · PC ──https──▶ Render 웹 서비스 slowfamily (Docker · 늘 켜짐)
                                  └ 디스크 /data — vault(md · 첨부 · 색인) · backups(자동 백업 zip)
작업 ──git push──▶ GitHub release 가지 ──▶ Render 가 새 판을 지어 켠다(1~3분, 그동안 1분쯤 끊김)
```

## 1. 처음 한 번 — 서버 만들기

| # | 어디서 | 할 일 | 정상이면 |
|---|---|---|---|
| 1 | Render › **New › Blueprint** | 저장소 `helpnara/home_proj_mgmt` 를 고르고 **Branch 를 `release`** 로. Blueprint 이름은 아무거나(SlowFamily) | "render.yaml" 을 읽어 서비스 **slowfamily** 하나와 디스크 **slowfamily-data** 1GB 를 보여 준다 |
| 2 | 같은 화면 | 요금제(Starter) · 지역(Singapore) · 디스크 값을 확인하고 **[Apply]**(또는 Deploy Blueprint) | 서비스가 만들어지고 첫 배포가 시작된다(3~5분) |
| 3 | Render › slowfamily › **Events / Logs** | 기다린다 | `Uvicorn running on http://0.0.0.0:10000` · 상태가 **Live** |
| 4 | Render › slowfamily › **Environment** | `MD_MGMT_SETUP_KEY` 의 값을 본다(눈 모양 단추) — 이것이 **설치 열쇠** | 긴 영문 · 숫자 한 줄. **채팅 · 메모 앱에 붙여 두지 않는다** — 필요할 때 이 화면에서 다시 본다 |
| 5 | 브라우저 `https://slowfamily.onrender.com`(Render 가 이름 뒤에 글자를 붙였으면 대시보드 위쪽의 주소) | 연다 | **처음 설정** 화면 — 설치 열쇠를 묻는다 |

요금 · 요금제 이름 · 지역은 Render 화면에 보이는 것이 맞습니다(이 문서는 2026-12 에 조사한 값: Starter 약 $7/월 + 디스크 1GB 약 $0.25/월).

## 2. 자료 옮기기

| # | 어디서 | 할 일 | 정상이면 |
|---|---|---|---|
| 1 | **집 서버 PC** 화면 › 설정 › 보관과 백업 › 전체 백업 | **[전체 백업 내려받기]** | `과제이력-전체백업-YYYYMMDD.zip` |
| 2 | 새 주소의 처음 설정 | 설치 열쇠를 넣고 [열기] | "1 집 PC 의 자료 옮기기" · "2 대표 정하기" |
| 3 | 1 단계 | [백업 파일 고르기…] 로 방금 zip → 살펴본 내용 확인 → **[되살리기]** | "되살렸습니다 — 일 N건 · 구성원 N명" |
| 4 | 2 단계 | 대표로 정할 사람을 고르고 **새 비밀번호(8자 이상)** 두 번 → **[대표로 정하고 들어가기]** | 홈이 열리고 머리 오른쪽에 "대표 · 이름" |
| 5 | 설정 › 가족 구성원 | 가족마다 역할 · 비밀번호 확인(집 PC 에서 쓰던 비밀번호가 그대로 왔다 — 8자보다 짧으면 처음 로그인 때 새로 정한다) | |
| 6 | **집 서버 PC** › 설정 › 보관과 백업 › PC 를 켜면 함께 켜기 | **끈다**. 집 PC 판에는 더 적지 않는다 | 두 곳에 따로 적은 것은 합칠 수 없다 |

빈 서버로 **연습**하려면 2~3 을 건너뛰고 4 에서 새 이름을 적으면 됩니다. 연습이 끝나고 실제 자료를 옮길 때는 대표로 로그인해
설정 › 보관과 백업 › **[백업에서 되살리기]** 로 집 PC 의 zip 을 올립니다 — 연습 자료는 통째로 바뀌고(바꾸기 전 것은 서버 디스크에
`과제이력-되살리기전-….zip` 으로 한 벌 남습니다), 구성원 목록과 가족의 비밀번호도 집 PC 의 것으로 바뀝니다.
**되살리는 대표의 비밀번호 · 로그인 · 대표 역할만은 그대로**입니다(v133 부터 — 그 전 판에서는 되살린 대표의 로그인이 끊겨
[설치 열쇠로 대표 정하기] 로 다시 정해야 했습니다).

## 3. 평소 운영

- **새 판** — 시험이 끝난 판만 `release` 가지에 올라옵니다. 올라오면 Render 가 저절로 짓고 켭니다. 지금 판은 설정 › 보관과 백업 › 인터넷 서버 카드.
- **백업 세 겹** — ① Render 디스크 스냅샷(하루 한 번 · Render 대시보드 › Disk) ② 서버 안 자동 백업 zip(하루 한 벌 · 3벌 · `/data/backups`)
  ③ **서버 밖**: 대표가 [전체 백업 내려받기] 로 30일에 한 번(때가 되면 홈에 알림).
- **디스크** — 1GB 로 시작합니다. 설정 › 보관과 백업 › 인터넷 서버 카드에 남은 자리가 보이고, 15% 아래면 홈에 알립니다.
  늘릴 때는 Render › slowfamily › Disk 에서(늘리기만 되고 줄이지는 못합니다).
- **대표가 비밀번호를 잊었을 때** — 로그인 화면 아래 [설치 열쇠로 대표 정하기] → 설치 열쇠 → 대표 다시 정하기.
- **설치 열쇠를 바꾸려면** — Render › Environment 에서 `MD_MGMT_SETUP_KEY` 값을 새로 적고 저장(16자 이상). 서버가 다시 켜집니다.
- **주소를 내 도메인으로** — Render › Settings › Custom Domains 에 더한 뒤, Environment 에 `MD_MGMT_ALLOWED_HOSTS=내도메인` 을 더합니다.

## 4. 문제가 생기면

| 보이는 것 | 볼 곳 · 할 일 |
|---|---|
| Blueprint 화면에 "render.yaml not found" | Branch 가 `release` 인지 확인하고 [Retry] |
| 배포가 Failed | Render › slowfamily › Events 의 실패한 배포 › Logs 의 마지막 30줄을 알려 주세요(이 작업 환경에서는 Render 안을 볼 수 없습니다) |
| 주소를 열면 502 · 계속 도는 화면 | 배포 중(1~3분)이거나 서버가 켜지는 중. Logs 에 `Uvicorn running` 이 보일 때까지 기다린다 |
| 처음 설정에서 "설치 열쇠가 설정되어 있지 않습니다" | Environment 에 `MD_MGMT_SETUP_KEY` 가 없거나 16자보다 짧다 |
| 설치 열쇠를 다섯 번 틀림 | 10분 뒤 다시 |
| 되살린 뒤 대표가 로그인하지 못함(v132) | 로그인 화면 아래 [설치 열쇠로 대표 정하기] → 설치 열쇠 → 대표 다시 정하기. v133 부터는 생기지 않는다 |
| 집 PC 판으로 되돌아가기 | 서버에서 [전체 백업 내려받기] → 집 서버 PC 의 설정 › 보관과 백업 › 백업에서 되살리기 |

## 5. 이 구성이 하는 일(기술 메모)

- `Dockerfile` — `python:3.13-slim` + 서버 코드(`backend/app`) + 저장소에 커밋된 화면(`frontend/dist`) + 판 이름 목록(`tools/releases.txt`).
  한국 시간(`TZ=Asia/Seoul`), 일꾼 하나, Render 가 주는 `PORT` 로 켠다.
- `render.yaml` — 서비스 `slowfamily`(release 가지 · `/healthz` 로 상태 확인) · 디스크 `/data` 1GB · 환경 변수
  `MD_MGMT_HOSTED=1` · `MD_MGMT_VAULT=/data/vault` · `MD_MGMT_SETUP_KEY`(Render 가 만든다).
- `MD_MGMT_HOSTED=1` 일 때만: 서버 PC(로그인 없는 관리자)가 없다 · 로그인 쿠키는 Secure · 보안 머리글(HSTS · 끼워 넣기 금지 · 검색엔진 수집 금지) ·
  이름 목록을 감춤 · 비밀번호 8자 이상 · 이름별 잠금 · 업데이트 / 폴더 고르기 / 함께 켜기 길을 닫음(404).
- 확인 — `backend/tests/test_hosted.py` · `node tests/ui/hosted.mjs` · `.github/workflows/image.yml`(푸시마다 이미지를 지어 켜 본다).

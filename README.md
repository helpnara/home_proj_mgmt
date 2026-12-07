# 가정용 업무 관리 (이름 확정 전 — 후보 *느린 가족*)

집안일 · 수리 · 서류 · 가족 계획 같은 **가정의 일**을 과제와 진행일지로 쌓아 가는 웹 도구.
기업용 과제 이력 관리 도구 *느린 나이테*(`helpnara/md_mgmt_tool`)에서 2026-12-07 이력째 갈라져 나왔다.

- 데이터는 일반 `.md` 파일과 폴더로 저장된다 (다른 마크다운 편집기에서도 그대로 열림)
- 첨부는 과제 폴더 안 `assets/` 에 상대경로로 저장
- SQLite 는 검색 · 거르기용 파생 색인이며 언제든 다시 만들 수 있다

## 지금 상태

- **갈라진 지점 · 섞이지 않게 하는 규칙** — [docs/가정용-갈라진지점.md](docs/가정용-갈라진지점.md)
- **가정용 작업 목록** — [docs/TODO.md](docs/TODO.md)
- **가정용 설계** — [docs/DESIGN.md](docs/DESIGN.md)
- 기업용 원본 문서(설계 · 작업 이력 · 사용 설명) — [docs/기업용-원본/](docs/기업용-원본/) — **참고만 하고 고치지 않는다**

## 실행 (원본과 같음 — 가정용으로 바뀌어 가는 중)

Python 3.10 이상.

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
python3 run.py          # 윈도우는 setup.bat → run.bat
```

화면(`frontend/dist`)은 미리 빌드해 저장소에 담아 두었다. 화면 코드를 고칠 때만 `frontend` 에서 `npm ci && npm run build`.

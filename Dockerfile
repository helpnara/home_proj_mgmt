# 느린 가족 — 인터넷 서버(Render)용 이미지 (가정용 TODO 41)
#
# 집 PC 판(run.bat)과 **같은 코드**를 `MD_MGMT_HOSTED=1` 로 켠다 — 서버 PC 가 없는 모드(모두 로그인 · 대표가 맨 위).
# 화면(frontend/dist)은 저장소에 커밋된 것을 그대로 쓴다: 이미지 짓는 동안 Node 를 돌리지 않는다.
# 자료는 모두 /data(Render 디스크) 아래 — vault 는 /data/vault, 자동 백업은 /data/backups.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    TZ=Asia/Seoul \
    MD_MGMT_HOSTED=1 \
    MD_MGMT_VAULT=/data/vault

WORKDIR /app

# 시험 도구(pytest · httpx)는 서버에 깔지 않는다
# 가정용 TODO 48 — 판은 `constraints-hosted.txt` 에 고정한다(시험을 돌린 그 판만 깐다)
COPY backend/requirements.txt /tmp/requirements.txt
COPY backend/constraints-hosted.txt /tmp/constraints.txt
RUN grep -v -E '^(pytest|httpx)' /tmp/requirements.txt > /tmp/runtime.txt \
    && pip install -r /tmp/runtime.txt -c /tmp/constraints.txt \
    && rm /tmp/requirements.txt /tmp/runtime.txt /tmp/constraints.txt

COPY backend/app backend/app
COPY frontend/dist frontend/dist
COPY tools/releases.txt tools/releases.txt

# Render 디스크는 root 것으로 붙는다 — 다른 사용자로 켜면 /data 에 쓰지 못한다
EXPOSE 10000

# 일꾼은 하나(파일과 SQLite 색인을 한 프로세스가 맡는다 — 집 PC 판과 같다). Render 가 PORT 를 정해 준다.
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-10000} --no-server-header --timeout-graceful-shutdown 20"]

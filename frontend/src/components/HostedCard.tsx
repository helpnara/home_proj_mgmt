import { formatDate, formatDateTime } from "../util";
import { useCallback, useEffect, useState } from "react";
import { Cloud } from "lucide-react";
import { api } from "../api";
import type { BackupStatus } from "../types";
import { formatBytes } from "../upload";
import IconTitle from "./IconTitle";

/**
 * 인터넷 서버 (가정용 TODO 41) — 집 PC 판의 [업데이트] · [자동 백업] · [데이터 위치] 카드 자리에 서는 한 장.
 *
 * 인터넷 서버에는 서버 PC 가 없어 그 카드들의 조작(폴더 고르기 · zip 올려 업데이트)이 없다. 대신 대표가 알아야 할 것 넷만 보인다:
 * 지금 판 · 서버 안 자동 백업(하루 한 벌 · 3벌 고정) · 서버 디스크의 남은 자리 · **서버 밖에 둔 백업**(내려받은 날 — 30일마다 알림).
 */
export default function HostedCard({ build }: { build: string }) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  // 가정용 TODO 81 — 받기 전에는 "알 수 없음 · 내려받은 적이 없습니다" 라 하지 않는다(잠깐 보였다가 바뀌었다)
  const [arrived, setArrived] = useState(false);
  const waiting = "확인하는 중…";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(() => { api.backupStatus().then(setStatus).catch(() => setStatus(null)).finally(() => setArrived(true)); }, []);
  useEffect(load, [load]);

  const runNow = async () => {
    setBusy(true);
    setMessage("");
    try {
      const made = await api.backupNow();
      setMessage(`백업했습니다 — ${made.file} (${formatBytes(made.bytes)})`);
      load();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const disk = status?.disk ?? null;
  const used = disk && disk.total_bytes > 0 ? 1 - disk.free_bytes / disk.total_bytes : null;
  const tight = used !== null && used > 0.85;
  const download = status?.download;

  return (
    <div className="card hosted-card" data-testid="hosted-card">
      <IconTitle icon={Cloud}>인터넷 서버</IconTitle>
      <p className="hint">
        이 도구는 지금 <b>인터넷 서버</b>에서 늘 켜져 있습니다. 새 판은 서버에 저절로 올라오고(그동안 1분쯤 끊깁니다), 자료는 서버 디스크에 있습니다.
      </p>
      <dl className="hosted-facts">
        <dt>지금 판</dt>
        <dd data-testid="hosted-build">{build || "알 수 없음"}</dd>
        <dt>서버 안 자동 백업</dt>
        <dd>
          {arrived ? <>하루 한 벌 · 가장 새 {status?.keep ?? 3}벌을 둡니다</> : waiting}
          {status?.last?.at && (
            <span className={status.last.ok ? "muted" : "warn-text"}>
              {" "}— 마지막 <span className="nowrap">{formatDateTime(status.last.at)}</span> {status.last.ok ? "성공" : `실패(${status.last.error ?? "원인 모름"})`}
            </span>
          )}
          {status && !status.last?.at && <span className="muted"> — 아직 없음(하루 안에 처음 만듭니다)</span>}
        </dd>
        <dt>서버 디스크</dt>
        <dd className={tight ? "warn-text" : ""} data-testid="hosted-disk">
          {disk ? <>남은 자리 <b>{formatBytes(disk.free_bytes)}</b> / 전체 {formatBytes(disk.total_bytes)}</> : arrived ? "알 수 없음" : waiting}
          {tight && " — 거의 찼습니다. 첨부가 많다면 서버 디스크를 늘려야 합니다."}
        </dd>
        <dt>서버 밖 백업</dt>
        <dd className={download?.due ? "warn-text" : ""} data-testid="hosted-download">
          {download?.downloaded_at
            ? <>마지막으로 내려받은 날 <b>{formatDate(download.downloaded_at)}</b>({download.days}일 전)</>
            : arrived ? "아직 내려받은 적이 없습니다" : waiting}
          {download?.due && " — 지금 한 벌 받아 두세요."}
        </dd>
      </dl>
      <p className="hint">
        서버 안 백업은 <b>잘못 고쳤을 때</b>를 위한 것입니다. 서버에 문제가 생겼을 때를 대비해, 아래 <b>[전체 백업 내려받기]</b>로
        {" "}{download?.remind_days ?? 30}일에 한 번은 zip 을 받아 PC 에 보관해 주세요 — 때가 되면 홈에서 알려 드립니다.
      </p>
      <div className="form-actions">
        <button type="button" className="ghost" onClick={() => void runNow()} disabled={busy} data-testid="hosted-backup-now">
          {busy ? "백업하는 중…" : "지금 서버 안에 백업"}
        </button>
      </div>
      {message && <p className="hint notice" role="status">{message}</p>}
    </div>
  );
}

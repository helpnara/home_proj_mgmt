import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { IntakeStats } from "../types";
import { DASH } from "../util";
import InlineRetry from "./InlineRetry";

/**
 * 접수 통계 (TODO 361 · 전수 검토 D5) — 받은 날 · 결정한 날 · 요청 팀으로 센다.
 * 해마다: 받은 수 · 판정 수 · 평균 검토 기간(받은 날 → 결정한 날) / 요청 팀별 건수 / 반려 · 이관 · 보류 사유(최근).
 */
export default function IntakeStatsCard({ onClose }: { onClose: () => void }) {
  const [stats, setStats] = useState<IntakeStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    api.intakeStats().then(setStats).catch((err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);
  const label = (key: string) => stats?.labels[key] ?? key;
  return (
    <div className="card intake-stats" data-testid="intake-stats">
      <div className="card-head">
        <h2>접수 통계</h2>
        <button className="ghost small" onClick={onClose}>닫기</button>
      </div>
      {error ? (
        <InlineRetry what="접수 통계" message={error} onRetry={load} />
      ) : !stats ? (
        <p className="hint">세는 중…</p>
      ) : stats.years.length === 0 ? (
        <p className="hint">아직 접수가 없습니다.</p>
      ) : (
        <div className="intake-stats-grid">
          <section>
            <h3>해마다</h3>
            <table className="grid">
              <thead>
                <tr><th>받은 해</th><th className="num">받음</th><th className="num">판정</th><th className="num">평균 검토</th><th>상태</th></tr>
              </thead>
              <tbody>
                {stats.years.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td className="num">{y.received}</td>
                    <td className="num">{y.decided || DASH}</td>
                    <td className="num" title={y.max_days !== null ? `가장 오래 걸린 것 ${y.max_days}일` : undefined}>
                      {y.avg_days !== null ? `${y.avg_days}일` : DASH}
                    </td>
                    <td className="muted">
                      {Object.entries(y.by_status).map(([k, n]) => `${label(k)} ${n}`).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">평균 검토는 판정이 난 것만, 받은 날부터 결정한 날까지입니다.</p>
          </section>
          <section>
            <h3>요청 팀별</h3>
            <table className="grid">
              <thead>
                <tr><th>팀</th><th className="num">전체</th><th className="num">착수</th><th className="num">반려</th><th className="num">검토 중</th></tr>
              </thead>
              <tbody>
                {stats.teams.map((t) => (
                  <tr key={t.team}>
                    <td>{t.team}</td>
                    <td className="num">{t.total}</td>
                    <td className="num">{t.started || DASH}</td>
                    <td className="num">{t.rejected || DASH}</td>
                    <td className="num">{t.pool || DASH}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="intake-stats-reasons">
            <h3>반려 · 이관 · 보류 사유 <span className="muted">(최근 {stats.reasons.length}건)</span></h3>
            {stats.reasons.length === 0 ? (
              <p className="hint">적힌 사유가 없습니다.</p>
            ) : (
              <ul>
                {stats.reasons.map((r, i) => (
                  <li key={i}>
                    <span className="tag">{r.label}</span> <span className="muted">{r.decided_on}</span> {r.note}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../api";
import type { AccessLogRow, AccessStats } from "../types";
import InlineRetry from "./InlineRetry";

/**
 * 접속 현황 (TODO 375) — 설정 › 접속 현황 탭, 서버 PC(관리자)만.
 * 설계 · 시안: docs/설계-접속현황판-2026-11-30.md
 *
 * 색은 하는 일로 — 역할(팀장 PC · 팀원 · 읽기)만 계열 색(순서 고정), 크기(열지도)는 파랑 한 색 농담, 상태(보안 · 결과)는
 * 앱의 성공 · 경고 · 위험 토큰. 축은 차트마다 하나. 글자는 글자 색(계열 색을 입지 않는다). 모든 차트에 말풍선(title) ·
 * 아래 [표로 보기]. 차트는 라이브러리 없이 SVG.
 */
const ROLES = ["leader", "member", "viewer"] as const;
const ROLE_LABEL: Record<string, string> = { leader: "팀장 PC", member: "팀원", viewer: "읽기(등록 안 된 PC)" };
const ROLE_SHORT: Record<string, string> = { leader: "팀장 PC", member: "팀원", viewer: "읽기" };
const WEEK = ["월", "화", "수", "목", "금", "토", "일"];
const RANGES: { key: string; label: string; days: number }[] = [
  { key: "1", label: "오늘", days: 1 },
  { key: "7", label: "7일", days: 7 },
  { key: "30", label: "30일", days: 30 },
  { key: "90", label: "90일", days: 90 },
];

function iso(day: Date): string {
  const copy = new Date(day.getTime() - day.getTimezoneOffset() * 60000);
  return copy.toISOString().slice(0, 10);
}
function daysAgo(n: number): string {
  const day = new Date();
  day.setDate(day.getDate() - n);
  return iso(day);
}
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "-" : n.toLocaleString("ko-KR"));

function change(now: number | null, before: number | null, unit = "", lowerIsBetter = false): { text: string; cls: string } {
  if (now === null || before === null) return { text: "앞 기간 자료 없음", cls: "" };
  if (before === 0) return now === 0 ? { text: "앞 기간과 같음", cls: "" } : { text: `앞 기간 0${unit}`, cls: "" };
  const diff = now - before;
  if (diff === 0) return { text: "앞 기간과 같음", cls: "" };
  const pct = Math.round((Math.abs(diff) / before) * 100);
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  return { text: `${diff > 0 ? "▲" : "▼"} ${pct}% 앞 기간보다`, cls: good ? "up" : "down" };
}

export default function AccessDashboard() {
  const [range, setRange] = useState("7");
  const [custom, setCustom] = useState({ from: daysAgo(6), to: daysAgo(0) });
  const [person, setPerson] = useState("");
  const [role, setRole] = useState("");
  const [result, setResult] = useState("");
  const [stats, setStats] = useState<AccessStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<{ total: number; items: AccessLogRow[] } | null>(null);
  const [logLimit, setLogLimit] = useState(20);
  const [tables, setTables] = useState(false);

  const period = useMemo(() => {
    if (range === "custom") return custom;
    const days = RANGES.find((r) => r.key === range)?.days ?? 7;
    return { from: daysAgo(days - 1), to: daysAgo(0) };
  }, [range, custom]);
  const params = useMemo(() => ({ from: period.from, to: period.to, person, role }), [period, person, role]);

  const load = useCallback(() => {
    setError(null);
    api.accessStats(params).then(setStats).catch((err: Error) => setError(err.message));
  }, [params]);
  useEffect(load, [load]);
  // 지금 접속 중 — 1분마다(탭이 보일 때만)
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    api.accessLog({ ...params, result, offset: 0, limit: logLimit }).then(setLog).catch(() => setLog(null));
  }, [params, result, logLimit]);

  const csvHref = `/api/access-stats/log.csv?${new URLSearchParams({ ...params, result }).toString()}`;
  const k = stats?.kpi;
  const b = stats?.before;

  return (
    <div className="ax-root" data-testid="access-dashboard">
      <p className="hint ax-purpose">
        다른 PC 에서 들어온 접속을 셉니다(서버 PC 자신은 빼고). 내용은 적지 않고 시각 · 주소 · 화면 · 결과만 — <b>운영 점검용이며 사람 평가에 쓰지 않습니다.</b>
      </p>
      <div className="ax-filters">
        <div className="ax-seg" role="group" aria-label="기간">
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={range === r.key ? "on" : undefined} onClick={() => setRange(r.key)}>{r.label}</button>
          ))}
          <button type="button" className={range === "custom" ? "on" : undefined} onClick={() => setRange("custom")}>직접</button>
        </div>
        {range === "custom" && (
          <span className="ax-custom">
            <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} aria-label="시작" />
            ~
            <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} aria-label="끝" />
          </span>
        )}
        <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="사람">
          <option value="">모든 사람</option>
          {(stats?.people ?? []).map((p) => <option key={p.key} value={p.key}>{p.name || p.ip}</option>)}
        </select>
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="역할">
          <option value="">모든 역할</option>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_SHORT[r]}</option>)}
        </select>
        <select value={result} onChange={(e) => setResult(e.target.value)} aria-label="결과(아래 접속 기록)">
          <option value="">모든 결과</option>
          <option value="write">쓰기만</option>
          <option value="blocked">막힌 것</option>
          <option value="4xx">4xx</option>
          <option value="5xx">5xx(오류)</option>
        </select>
        <label className="ax-tables"><input type="checkbox" checked={tables} onChange={(e) => setTables(e.target.checked)} /> 표로 보기</label>
        <span className="ax-live" data-testid="ax-live" title={stats?.live.who.join(", ") || undefined}>
          <span className={stats?.live.count ? "ax-dot" : "ax-dot off"} />
          지금 접속 중 {stats?.live.count ?? 0}명 · 1분마다 새로 고침
        </span>
      </div>
      {error && <InlineRetry what="접속 현황" message={error} onRetry={load} />}
      {!stats && !error && <p className="hint">세는 중…</p>}
      {stats && k && b && (
        <>
          <div className="ax-kpis" data-testid="ax-kpis">
            <Kpi label="접속자" value={fmt(k.visitors)} unit="명" delta={change(k.visitors, b.visitors)} spark={stats.daily.map((d) => d.visitors)} />
            <Kpi label="요청" value={fmt(k.requests)} unit="건" delta={change(k.requests, b.requests)} spark={stats.daily.map((d) => d.leader + d.member + d.viewer)} />
            <Kpi label="쓰기" value={fmt(k.writes)} unit="건" delta={change(k.writes, b.writes)} spark={null} />
            <Kpi label="차단(403)" value={fmt(stats.security.find((s) => s.key === "denied")!.count + stats.security.find((s) => s.key === "origin")!.count)} unit="건"
              delta={{ text: stats.security.some((s) => s.level !== "ok") ? "아래 '살펴볼 것'" : "살펴볼 것 없음", cls: stats.security.some((s) => s.level !== "ok") ? "warnt" : "up" }} spark={null} />
            <Kpi label="오류(500)" value={fmt(k.errors)} unit="건" delta={change(k.errors, b.errors, "", true)} spark={null} />
            <Kpi label="응답 p95" value={fmt(k.p95)} unit="ms" delta={change(k.p95, b.p95, "ms", true)} spark={stats.daily.map((d) => d.p95 ?? 0)} />
          </div>

          <div className="ax-grid">
            <Card cls="c8" title="날마다 요청" sub="역할별 · 화면이 뒤에서 늘 묻는 것은 뺌">
              <Legend items={ROLES.map((r) => [ROLE_LABEL[r], `var(--ax-${r})`])} />
              <DailyBars daily={stats.daily} />
              {tables && (
                <Table head={["날짜", "팀장 PC", "팀원", "읽기", "접속자", "p95(ms)"]}
                  rows={stats.daily.map((d) => [d.date, fmt(d.leader), fmt(d.member), fmt(d.viewer), fmt(d.visitors), fmt(d.p95)])} />
              )}
            </Card>
            <Card cls="c4" title="보안 · 살펴볼 것" sub={`${stats.days}일`}>
              <p className="note">상태 색 + 기호 + 말. 누르면 아래 접속 기록이 그 종류로 걸러집니다.</p>
              <ul className="ax-alerts" data-testid="ax-security">
                {stats.security.map((s) => (
                  <li key={s.key} className={s.level === "critical" ? "crit" : s.level === "warning" ? "warn" : "ok"}
                    onClick={() => s.key === "origin" || s.key === "denied" ? setResult("blocked") : undefined}
                    title={s.samples.join("\n") || undefined}>
                    <span className="ic" aria-hidden>{s.level === "ok" ? "✓" : s.key === "off_hours" ? "◷" : s.key === "new_ip" ? "?" : "!"}</span>
                    <span><b>{s.title}</b>{s.detail}{s.samples.length > 0 && <small className="ax-samples">{s.samples.slice(0, 2).join(" · ")}</small>}</span>
                    <span className="cnt">{s.count}</span>
                  </li>
                ))}
              </ul>
            </Card>

            <Card cls="c7" title="언제 쓰나" sub="요일 × 시간 · 요청 수(진할수록 많음)">
              <Heatmap heat={stats.heat} />
              <div className="ax-heat-legend">
                적음 {[0, 1, 2, 3, 4, 5, 6].map((i) => <i key={i} style={{ background: `var(--ax-seq-${i})` }} />)} 많음
                {stats.peak && <> · 가장 붐빈 때 <b>{WEEK[stats.peak.weekday]} {stats.peak.hour}시</b> ({fmt(stats.peak.count)}건)</>}
              </div>
              {tables && (
                <Table head={["요일", ...Array.from({ length: 24 }, (_, h) => `${h}`)]} rows={stats.heat.map((row, i) => [WEEK[i], ...row.map((v) => (v ? String(v) : ""))])} />
              )}
            </Card>
            <Card cls="c5" title="많이 연 화면" sub="상위 8">
              <ScreenBars items={stats.screens} />
            </Card>

            <Card cls="c7" title="사람별" sub="명부 이름 · 등록 안 된 PC 는 주소로">
              <table className="ax-tbl" data-testid="ax-people">
                <thead><tr><th>사람 · 주소</th><th>역할</th><th className="num">쓴 날</th><th>요청</th><th className="num">쓰기</th><th>많이 본 화면</th><th>마지막</th></tr></thead>
                <tbody>
                  {stats.people.length === 0 && <tr><td colSpan={7} className="muted">이 기간에 다른 PC 에서 들어온 접속이 없습니다.</td></tr>}
                  {stats.people.map((p) => {
                    const max = Math.max(1, ...stats.people.map((x) => x.requests));
                    return (
                      <tr key={p.key} className={person === p.key ? "picked" : undefined}>
                        <td><button type="button" className="linkish" onClick={() => setPerson(person === p.key ? "" : p.key)}><b>{p.name || (p.registered ? "(명부)" : "(등록 안 됨)")}</b></button> <span className="muted">{p.ip}</span></td>
                        <td><span className="ax-role"><i style={{ background: `var(--ax-${p.role})` }} />{ROLE_SHORT[p.role] ?? p.role}</span></td>
                        <td className="num">{p.days}일</td>
                        <td><span className="ax-bar" style={{ width: `${Math.max(2, Math.round((p.requests / max) * 110))}px`, background: `var(--ax-${p.role})` }} />{fmt(p.requests)}</td>
                        <td className="num">{fmt(p.writes)}</td>
                        <td>{p.top_screen || "-"}</td>
                        <td className="muted">{p.last_at.slice(5, 16).replace("T", " ")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
            <Card cls="c5" title="응답 속도" sub="날마다 가운데값(p50) · 느린 쪽 5%(p95), ms">
              <Legend items={[["가운데값(p50)", "var(--ax-leader)"], ["느린 쪽 5%(p95)", "var(--neutral-500)"]]} />
              <SpeedLines daily={stats.daily} />
              <table className="ax-tbl ax-slow">
                <thead><tr><th>가장 느린 화면</th><th className="num">p95</th><th className="num">p50</th><th className="num">횟수</th></tr></thead>
                <tbody>
                  {stats.slow.length === 0 && <tr><td colSpan={4} className="muted">5번 넘게 연 화면이 아직 없습니다.</td></tr>}
                  {stats.slow.slice(0, 3).map((s) => <tr key={s.screen}><td>{s.screen}</td><td className="num">{fmt(s.p95)} ms</td><td className="num">{fmt(s.p50)} ms</td><td className="num">{fmt(s.count)}</td></tr>)}
                </tbody>
              </table>
            </Card>

            <Card cls="c12" title="접속 기록" sub={`새 것부터 · 위 거르기 그대로 · ${fmt(log?.total ?? 0)}건`}
              action={<a className="ghost button-like" href={csvHref} download data-testid="ax-csv">CSV 내려받기</a>}>
              <table className="ax-tbl" data-testid="ax-log">
                <thead><tr><th>시각</th><th>사람</th><th>주소</th><th>방식</th><th>화면 · 동작</th><th>결과</th><th className="num">걸린 시간</th></tr></thead>
                <tbody>
                  {(log?.items ?? []).length === 0 && <tr><td colSpan={7} className="muted">기록이 없습니다.</td></tr>}
                  {(log?.items ?? []).map((r, i) => (
                    <tr key={`${r.at}-${i}`}>
                      <td>{r.at.slice(5, 19).replace("T", " ")}</td>
                      <td>{r.name || <span className="muted">-</span>}</td>
                      <td className="muted">{r.ip}</td>
                      <td><span className="ax-pill">{r.method}</span></td>
                      <td title={r.path}>{r.screen}</td>
                      <td><span className={`ax-pill ${r.blocked === "origin" || r.blocked === "host" || r.status >= 500 ? "s5" : r.status >= 400 ? "s4" : "s2"}`}>
                        {r.status}{r.blocked_label ? ` ${r.blocked_label}` : ""}</span></td>
                      <td className="num">{r.ms === null || r.ms === undefined ? "-" : `${r.ms} ms`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {log && log.total > log.items.length && (
                <div className="form-actions"><button className="ghost" onClick={() => setLogLimit((n) => n + 50)}>더 보기 ({fmt(log.total - log.items.length)}건 남음)</button></div>
              )}
            </Card>
          </div>
          <div className="ax-foot">
            <span>기록 {fmt(stats.storage.days)}일치 · {(stats.storage.bytes / 1024 / 1024).toFixed(1)} MB (영구 보관{stats.storage.first ? ` · ${stats.storage.first} 부터` : ""})</span>
            <span>지난 날은 하루 요약으로 쌓아 두고 오늘만 새로 셉니다</span>
            <span>서버 PC(관리자)에서만 보입니다</span>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * 378 — 차트를 카드의 **실제 폭**으로 그린다. 예전에는 고정 크기(viewBox)로 그린 뒤 카드 폭에 맞춰 통째로 늘여
 * 글자(축 · 이름표 · 값)까지 함께 커져 다른 화면의 글자와 어긋났다. 이제 글자는 늘 CSS 의 11 ~ 12px 그대로.
 */
function useWidth(fallback: number): [(node: HTMLDivElement | null) => void, number] {
  // 자리를 받는 순간(데이터가 늦게 와 처음엔 없던 자리도) 재기 시작한다
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!node) return;
    const measure = () => setWidth(Math.max(240, Math.round(node.getBoundingClientRect().width)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [node]);
  return [setNode, width];
}

function Card({ cls, title, sub, action, children }: { cls: string; title: string; sub?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={`ax-card ${cls}`}>
      <h3>{title}{sub && <span className="sub">{sub}</span>}{action && <span className="ax-action">{action}</span>}</h3>
      {children}
    </section>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return <div className="ax-legend">{items.map(([label, color]) => <span key={label}><i style={{ background: color }} />{label}</span>)}</div>;
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="table-scroll"><table className="ax-tbl ax-data">
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? "num" : undefined}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

function Kpi({ label, value, unit, delta, spark }: { label: string; value: string; unit: string; delta: { text: string; cls: string }; spark: number[] | null }) {
  const max = Math.max(1, ...(spark ?? [0]));
  const pts = (spark ?? []).map((v, i, all) => `${all.length > 1 ? (i / (all.length - 1)) * 120 : 60},${22 - (v / max) * 18}`);
  return (
    <div className="ax-kpi">
      <span className="lbl">{label}</span>
      <span className="val">{value}<small>{unit}</small></span>
      <span className={`delta ${delta.cls}`}>{delta.text}</span>
      {spark && spark.length > 1 && (
        <svg viewBox="0 0 120 26" preserveAspectRatio="none" width="100%" height="26" aria-hidden>
          <path d={`M${pts.join(" L")} L120,24 L0,24 Z`} className="ax-spark-fill" />
          <polyline points={pts.join(" ")} className="ax-spark" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
    </div>
  );
}

/** 쌓은 세로 막대 — 역할 셋, 조각 사이 2px 틈, 맨 위만 둥글게, 머리에 합계. 30일 넘으면 주 단위로 묶는다 */
function DailyBars({ daily }: { daily: AccessStats["daily"] }) {
  const groups = useMemo(() => {
    if (daily.length <= 31) return daily.map((d) => ({ label: d.date.slice(5), ...d }));
    const out: (AccessStats["daily"][number] & { label: string })[] = [];
    for (let i = 0; i < daily.length; i += 7) {
      const chunk = daily.slice(i, i + 7);
      out.push({ ...chunk[0], label: `${chunk[0].date.slice(5)}~`,
        leader: chunk.reduce((a, d) => a + d.leader, 0), member: chunk.reduce((a, d) => a + d.member, 0), viewer: chunk.reduce((a, d) => a + d.viewer, 0) });
    }
    return out;
  }, [daily]);
  const [box, W] = useWidth(720);
  const H = 340, L = 44, B = 22, T = 18;   // 378 — 옆 보안 카드 높이에 맞춤
  const totals = groups.map((g) => g.leader + g.member + g.viewer);
  const max = niceMax(Math.max(1, ...totals));
  const step = (W - L - 8) / Math.max(1, groups.length);
  const bw = Math.min(24, step * 0.6);
  const y = (v: number) => (v / max) * (H - B - T);
  const peak = totals.indexOf(Math.max(...totals));
  const labelEvery = Math.ceil(groups.length / 12);
  return (
    <div ref={box}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="ax-svg" role="img" aria-label="날마다 요청, 역할별">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}><line x1={L} x2={W - 4} y1={H - B - f * (H - B - T)} y2={H - B - f * (H - B - T)} className="ax-gridline" />
          <text x={L - 6} y={H - B - f * (H - B - T) + 4} textAnchor="end" className="ax-tick">{fmt(Math.round(max * f))}</text></g>
      ))}
      {groups.map((g, i) => {
        const x = L + step * i + (step - bw) / 2;
        let base = H - B;
        const parts = ROLES.map((r) => [r, g[r]] as const).filter(([, v]) => v > 0);
        return (
          <g key={g.date}>
            <title>{`${g.date} — 팀장 PC ${g.leader} · 팀원 ${g.member} · 읽기 ${g.viewer} · 합계 ${totals[i]}`}</title>
            <rect x={x - 4} y={T} width={bw + 8} height={H - B - T} fill="transparent" />
            {parts.map(([r, v], j) => {
              const h = y(v);
              base -= h;
              const top = j === parts.length - 1;
              return <path key={r} d={barPath(x, base + (j ? 0 : 0), bw, Math.max(h - (top ? 0 : 2), 1), top ? 4 : 0)} fill={`var(--ax-${r})`} />;
            })}
            {totals[i] > 0 && (groups.length <= 14 || i === peak) && (
              <text x={x + bw / 2} y={base - 5} textAnchor="middle" className={i === peak ? "ax-val strong" : "ax-val"}>{fmt(totals[i])}</text>
            )}
            {i % labelEvery === 0 && <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="ax-tick">{g.label}</text>}
          </g>
        );
      })}
    </svg></div>
  );
}

function barPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
}

function niceMax(v: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function Heatmap({ heat }: { heat: number[][] }) {
  const max = Math.max(1, ...heat.flat());
  const [box, W] = useWidth(720);
  const L = 26, ch = 22, cw = (W - L - 4) / 24;
  const level = (v: number) => (v === 0 ? 0 : Math.min(6, 1 + Math.floor((v / max) * 5.999)));
  return (
    <div ref={box}><svg viewBox={`0 0 ${W} ${7 * ch + 20}`} width={W} height={7 * ch + 20} className="ax-svg" role="img" aria-label="요일 × 시간 요청 수">
      {heat.map((row, d) => (
        <g key={d}>
          <text x={L - 8} y={d * ch + 15} textAnchor="end" className="ax-tick">{WEEK[d]}</text>
          {row.map((v, h) => (
            <rect key={h} x={L + h * cw + 1} y={d * ch + 1} width={cw - 2} height={ch - 2} rx={3} fill={`var(--ax-seq-${level(v)})`}>
              <title>{`${WEEK[d]} ${h}시 · ${v}건`}</title>
            </rect>
          ))}
        </g>
      ))}
      {[0, 6, 9, 12, 18, 23].map((h) => <text key={h} x={L + h * cw + cw / 2} y={7 * ch + 15} textAnchor="middle" className="ax-tick">{h}시</text>)}
    </svg></div>
  );
}

function ScreenBars({ items }: { items: { screen: string; count: number }[] }) {
  const [box, W] = useWidth(420);
  const L = 86, bh = 14, gap = 12;
  if (items.length === 0) return <p className="hint">이 기간에 연 화면이 없습니다.</p>;
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <div ref={box}><svg viewBox={`0 0 ${W} ${items.length * (bh + gap) + 4}`} width={W} height={items.length * (bh + gap) + 4} className="ax-svg" role="img" aria-label="많이 연 화면">
      {items.map((item, i) => {
        const y = 4 + i * (bh + gap), w = Math.max(2, (item.count / max) * (W - L - 56));
        return (
          <g key={item.screen}>
            <title>{`${item.screen} · ${item.count}번`}</title>
            <text x={L - 8} y={y + 11} textAnchor="end" className="ax-label">{item.screen}</text>
            <path d={`M${L},${y} L${L + w - 4},${y} Q${L + w},${y} ${L + w},${y + 4} L${L + w},${y + bh - 4} Q${L + w},${y + bh} ${L + w - 4},${y + bh} L${L},${y + bh} Z`} fill="var(--ax-leader)" />
            <text x={L + w + 6} y={y + 11} className="ax-val">{fmt(item.count)}</text>
          </g>
        );
      })}
    </svg></div>
  );
}

function SpeedLines({ daily }: { daily: AccessStats["daily"] }) {
  const [box, W] = useWidth(420);
  const H = 150, L = 40, B = 20, T = 10, R = 54;
  const p50 = daily.map((d) => d.p50), p95 = daily.map((d) => d.p95);
  const max = niceMax(Math.max(10, ...p95.map((v) => v ?? 0)));
  const step = (W - L - R) / Math.max(1, daily.length - 1);
  const pts = (arr: (number | null)[]) => arr.map((v, i) => (v === null ? null : [L + i * step, H - B - (v / max) * (H - B - T)] as const));
  const line = (arr: (number | null)[]) => pts(arr).filter(Boolean).map((p) => p!.join(",")).join(" ");
  const last = (arr: (number | null)[]) => { const all = pts(arr).filter(Boolean); return all.length ? all[all.length - 1]! : null; };
  const labelEvery = Math.ceil(daily.length / 6);
  const lastP50 = [...p50].reverse().find((v) => v !== null), lastP95 = [...p95].reverse().find((v) => v !== null);
  if (!p95.some((v) => v !== null)) return <p className="hint">걸린 시간이 적힌 기록이 아직 없습니다(이 판부터 적습니다).</p>;
  return (
    <div ref={box}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="ax-svg" role="img" aria-label="응답 속도">
      {[0, 0.5, 1].map((f) => (
        <g key={f}><line x1={L} x2={W - R + 6} y1={H - B - f * (H - B - T)} y2={H - B - f * (H - B - T)} className="ax-gridline" />
          <text x={L - 6} y={H - B - f * (H - B - T) + 4} textAnchor="end" className="ax-tick">{Math.round(max * f)}</text></g>
      ))}
      <polyline points={line(p95)} className="ax-line p95" />
      <polyline points={line(p50)} className="ax-line p50" />
      {last(p95) && <><circle cx={last(p95)![0]} cy={last(p95)![1]} r={4} className="ax-end p95" /><text x={last(p95)![0] + 7} y={last(p95)![1] + 4} className="ax-val">p95 {lastP95}</text></>}
      {last(p50) && <><circle cx={last(p50)![0]} cy={last(p50)![1]} r={4} className="ax-end p50" /><text x={last(p50)![0] + 7} y={last(p50)![1] + 4} className="ax-val">p50 {lastP50}</text></>}
      {daily.map((d, i) => i % labelEvery === 0 && <text key={d.date} x={L + i * step} y={H - 5} textAnchor="middle" className="ax-tick">{d.date.slice(5)}</text>)}
      {daily.map((d, i) => <rect key={`h${d.date}`} x={L + i * step - step / 2} y={T} width={step} height={H - B - T} fill="transparent"><title>{`${d.date} · p50 ${d.p50 ?? "-"} ms · p95 ${d.p95 ?? "-"} ms`}</title></rect>)}
    </svg></div>
  );
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../api";
import { notifyError } from "../notify";
import { experienceLink, projectLink } from "../nav";
import type { SkillMap, SkillMapItem } from "../types";
import { axisLabel } from "../util";

/**
 * 역량 · 기술 맵 (TODO 403, 시안 B) — [팀역량] 맨 위 가로 전체.
 *
 * 왼쪽 역량 맵 · 오른쪽 기술 맵. 글자를 판 안에 바로 놓는다:
 * * 가로 = 처음 나타난 해(기간보다 앞이면 첫 칸) · 세로 = 기간 마지막 해에 가진 사람 수(위 = 강점, 아래 = 약점, 맨 아래 띠 = 그 해 없음)
 * * 글자 크기 = 기간 안 경험 수 · 글자 색 = 지난해 대비(새로 · 늘어남 · 그대로 · 약해짐 · 없음)
 * * 아래 "넓이" 막대 = 칸마다 쓰인 역량 · 기술 수와 경험 수(축 · 층 칩으로 좁히면 그만큼)
 * 405 — 글자 크기는 축 글자(11px)부터 네 단계(`SIZE_STEPS`), 마우스를 올린 글자만 진하게(나머지는 흐리게).
 * 항목이 늘어도 높이는 그대로 — 글자는 칸 안에서 겹치지 않는 자리를 찾고(큰 것부터), 긴 이름은 글자를 줄인다.
 * 자리를 못 찾은 작은 글자는 칸 아래 "외 n개" 로 세고, 칩으로 좁히면 보인다.
 * 마우스를 올리면 해마다 사람 수(작은 줄 그림) · 처음 가져온 사람, 누르면 근거(경험 · 과제) 목록.
 * "올해 무엇이 달라졌나" 카드 · 근거의 네 상자 · 축마다 다섯 해 · 처음 나온 해 · 기술 스택을 대신한다(403 중복 검토).
 */

type Range = "3" | "5" | "all" | "custom";
type Status = "new" | "up" | "same" | "down" | "gone" | "idle";
const MAX_COLS = 6;
/** 405 — 글자 크기는 축 글자(11px)를 바닥으로 네 단계: 경험 1 · 2~3 · 4~6 · 7건 이상. 굵기도 단계로(위 두 단계만 굵게) */
const SIZE_STEPS: { min: number; fs: number; weight: number }[] = [
  { min: 7, fs: 15, weight: 700 }, { min: 4, fs: 13.5, weight: 600 }, { min: 2, fs: 12, weight: 500 }, { min: 0, fs: 11, weight: 400 },
];
const stepOf = (exp: number) => SIZE_STEPS.find((step) => exp >= step.min) ?? SIZE_STEPS[SIZE_STEPS.length - 1];
const PLOT_H = 330;
const PRINT_W = 640;   // 405 — 인쇄 때 한 맵을 그리는 폭(쪽 폭에 맞춰 줄어든다)
const STATUS_LABEL: Record<Status, string> = { new: "새로", up: "늘어남", same: "그대로", down: "약해짐", gone: "없음", idle: "없음" };
const MARK: Partial<Record<Status, string>> = { up: "▲ ", down: "▼ " };

interface Column { label: string; years: string[] }
interface Placed { item: SkillMapItem; status: Status; x: number; y: number; w: number; h: number; fs: number; weight: number; label: string }

const peopleIn = (item: SkillMapItem, year: string) => item.years[year]?.people.length ?? 0;
const expIn = (item: SkillMapItem, years: string[]) => years.reduce((n, y) => n + (item.years[y]?.exp ?? 0), 0);

function statusOf(item: SkillMapItem, end: string): Status {
  const prev = String(Number(end) - 1);
  const now = peopleIn(item, end);
  const before = peopleIn(item, prev);
  if (item.first === end && now > 0) return "new";
  if (now === 0) return before > 0 ? "gone" : "idle";
  if (now > before) return "up";
  if (now < before) return "down";
  return "same";
}

function columnsOf(start: string, end: string, minFirst: string): Column[] {
  const years: string[] = [];
  for (let y = Number(start); y <= Number(end); y += 1) years.push(String(y));
  const cols: Column[] = [];
  const head = years.length > MAX_COLS ? years.slice(0, years.length - MAX_COLS + 1) : years.slice(0, 1);
  const rest = years.slice(head.length);
  const earlier = minFirst && minFirst < start;
  cols.push({ label: head.length > 1 || earlier ? `~${head[head.length - 1]}` : head[0], years: head });
  for (const y of rest) cols.push({ label: y, years: [y] });
  return cols;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, fs: number, weight: number): number {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * fs * 0.9;
  measureCtx.font = `${weight} ${fs}px Pretendard, "Noto Sans KR", "Malgun Gothic", sans-serif`;
  return measureCtx.measureText(text).width * 1.05;
}

/**
 * 406 — 화면 맵이 마지막으로 본 기간 · 자료. 인쇄(interactive 아님)는 이것을 그대로 받아 **곧바로** 그린다 —
 * 브라우저 인쇄(Ctrl+P)는 beforeprint 한 번 안에 그려야 해서 서버를 다시 부를 틈이 없고, 화면에서 고른 기간과도 같아야 한다.
 */
let shared: { range: Range; custom: { start: string; end: string } | null; data: SkillMap; left: boolean } | null = null;

export default function SkillTimelineMap({ show, interactive, left, extra }: {
  show: (name: string) => string; interactive: boolean; left: boolean; extra?: ReactNode;
}) {
  const reuse = shared && shared.left === left ? shared : null;
  const [range, setRange] = useState<Range>(reuse?.range ?? "5");
  const [custom, setCustom] = useState<{ start: string; end: string } | null>(reuse?.custom ?? null);
  const [data, setData] = useState<SkillMap | null>(!interactive ? reuse?.data ?? null : null);
  const [picked, setPicked] = useState<SkillMapItem | null>(null);

  const thisYear = data?.this_year ?? String(new Date().getFullYear());
  const span = (): { start: string; end: string } | null => {
    if (range === "custom") return custom;
    if (range === "all") return null;
    return { start: String(Number(thisYear) - Number(range) + 1), end: thisYear };
  };
  const want = span();
  useEffect(() => {
    if (!interactive && data) return;   // 인쇄 — 화면 맵의 자료 그대로
    api.teamSkillsMap(want?.start, want?.end, left).then((got) => {
      setData(got);
      if (interactive) shared = { range, custom, data: got, left };
    }).catch((error: Error) => notifyError(error.message));
  }, [range, custom?.start, custom?.end, left]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <section className="card ts-map-card" data-testid="ts-map"><p className="muted">역량 · 기술 맵을 읽는 중…</p></section>;
  const all = [...data.skills, ...data.tools];
  const count = (st: Status) => all.filter((it) => statusOf(it, data.end) === st).length;
  const yearChoices: string[] = [];
  for (let y = Number(data.min_year || thisYear); y <= Number(thisYear); y += 1) yearChoices.push(String(y));
  const endLabel = data.end === thisYear ? "올해" : `${data.end}년`;

  return (
    <section className="card ts-map-card" data-testid="ts-map">
      <div className="card-head">
        <h2>역량 · 기술 맵 <span className="muted ts-map-sub">— 언제 생겨서 지금 얼마나 단단한가</span></h2>
        {interactive && (
          <div className="ts-map-tools">
            <div className="ts-map-range" role="group" aria-label="맵 기간" data-testid="ts-map-range">
              {([["3", "최근 3년"], ["5", "최근 5년"], ["all", "전체"]] as [Range, string][]).map(([key, label]) => (
                <button key={key} type="button" className={range === key ? "on" : ""} aria-pressed={range === key}
                  onClick={() => { setRange(key); setPicked(null); }}>{label}</button>
              ))}
              <button type="button" className={range === "custom" ? "on" : ""} aria-pressed={range === "custom"}
                onClick={() => { setRange("custom"); setCustom(custom ?? { start: data.start, end: data.end }); setPicked(null); }}>직접 입력</button>
            </div>
            {range === "custom" && custom && (
              <span className="ts-map-custom" data-testid="ts-map-custom">
                <select aria-label="시작 해" value={custom.start} onChange={(e) => setCustom({ start: e.target.value, end: e.target.value > custom.end ? e.target.value : custom.end })}>
                  {yearChoices.map((y) => <option key={y}>{y}</option>)}
                </select>
                ~
                <select aria-label="끝 해" value={custom.end} onChange={(e) => setCustom({ end: e.target.value, start: e.target.value < custom.start ? e.target.value : custom.start })}>
                  {yearChoices.map((y) => <option key={y}>{y}</option>)}
                </select>
              </span>
            )}
          </div>
        )}
      </div>
      <p className="ts-map-summary" data-testid="ts-map-summary">
        <b>{data.end}년</b> — 새로 생김 <b className="ts-st-new">{count("new")}</b> · 늘어남 <b className="ts-st-up">{count("up")}</b> · 약해짐 <b className="ts-st-down">{count("down")}</b> · {endLabel} 없음 <b className="ts-st-gone">{count("gone")}</b>
        <span className="muted"> (지난해 대비 가진 사람 수 · 역량 + 보유 기술 · 글자 색과 같은 셈)</span>
      </p>
      {extra}
      <div className="ts-maps">
        <OneMap title="역량 맵" testId="ts-map-skills" items={data.skills} data={data} groupLabel={axisLabel} show={show} interactive={interactive}
          picked={picked} onPick={setPicked} />
        <OneMap title="기술 맵" testId="ts-map-tools" items={data.tools} data={data} groupLabel={(g) => g || "층 없음"} show={show} interactive={interactive}
          picked={picked} onPick={setPicked} />
      </div>
      <p className="hint ts-map-legend">
        <b>가로</b> 처음 나타난 해 · <b>세로</b> {data.end}년에 가진 사람 수(위 = 강점, 아래 = 약점) · <b>글자 크기</b> 기간 안 경험 수 네 단계(<span className="ts-map-size s1">1건</span> · <span className="ts-map-size s2">2~3</span> · <span className="ts-map-size s3">4~6</span> · <span className="ts-map-size s4">7건+</span>) · <b>글자 색</b>{" "}
        <span className="ts-st-new">새로</span> · <span className="ts-st-up">▲ 늘어남</span> · <span className="ts-st-same">그대로</span> · <span className="ts-st-down">▼ 약해짐</span> · <span className="ts-st-gone">없음</span>
        {" "}· <b>넓이</b> 칸마다 쓰인 역량 · 기술 수. 세는 것은 구조화 · 확정 경험(보유 기술은 과제의 담당과 역할도).
        {interactive && " 글자에 마우스를 올리면 해마다 흐름, 누르면 근거."}
      </p>
      {interactive && picked && <Uses item={picked} show={show} onClose={() => setPicked(null)} />}
    </section>
  );
}

function OneMap({ title, testId, items, data, groupLabel, show, interactive, picked, onPick }: {
  title: string; testId: string; items: SkillMapItem[]; data: SkillMap; groupLabel: (g: string) => string;
  show: (name: string) => string; interactive: boolean; picked: SkillMapItem | null; onPick: (item: SkillMapItem | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // 405 — 인쇄(interactive 아님)는 보이지 않는 자리에서 그려져 폭을 잴 수 없다 → 정한 폭으로 그리고 viewBox 로 쪽 폭에 맞춘다
  const [width, setWidth] = useState(PRINT_W);
  const [group, setGroup] = useState("");
  const [hover, setHover] = useState<Placed | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !interactive) return;
    const update = () => setWidth(Math.max(320, Math.floor(el.clientWidth)));
    update();
    const watch = new ResizeObserver(update);
    watch.observe(el);
    return () => watch.disconnect();
  }, [interactive]);

  const groups = [...new Set(items.map((it) => it.group))];
  const shown = group ? items.filter((it) => it.group === group) : items;
  const minFirst = items.reduce((m, it) => (!m || it.first < m ? it.first : m), "");
  const cols = useMemo(() => columnsOf(data.start, data.end, minFirst), [data.start, data.end, minFirst]);
  const left = 44, right = 8, top = 10;
  const colW = (width - left - right) / cols.length;
  const colOf = (item: SkillMapItem) => {
    const i = cols.findIndex((c) => c.years.includes(item.first));
    return i < 0 ? 0 : i;
  };
  const maxPeople = Math.max(6, ...shown.map((it) => peopleIn(it, data.end)));
  const yOf = (p: number) => (p <= 0 ? top + PLOT_H - 14 : top + PLOT_H - 30 - ((Math.min(p, maxPeople) - 1) / Math.max(1, maxPeople - 1)) * (PLOT_H - 60));
  const ticks = maxPeople <= 6 ? [1, 2, 3, 4, 5, 6] : [1, Math.round(maxPeople / 3), Math.round((maxPeople * 2) / 3), maxPeople];

  // 글자 놓기 — 경험이 많은 것부터, 겹치면 위아래 · 옆으로
  const { placed, hidden } = useMemo(() => {
    const out: Placed[] = [];
    const missed = new Map<number, number>();
    const hit = (r: { x: number; y: number; w: number; h: number }) => out.some((q) => r.x < q.x + q.w + 6 && q.x < r.x + r.w + 6 && r.y < q.y + q.h && q.y < r.y + r.h);
    const allYears = cols.flatMap((c) => c.years);
    const sorted = [...shown].sort((a, b) => expIn(b, allYears) - expIn(a, allYears) || a.name.localeCompare(b.name));
    for (const item of sorted) {
      const status = statusOf(item, data.end);
      const now = peopleIn(item, data.end);
      const exp = expIn(item, allYears);
      const step = stepOf(exp);
      const weight = step.weight;
      const label = (MARK[status] ?? "") + item.name;
      let fs = step.fs;
      let w = textWidth(label, fs, weight);
      while (w > colW - 8 && fs > 10) { fs -= 0.5; w = textWidth(label, fs, weight); }
      w = Math.min(w, colW - 6);
      const h = fs + 3;
      const i = colOf(item);
      const cx = left + colW * i + colW / 2;
      const cy = yOf(now);
      const minY = now <= 0 ? top + PLOT_H - 28 : top;
      const maxY = now <= 0 ? top + PLOT_H : top + PLOT_H - 30;
      let found: Placed | null = null;
      search: for (let d = 0; d < 140; d += 3) {
        for (const dy of d ? [-d, d] : [0]) {
          for (const dx of [0, -colW / 6, colW / 6, -colW / 3, colW / 3]) {
            const r = { x: cx - w / 2 + dx, y: cy - h / 2 + dy, w, h };
            if (r.x < left + colW * i + 3 || r.x + r.w > left + colW * (i + 1) - 3 || r.y < minY || r.y + r.h > maxY) continue;
            if (!hit(r)) { found = { item, status, ...r, fs, weight, label }; break search; }
          }
        }
      }
      if (found) out.push(found);
      else missed.set(i, (missed.get(i) ?? 0) + 1);
    }
    return { placed: out, hidden: missed };
  }, [shown, cols, colW, data.end]); // eslint-disable-line react-hooks/exhaustive-deps

  // 넓이 — 칸마다 쓰인 것(그 칸의 해 중 한 해라도 사람이 있던 것) · 경험 수
  const breadth = cols.map((c) => ({
    n: shown.filter((it) => c.years.some((y) => peopleIn(it, y) > 0)).length,
    exp: shown.reduce((sum, it) => sum + expIn(it, c.years), 0),
  }));
  const maxN = Math.max(1, ...breadth.map((b) => b.n));
  const barTop = top + PLOT_H + 26;
  const height = barTop + 30;
  const nowCol = cols.length - 1;
  const gone = data.end === data.this_year ? "올해 없음" : `${data.end} 없음`;

  return (
    <div className="ts-map-one" data-testid={testId}>
      <div className="ts-map-head">
        <h3>{title} <span className="muted">{shown.length}개</span></h3>
        {interactive && groups.length > 1 && (
          <div className="ts-map-chips" role="group" aria-label={`${title} 좁히기`}>
            <button type="button" className={group === "" ? "chip on" : "chip"} aria-pressed={group === ""} onClick={() => setGroup("")}>전체</button>
            {groups.map((g) => (
              <button key={g} type="button" className={group === g ? "chip on" : "chip"} aria-pressed={group === g} onClick={() => setGroup(g)}>{groupLabel(g)}</button>
            ))}
          </div>
        )}
      </div>
      <div className="ts-map-plot" ref={box} onMouseLeave={() => setHover(null)}>
        {shown.length === 0 ? <p className="muted">이 기간에 센 것이 없습니다.</p> : (
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={hover ? "dim" : undefined} role="img" aria-label={`${title} — 가로 처음 나타난 해, 세로 ${data.end}년에 가진 사람 수`}>
            <rect x={left + colW * nowCol} y={top} width={colW} height={PLOT_H} className="ts-map-now" rx={6} />
            <rect x={left} y={top + PLOT_H - 28} width={width - left - right} height={28} className="ts-map-band" rx={4} />
            <text x={left + 6} y={top + PLOT_H - 10} className="ts-map-axis">{gone}</text>
            {ticks.map((p) => (
              <g key={p}>
                <line x1={left} x2={width - right} y1={yOf(p)} y2={yOf(p)} className="ts-map-grid" strokeDasharray={p === 1 ? undefined : "2 4"} />
                <text x={left - 6} y={yOf(p) + 4} textAnchor="end" className="ts-map-axis">{p === maxPeople && maxPeople === 6 ? "6+" : p}명</text>
              </g>
            ))}
            <text x={2} y={top + 10} className="ts-map-axis">강점↑</text>
            <text x={2} y={yOf(1) + 20} className="ts-map-axis ts-st-down">약점↓</text>
            {cols.map((c, i) => (
              <g key={c.label}>
                <line x1={left + colW * i} x2={left + colW * i} y1={top} y2={top + PLOT_H} className="ts-map-grid" />
                <text x={left + colW * i + colW / 2} y={top + PLOT_H + 16} textAnchor="middle" className={i === nowCol ? "ts-map-year now" : "ts-map-year"}>{c.label}</text>
                {(hidden.get(i) ?? 0) > 0 && <text x={left + colW * (i + 1) - 4} y={top + 12} textAnchor="end" className="ts-map-axis" data-testid="ts-map-more">외 {hidden.get(i)}개</text>}
              </g>
            ))}
            {placed.map((p) => (
              <text key={`${p.item.kind}-${p.item.name}`} x={p.x} y={p.y + p.fs - 1} fontSize={p.fs} fontWeight={p.weight}
                className={`ts-map-word ts-st-${p.status}${picked?.name === p.item.name && picked.kind === p.item.kind ? " picked" : ""}${hover?.item === p.item ? " hover" : ""}`}
                textDecoration={p.status === "gone" ? "line-through" : undefined}
                data-name={p.item.name} data-status={p.status} data-testid="ts-map-word" textLength={p.w < textWidth(p.label, p.fs, p.weight) - 1 ? p.w : undefined}
                onMouseEnter={interactive ? () => setHover(p) : undefined}
                onClick={interactive ? () => onPick(picked?.name === p.item.name && picked.kind === p.item.kind ? null : p.item) : undefined}>
                <title>{`${p.item.name} · 처음 ${p.item.first} · ${data.end} ${peopleIn(p.item, data.end)}명 · 경험 ${expIn(p.item, cols.flatMap((c) => c.years))}건`}</title>
                {p.label}
              </text>
            ))}
            <text x={2} y={barTop + 13} className="ts-map-axis">넓이</text>
            {breadth.map((b, i) => {
              const bw = Math.max(2, (colW - 70) * (b.n / maxN));
              const x = left + colW * i + 8;
              return (
                <g key={i} data-testid="ts-map-breadth">
                  <rect x={x} y={barTop + 2} width={bw} height={13} rx={3} className={i === nowCol ? "ts-map-bar now" : "ts-map-bar"} />
                  <text x={x + bw + 5} y={barTop + 13} className="ts-map-axis">{b.n}개 · {b.exp}건</text>
                </g>
              );
            })}
          </svg>
        )}
        {interactive && hover && <Tip p={hover} data={data} cols={cols} show={show} width={width} />}
      </div>
      <p className="muted ts-map-foot">{cols[0].label} {breadth[0]?.n ?? 0}개 → {cols[nowCol].label} {breadth[nowCol]?.n ?? 0}개 · {data.end}년 2명 이상 가진 것 {shown.filter((it) => peopleIn(it, data.end) >= 2).length}개</p>
    </div>
  );
}

function Tip({ p, data, cols, show, width }: { p: Placed; data: SkillMap; cols: Column[]; show: (n: string) => string; width: number }) {
  const years = cols.flatMap((c) => c.years);
  const prev = String(Number(data.end) - 1);
  const counts = years.map((y) => peopleIn(p.item, y));
  const max = Math.max(1, ...counts);
  const W = 220, H = 40;
  const pts = counts.map((n, i) => `${8 + (i * (W - 16)) / Math.max(1, years.length - 1)},${H - 6 - (n / max) * (H - 14)}`).join(" ");
  const now = p.item.years[data.end];
  const left = Math.min(Math.max(0, p.x + p.w / 2 - 130), width - 270);
  const above = p.y > 150;
  return (
    <div className="ts-map-tip" data-testid="ts-map-tip" style={{ left, top: above ? p.y - 8 : p.y + p.h + 8, transform: above ? "translateY(-100%)" : undefined }}>
      <b>{p.item.name}</b> <span className="muted">· {p.item.kind} · 처음 {p.item.first}{p.item.first_people.length ? ` (${p.item.first_people.map(show).join(", ")})` : ""}</span>
      <svg width={W} height={H + 10} className="ts-map-spark" aria-hidden>
        <polyline points={pts} />
        {years.map((y, i) => <text key={y} x={8 + (i * (W - 16)) / Math.max(1, years.length - 1)} y={H + 8} textAnchor="middle">{y.slice(2)}</text>)}
      </svg>
      <div>{data.end} 경험 {now?.exp ?? 0}건 · {now?.people.length ?? 0}명{now?.people.length ? `(${now.people.map(show).join(" · ")})` : ""}
        {" "}<span className={`ts-st-${p.status}`}>{MARK[p.status] ?? ""}{STATUS_LABEL[p.status]} — 지난해 {peopleIn(p.item, prev)}명</span></div>
    </div>
  );
}

function Uses({ item, show, onClose }: { item: SkillMapItem; show: (n: string) => string; onClose: () => void }) {
  const people = [...new Set(Object.values(item.years).flatMap((y) => y.people))];
  return (
    <div className="ts-uses ts-map-uses" data-testid="ts-map-uses">
      <div className="card-head">
        <b>{item.name}</b>
        <button type="button" className="ghost small" onClick={onClose} aria-label="근거 닫기">닫기</button>
      </div>
      <p className="muted">{item.kind} · 처음 {item.first} · 기간 안 {people.length}명({people.map(show).join(", ")})</p>
      <ul>
        {item.uses.map((u, i) => (
          <li key={i}>{u.year} · {show(u.person)} · {u.kind === "project" ? "과제" : "경험"}{" "}
            <a href={u.kind === "project" ? projectLink(u.id) : experienceLink(u.id)}>{u.title}</a></li>
        ))}
        {item.uses.length === 0 && <li className="muted">근거 목록이 없습니다.</li>}
      </ul>
    </div>
  );
}

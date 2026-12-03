import { type ReactNode, useEffect, useState } from "react";
import Modal from "./Modal";
import { api, isForbidden } from "../api";
import { renderMarkdown } from "../markdown";
import { attempt, notifyError } from "../notify";
import { experienceLink, projectLink } from "../nav";
import type { Candidates, EducationView, PersonShape, Growth, GrowthGoal, Snapshot, SnapshotCompare, SnapshotItem, Succession, SuccessionPlan } from "../types";
import LeftTag from "./LeftTag";
import { isGone } from "../people";
import InlineRetry from "./InlineRetry";

/**
 * 292 2차 — 팀장이 "그래서 누구를 · 언제까지 · 어떻게" 를 적고, 나중에 됐는지 보는 칸.
 *
 * * G 해마다 남기는 기록 — [올해 기록 남기기] · 기록 보기 · 지난해 말 기록 ↔ 지금(변화 카드 위).
 * * B 승계 · 짝 계획 — 위험 카드 · 떠나면 잃는 것의 [계획으로] → 배울 사람 · 방법 · 기한. 배울 사람에게 경험이 생기면 저절로 "됨".
 * * C 개인 육성 목표 — 면담 탭에서 사람마다 해마다 키울 역량 1 ~ 3개. 팀원은 자기 것을 보기만.
 * 모두 팀장이 득과 실을 판단하는 자료 — 수준 · 점수 없음, 평가에 쓰지 않는다(292 J).
 */

// ── G 해마다 남기는 기록 ──────────────────────────────────────────────────────

export function SnapshotBar({ items, year, onSaved }: { items: SnapshotItem[]; year: string; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Snapshot | null>(null);
  const has = items.some((item) => item.year === year);
  async function save() {
    if (has && !window.confirm(`${year}년 기록이 이미 있습니다. 지금 그림으로 다시 남길까요? (이전 것은 이전 버전에 남습니다)`)) return;
    setBusy(true);
    const done = await attempt(() => api.saveSnapshot(year));
    setBusy(false);
    if (done) onSaved();
  }
  async function view(y: string) {
    try {
      setOpen(await api.snapshot(y));
    } catch (error) {
      notifyError((error as Error).message);
    }
  }
  return (
    <div className="ts-snapshots" data-testid="ts-snapshots">
      <button type="button" className="ghost" disabled={busy} onClick={() => void save()} data-testid="ts-snapshot-save">
        {has ? `${year}년 기록 다시 남기기` : `${year}년 기록 남기기`}
      </button>
      <span className="muted">남긴 기록</span>
      {items.length === 0 ? <span className="muted">없음 — 12월에 한 번 남기면 다음 해에 "그때 ↔ 지금" 을 견줍니다.</span>
        : items.map((item) => (
          <button key={item.year} type="button" className="link-button" onClick={() => void view(item.year)}
            title={`${item.saved_at.replace("T", " ").slice(0, 16)}${item.auto ? " · 저절로 남김" : ""}`}>
            {item.year}{item.auto ? "(저절로)" : ""}
          </button>
        ))}
      {open && (
        <Modal label={`${open.year} 팀 역량 기록`} onClose={() => setOpen(null)} className="ts-snapshot-view" testId="ts-snapshot-view">
            <div className="card-head">
              <h3>{open.year}년 팀 역량 기록 <span className="muted">{open.saved_at.replace("T", " ").slice(0, 16)}{open.auto ? " · 저절로" : ""}</span></h3>
              <button type="button" className="ghost small" onClick={() => setOpen(null)}>닫기</button>
            </div>
            <div className="markdown-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(open.body) }} />
        </Modal>
      )}
    </div>
  );
}

/** 변화 카드 위 — 지난해 말 기록 ↔ 지금(가진 사람 수로) */
export function SnapshotCompareLine({ cmp, chip, show }: {
  cmp: SnapshotCompare; chip: (name: string, kind: "skill" | "tool", note?: string) => JSX.Element; show: (n: string) => string;
}) {
  const s = cmp.skills;
  const t = cmp.tools;
  return (
    <div className="ts-snap-cmp" data-testid="ts-snapshot-compare">
      <p className="ts-answer">
        <span className="ts-tag small">기준</span> <b>{cmp.year}년 말 기록</b> ↔ 지금 —
        사람 {cmp.people.last}→{cmp.people.this} · 역량 새로 <b>{s.counts.new}</b> · 사라짐 <b>{s.counts.lost}</b> · 가진 사람 늘어남 <b>{s.counts.up}</b> · 줄어듦 <b>{s.counts.down}</b>
        {" "}· 혼자만 가진 것 {cmp.only_one.last}→{cmp.only_one.this}
      </p>
      <dl className="ts-change-mini">
        {s.new.length + t.new.length > 0 && <><dt>새로 가짐</dt><dd>{[...s.new.slice(0, 4).map((x) => chip(x, "skill")), ...t.new.slice(0, 2).map((x) => chip(x, "tool"))]}</dd></>}
        {s.lost.length + t.lost.length > 0 && <><dt>사라짐</dt><dd>{[...s.lost.slice(0, 4).map((x) => chip(x, "skill")), ...t.lost.slice(0, 2).map((x) => chip(x, "tool"))]}</dd></>}
        {s.up.length > 0 && <><dt>사람 늘어남</dt><dd>{s.up.slice(0, 4).map((x) => chip(x.name, "skill", `${x.last}→${x.this}명`))}</dd></>}
        {cmp.only_one.resolved.length > 0 && <><dt>혼자만 → 풀림</dt><dd className="muted">{cmp.only_one.resolved.slice(0, 4).join(", ")}</dd></>}
        {(cmp.people.joined.length > 0 || cmp.people.left.length > 0) && (
          <><dt>사람</dt><dd className="muted">{cmp.people.joined.length ? `들어옴 ${cmp.people.joined.map(show).join(", ")}` : ""}{cmp.people.joined.length && cmp.people.left.length ? " · " : ""}{cmp.people.left.length ? `빠짐 ${cmp.people.left.map(show).join(", ")}` : ""}</dd></>
        )}
      </dl>
      <p className="muted ts-snap-note">아래 숫자는 경험 날짜로 센 올해 ↔ 지난해입니다.</p>
    </div>
  );
}

// ── B 승계 · 짝 계획 ──────────────────────────────────────────────────────────

export interface PlanSeed { kind: "역량" | "보유 기술"; name: string; holders: string[]; candidates: string[] }

export function useSuccession(): [Succession | null, () => void, string | null] {
  const [data, setData] = useState<Succession | null>(null);
  // 333 — 못 불러오면 카드가 말없이 사라지지 않게 그 까닭을 돌려준다(권한이 없는 것은 그대로 숨김)
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    api.succession().then((d) => { setData(d); setError(null); })
      .catch((err: Error) => { setData(null); setError(isForbidden(err) ? null : err.message); });
  };
  useEffect(load, []);
  return [data, load, error];
}

/** 위험 줄 옆 — 진행 중인 계획이 있으면 "계획 있음 · 이준호 · 2027-06", 없으면 [계획으로] */
export function PlanTag({ plans, kind, name, show, onPlan }: {
  plans: SuccessionPlan[]; kind: string; name: string; show: (n: string) => string; onPlan?: () => void;
}) {
  const found = plans.find((p) => p.state === "진행" && p.kind === kind && p.name === name);
  if (found) return <span className={`ts-plan-tag${found.overdue ? " overdue" : ""}`} title={found.note || undefined}>계획 있음 · {show(found.learner)} · {found.due.slice(0, 7)}</span>;
  if (!onPlan) return null;
  return <button type="button" className="link-button ts-plan-add" onClick={onPlan}>계획으로</button>;
}

/** 396 — [새 계획]에서 적은 역량 · 보유 기술의 "가진 사람"을 찾는 표(팀역량 자료에서) */
export interface HolderIndex { 역량: Record<string, string[]>; "보유 기술": Record<string, string[]> }

const holderKey = (text: string) => text.replace(/\s+/g, "").toLowerCase();

export function SuccessionCard({ data, people, leader, show, seed, onSeedUsed, onChanged, holderIndex, periodLabel }: {
  data: Succession | null; people: string[]; leader?: string; show: (n: string) => string; seed: PlanSeed | null; onSeedUsed: () => void; onChanged: () => void;
  holderIndex?: HolderIndex; periodLabel?: string;
}) {
  const blank: { kind: "역량" | "보유 기술"; name: string; holders: string[]; learner: string; way: string; due: string; note: string } =
    { kind: "역량", name: "", holders: [], learner: "", way: "짝 과제", due: "", note: "" };
  const [form, setForm] = useState<typeof blank | null>(null);
  const [candidates, setCandidates] = useState<string[]>([]);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => {
    if (!seed) return;
    // 미리 고르는 배울 사람은 팀원 후보 첫째(팀장은 건너뜀 — 고르려면 목록에서 직접)
    setForm({ ...blank, kind: seed.kind, name: seed.name, holders: seed.holders, learner: seed.candidates.find((n) => n !== leader) ?? "" });
    setCandidates(seed.candidates);
    onSeedUsed();
    window.setTimeout(() => document.querySelector("[data-testid=ts-succession]")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }, [seed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;
  // 396 — 직접 적은 이름으로 가진 사람을 찾는다(띄어쓰기 · 대소문자 무시). 전에는 [계획으로]에서 시작할 때만 채워졌다
  const findHolders = (kind: "역량" | "보유 기술", name: string): string[] => {
    const table = holderIndex?.[kind] ?? {};
    const key = holderKey(name);
    const hit = Object.keys(table).find((known) => holderKey(known) === key);
    return hit ? table[hit] : [];
  };
  const setWhat = (kind: "역량" | "보유 기술", name: string) => {
    if (!form) return;
    const holders = findHolders(kind, name);
    setForm({ ...form, kind, name, holders, learner: holders.includes(form.learner) ? "" : form.learner });
  };
  const knownNames = form ? Object.keys(holderIndex?.[form.kind] ?? {}) : [];
  async function add() {
    if (!form) return;
    const made = await attempt(() => api.addPlan({ ...form, due: form.due || undefined }));
    if (made) { setForm(null); onChanged(); }
  }
  async function change(plan: SuccessionPlan, patch: Partial<SuccessionPlan>) {
    // 348 — 연 때의 지문(다른 창에서 먼저 고쳤으면 409)
    if (await attempt(() => api.updatePlan(plan.id, { ...patch, ...(plan.rev ? { base_rev: plan.rev } : {}) }))) onChanged();
  }
  async function remove(plan: SuccessionPlan) {
    if (!window.confirm(`${plan.name} → ${plan.learner} 계획을 지울까요? (이전 버전에는 남습니다)`)) return;
    if (await attempt(() => api.deletePlan(plan.id))) onChanged();
  }
  const open = data.plans.filter((p) => p.state === "진행");
  const closed = data.plans.filter((p) => p.state !== "진행");
  const row = (p: SuccessionPlan) => (
    <tr key={p.id} className={p.overdue ? "ts-plan-overdue" : undefined} data-plan={p.id}>
      <td><span className="ts-tag small">{p.kind}</span> <b>{p.name}</b></td>
      <td>{p.holders.map(show).join(", ") || "—"} → <b>{show(p.learner)}</b><LeftTag name={p.learner} /></td>
      <td>{p.way}{p.note && <div className="muted">{p.note}</div>}</td>
      <td className={p.overdue ? "warn-text" : undefined}>{p.due}{p.overdue && " · 지남"}</td>
      <td>
        {p.state === "진행" ? <span className="muted">진행</span>
          : p.state === "됨" ? <span className="ts-plan-done">됨 {p.done_at}{p.done_by === "경험" && p.evidence
            ? <> · <a href={experienceLink(p.evidence.id)}>{p.evidence.title}</a></> : p.done_by === "직접" ? " · 직접 표시" : ""}</span>
          : <span className="muted">그만둠</span>}
      </td>
      <td className="ts-plan-actions">
        {p.state === "진행" ? (
          <>
            <button type="button" className="ghost small" onClick={() => void change(p, { state: "됨" })}>됨</button>
            <button type="button" className="ghost small" onClick={() => { const due = window.prompt("새 기한(YYYY-MM-DD)", p.due); if (due) void change(p, { due }); }}>기한</button>
            <button type="button" className="ghost small" onClick={() => void change(p, { state: "그만둠" })}>그만둠</button>
          </>
        ) : <button type="button" className="ghost small" onClick={() => void change(p, { state: "진행" })}>다시 진행</button>}
        <button type="button" className="ghost small danger" onClick={() => void remove(p)}>지우기</button>
      </td>
    </tr>
  );
  return (
    <section className="card ts-section" data-testid="ts-succession">
      <div className="card-head">
        <h3>승계 · 짝 계획 <span className="muted">진행 {data.counts["진행"] ?? 0} · 됨 {data.counts["됨"] ?? 0}{data.overdue ? ` · 기한 지남 ${data.overdue}` : ""}</span></h3>
        <button type="button" className={form ? "ghost on" : "ghost"} onClick={() => { setForm(form ? null : blank); setCandidates([]); }}>새 계획</button>
      </div>
      <p className="hint">혼자만 가진 것 · 떠나면 잃는 것을 <b>누가 언제까지</b> 배울지 적습니다. 위험 카드의 <b>[계획으로]</b>에서 시작하면 채워져 있습니다.
        배울 사람에게 그 역량 · 보유 기술의 경험(구조화 · 확정)이 생기면 <b>저절로 "됨"</b> 이 됩니다. 배울 사람 본인에게는 보이지 않습니다(팀장 화면).</p>
      {form && (
        <div className="ts-plan-form" data-testid="ts-plan-form">
          <label>구분
            <select value={form.kind} onChange={(e) => setWhat(e.target.value as typeof form.kind, form.name)}>
              <option value="역량">역량</option><option value="보유 기술">보유 기술</option>
            </select>
          </label>
          <label>무엇을 <input value={form.name} onChange={(e) => setWhat(form.kind, e.target.value)} placeholder="예: 공정 데이터 분석" aria-label="배울 것" list="ts-plan-names" /></label>
          {/* 396 — 팀에 있는 이름을 골라 쓰면 가진 사람이 바로 찾아진다 */}
          <datalist id="ts-plan-names">{knownNames.map((n) => <option key={n} value={n} />)}</datalist>
          <label>가진 사람 <span className={form.holders.length ? undefined : "muted"} data-testid="ts-plan-holders">
            {form.holders.map(show).join(", ") || (form.name.trim()
              ? `이 ${form.kind}의 경험이 있는 사람이 없습니다${periodLabel ? `(${periodLabel})` : ""} — 목록의 이름을 고르거나, 위 범위를 [전체]로 바꿔 보세요`
              : "무엇을 적으면 찾습니다")}
          </span></label>
          <label>배울 사람
            <select value={form.learner} onChange={(e) => setForm({ ...form, learner: e.target.value })} aria-label="배울 사람">
              <option value="">— 고르세요 —</option>
              {/* 323 — 떠난 사람은 새 계획의 배울 사람이 될 수 없다 */}
              {candidates.filter((n) => !isGone(n)).length > 0 && <optgroup label="후보(같은 묶음 · 층)">{candidates.filter((n) => !isGone(n)).map((n) => <option key={`c-${n}`} value={n}>{show(n)}</option>)}</optgroup>}
              <optgroup label="모두">{people.filter((n) => !form.holders.includes(n) && !isGone(n)).map((n) => <option key={n} value={n}>{show(n)}</option>)}</optgroup>
            </select>
          </label>
          <label>방법
            <select value={form.way} onChange={(e) => setForm({ ...form, way: e.target.value })}>{data.ways.map((w) => <option key={w}>{w}</option>)}</select>
          </label>
          <label>기한 <span className="muted">(비우면 {data.default_months}개월 뒤)</span>
            <input type="date" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} aria-label="기한" />
          </label>
          <label className="ts-plan-note">메모 <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="예: 불량 예측 과제에 짝으로" /></label>
          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setForm(null)}>취소</button>
            <button type="button" onClick={() => void add()} data-testid="ts-plan-save">계획 저장</button>
          </div>
        </div>
      )}
      {open.length === 0 && !form ? <p className="muted">진행 중인 계획이 없습니다.</p> : open.length > 0 && (
        <table className="grid ts-compact ts-plans"><thead><tr><th>무엇</th><th>가진 사람 → 배울 사람</th><th>방법</th><th>기한</th><th>상태</th><th /></tr></thead>
          <tbody>{open.map(row)}</tbody></table>
      )}
      {closed.length > 0 && (
        <>
          <button type="button" className="link-button" onClick={() => setShowDone((on) => !on)}>끝난 계획 {closed.length}개 {showDone ? "▴" : "▾"}</button>
          {showDone && <table className="grid ts-compact ts-plans"><tbody>{closed.map(row)}</tbody></table>}
        </>
      )}
    </section>
  );
}

// ── C 개인 육성 목표 ──────────────────────────────────────────────────────────

export function GrowthCard({ person, readonly }: { person: string; readonly: boolean }) {
  const [data, setData] = useState<Growth | null>(null);
  const [draft, setDraft] = useState<GrowthGoal[] | null>(null);
  const [skillNames, setSkillNames] = useState<string[]>([]);
  useEffect(() => {
    if (draft === null || skillNames.length) return;
    api.experienceSkills().then((d) => setSkillNames(d.dictionary.map((e) => e.name))).catch(() => undefined);
  }, [draft, skillNames.length]);
  const [showLast, setShowLast] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = () => {
    api.growth(person).then((d) => { setData(d); setLoadError(null); })
      .catch((err: Error) => { setData(null); setLoadError(isForbidden(err) ? null : err.message); });
  };
  useEffect(() => { setDraft(null); load(); }, [person]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return loadError ? <InlineRetry what="육성 목표" message={loadError} onRetry={load} /> : null;
  async function save() {
    if (!draft || !data) return;
    const goals = draft.filter((g) => g.skill.trim()).map(({ skill, way, note, mark }) => ({ skill, way, note, mark }));
    const saved = await attempt(() => api.saveGrowth(person, data.year, goals));
    if (saved) { setDraft(null); load(); }
  }
  const editing = draft !== null;
  const setGoal = (i: number, patch: Partial<GrowthGoal>) => setDraft((now) => (now ?? []).map((g, j) => (j === i ? { ...g, ...patch } : g)));
  return (
    <div className="card wide growth-card" data-testid="growth-card">
      <div className="card-head">
        <h3>{data.year} 육성 목표 <span className="muted">{data.goals.length ? `${data.goals.length}개 중 ${data.started}개 시작` : "아직 없음"}</span></h3>
        {!readonly && !editing && <button type="button" className="ghost small" onClick={() => setDraft(data.goals.length ? data.goals.map((g) => ({ ...g })) : [{ skill: "", way: "과제", note: "", mark: "" }])}>{data.goals.length ? "고치기" : "목표 적기"}</button>}
      </div>
      <p className="hint">
        {readonly ? "팀장과 면담에서 정한 올해 키울 역량입니다 — 보기만 됩니다." : <>사람마다 올해 키울 역량 <b>1 ~ {data.max}개</b>와 경로를 적습니다. 그 해 경험(구조화 · 확정)에 그 역량이 생기면 저절로 "시작함" 이 됩니다. 본인도 볼 수 있습니다 — 검색 · 내보내기 · 연말카드에는 넣지 않습니다.</>}
      </p>
      {editing ? (
        <div className="growth-form">
          {draft!.map((g, i) => (
            <div key={i} className="growth-row">
              <input list="growth-skills" value={g.skill} onChange={(e) => setGoal(i, { skill: e.target.value })} placeholder="역량 (사전에서 고름)" aria-label={`목표 ${i + 1} 역량`} />
              <select value={g.way} onChange={(e) => setGoal(i, { way: e.target.value })} aria-label={`목표 ${i + 1} 경로`}>{data.ways.map((w) => <option key={w}>{w}</option>)}</select>
              <input value={g.note} onChange={(e) => setGoal(i, { note: e.target.value })} placeholder="경로 메모 — 예: 불량 예측 과제에서" aria-label={`목표 ${i + 1} 메모`} />
              <select value={g.mark} onChange={(e) => setGoal(i, { mark: e.target.value as GrowthGoal["mark"] })} aria-label={`목표 ${i + 1} 표시`}>
                <option value="">표시 없음</option><option value="이룸">이룸</option><option value="미룸">미룸</option>
              </select>
              <button type="button" className="ghost small danger" onClick={() => setDraft((now) => (now ?? []).filter((_, j) => j !== i))}>빼기</button>
            </div>
          ))}
          <datalist id="growth-skills">{skillNames.map((n) => <option key={n} value={n} />)}</datalist>
          <div className="form-actions">
            <button type="button" className="ghost" disabled={draft!.length >= data.max} onClick={() => setDraft((now) => [...(now ?? []), { skill: "", way: "과제", note: "", mark: "" }])}>목표 더하기</button>
            <span className="grow" />
            <button type="button" className="ghost" onClick={() => setDraft(null)}>취소</button>
            <button type="button" onClick={() => void save()} data-testid="growth-save">저장</button>
          </div>
        </div>
      ) : data.goals.length === 0 ? <p className="muted">{readonly ? "올해 육성 목표가 아직 없습니다." : "올해 육성 목표가 없습니다 — 면담에서 정해 적어 두세요."}</p> : (
        <ul className="growth-list">
          {data.goals.map((g) => (
            <li key={g.skill}>
              <b>{g.skill}</b> <span className="muted">{g.way}{g.note ? ` · ${g.note}` : ""}</span>
              {g.mark ? <span className={`tag ${g.mark === "이룸" ? "growth-done" : ""}`}>{g.mark}</span>
                : g.started ? <span className="tag growth-started">시작함 · 경험 {g.experiences}{g.confirmed ? ` · 확정 ${g.confirmed}` : ""}</span>
                : <span className="tag">시작 전</span>}
              {(g.trained ?? []).length > 0 && (
                <span className="tag growth-trained" data-testid="growth-trained" title={(g.trained ?? []).map((t) => `${t.date} ${t.title}`).join("\n")}>
                  교육 다녀옴 · {(g.trained ?? [])[0].date.slice(5)} {(g.trained ?? [])[0].title}{(g.trained ?? []).length > 1 ? ` 외 ${(g.trained ?? []).length - 1}` : ""}
                </span>
              )}
              {(g.evidence ?? []).slice(0, 2).map((e) => <a key={e.id} className="growth-evidence" href={experienceLink(e.id)}>{e.title}</a>)}
            </li>
          ))}
        </ul>
      )}
      {data.last_year.goals.length > 0 && (
        <>
          <button type="button" className="link-button" onClick={() => setShowLast((on) => !on)}>{data.last_year.year} 목표 {data.last_year.goals.length}개 {showLast ? "▴" : "▾"}</button>
          {showLast && <ul className="growth-list muted">{data.last_year.goals.map((g) => <li key={g.skill}>{g.skill} · {g.way}{g.mark ? ` · ${g.mark}` : ""}</li>)}</ul>}
        </>
      )}
    </div>
  );
}

// ── D 과제 편성 도우미 ────────────────────────────────────────────────────────

/** 과제 · 접수 머리의 "필요 역량" 한 줄 + [후보 보기] — 팀장 화면만(팀원 PC 에는 후보 없음) */
export function NeedSkillsLine({ skills, owners, canSee }: { skills: string[]; owners: string[]; canSee: boolean }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Candidates | null>(null);
  if (skills.length === 0) return null;
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    try {
      setData(await api.candidates(skills));
    } catch (error) {
      notifyError((error as Error).message);
      setOpen(false);
    }
  }
  return (
    <div className="meta-line need-skills-line" data-testid="need-skills">
      <span className="muted">필요 역량</span>
      {skills.map((name) => <span key={name} className="tag need-skill-tag">{name}</span>)}
      {canSee && <button type="button" className="ghost small" aria-expanded={open} onClick={() => void toggle()}>후보 보기 {open ? "▴" : "▾"}</button>}
      {open && (
        <div className="candidates-panel" data-testid="candidates">
          {!data ? <span className="muted">찾는 중…</span> : data.people.length === 0 ? (
            <p className="muted">이 역량의 경험(구조화 · 확정)이 있는 사람이 없습니다 — 육성 목표나 승계 · 짝 계획으로 키울 사람을 정해 보세요.</p>
          ) : (
            <>
              <p className="hint">경험이 많은 · 최근인 사람이 위입니다. 숫자는 경험 수(수준 아님), "맡은 진행 과제" 는 바쁜 정도입니다. {data.missing.length > 0 && <b>아무도 없는 역량: {data.missing.join(", ")}</b>}</p>
              <table className="grid ts-compact candidates-table">
                {/* 320 — 구분 · 사람 · 맡은 진행 과제 · 가진 역량 · 역량 키우는 중 */}
                <thead><tr><th>구분</th><th>사람</th><th className="num">맡은 진행 과제</th><th>가진 역량({skills.length}개 중)</th><th title="올해 육성 목표 · 진행 중인 승계 · 짝 계획(배울 사람)으로 이 역량을 키우는 중">역량 키우는 중</th></tr></thead>
                <tbody>
                  {data.people.map((p) => (
                    <tr key={p.name} className={owners.includes(p.name) ? "is-owner" : undefined}>
                      {/* 319 — 띠지는 한 열에 세로로 줄 선다 */}
                      <td className="cand-marks">
                        {p.leader && <span className="tag leader-tag">팀장</span>}
                        {owners.includes(p.name) && <span className="tag">담당</span>}
                      </td>
                      <td className="cand-name">{p.name}</td>
                      <td className="num">{p.busy}</td>
                      <td>{p.has.length ? p.has.map((h) => <span key={h.skill} className="cand-has">{h.skill} <small className="muted">경험 {h.count} · {h.last || "기간 없음"}</small></span>) : <span className="muted">-</span>}</td>
                      <td>{p.growing.length > 0 && <span className="tag growth-started">육성 목표로 키우는 중</span>}{p.learning.length > 0 && <span className="tag">승계 계획의 배울 사람</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── E 교육 수요 · 효과 ────────────────────────────────────────────────────────

export function EducationCard({ show }: { show: (n: string) => string }) {
  const [data, setData] = useState<EducationView | null>(null);
  const [openSkill, setOpenSkill] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = () => {
    api.teamEducation().then((d) => { setData(d); setLoadError(null); })
      .catch((err: Error) => { setData(null); setLoadError(isForbidden(err) ? null : err.message); });
  };
  useEffect(load, []);
  if (!data) return loadError ? <InlineRetry what="교육 수요 · 효과" message={loadError} onRetry={load} /> : null;
  const late = data.effect.flatMap((e) => e.waiting.filter((w) => w.late).map((w) => ({ ...w, skill: e.skill })));
  return (
    <section className="card ts-section" data-testid="ts-education">
      <div className="card-head"><h3>교육 수요 · 효과 <span className="muted">교육 뒤 {Math.round(data.days / 30)}개월 안에 그 역량 경험이 생겼나</span></h3></div>
      <p className="hint">개인 역량 강화 활동 기록의 <b>관련 역량</b>으로 셉니다. 경험(구조화 · 확정)에 그 역량이 생기면 "쓰임" — 수준 · 평가가 아닙니다.
        {data.unlinked > 0 && <> 관련 역량이 빈 교육 <b>{data.unlinked}건</b>은 세지 않았습니다(팀원역량 → [기록]에서 채움).</>}</p>
      <div className="ts-half">
        <div className="ts-sub" data-testid="ts-edu-demand">
          <h4>교육 수요</h4>
          {/* 397 — 수요는 따로 적는 칸이 없다: 아래 두 곳에 적은 것이 저절로 모인다 */}
          <p className="hint" data-testid="ts-edu-demand-how">
            따로 적지 않습니다 — 세 곳에서 저절로 모입니다. ① 이 탭의 <b>목표 vs 지금</b> 카드에 적은 목표(팀이 갖출 사람 수)보다 가진 사람이 모자란 역량
            ② 팀원역량 → <b>[면담]</b> 탭의 <b>육성 목표</b>에서 경로를 <b>교육</b>으로 고른 역량(올해 아직 경험이 없는 것)
            ③ 진행 · 예정 과제의 <b>필요 역량</b>(과제 정보) 중 팀에 가진 사람이 0 ~ 1명인 역량.
          </p>
          {data.demand.length === 0 ? <p className="muted">목표가 모자라거나 교육으로 키우기로 한 역량이 없습니다.</p> : (
            <ul className="ts-edu-list">
              {data.demand.map((d) => (
                <li key={d.skill}><b>{d.skill}</b>
                  {d.gap > 0 && <span className="muted"> · 목표보다 {d.gap}명 모자람</span>}
                  {d.people.length > 0 && <span className="muted"> · 교육으로 키우기로 함: {d.people.map(show).join(", ")}</span>}
                  {/* 399 — 과제에 필요한데 가진 사람이 0 ~ 1명 */}
                  {(d.projects?.length ?? 0) > 0 && <span className="muted"> · 과제 {d.projects!.length}건에 필요({d.projects!.map((p) => <a key={p.id} href={projectLink(p.id)}>{p.id}</a>).reduce<ReactNode[]>((all, a, i) => (i ? [...all, ", ", a] : [a]), [])}) · 가진 사람 {(d.holders ?? []).length ? (d.holders ?? []).map(show).join(", ") : "없음"}</span>}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="ts-sub" data-testid="ts-edu-effect">
          <h4>교육은 쓰였나</h4>
          {data.effect.length === 0 ? <p className="muted">관련 역량을 적은 교육이 아직 없습니다.</p> : (
            <ul className="ts-edu-list">
              {data.effect.map((e) => (
                <li key={e.skill}>
                  <button type="button" className="link-button" aria-expanded={openSkill === e.skill} onClick={() => setOpenSkill(openSkill === e.skill ? "" : e.skill)}>
                    <b>{e.skill}</b></button> — 다녀온 사람 {e.attended.length} 중 <b>{e.used.length}</b>명이 그 뒤 경험
                  {openSkill === e.skill && (
                    <ul className="ts-edu-people">
                      {e.used.map((u) => <li key={u.person}>{show(u.person)} · {u.date} {u.title} → <a href={experienceLink(u.experience.id)}>{u.experience.title}</a></li>)}
                      {e.waiting.map((w) => <li key={w.person} className={w.late ? "warn-text" : "muted"}>{show(w.person)} · {w.date} {w.title} — {w.late ? "1년 지남 · 아직 안 쓰임" : "아직(1년 안)"}</li>)}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          {late.length > 0 && <p className="ts-line"><span className="ts-tag small">할 일</span> 교육 뒤 1년이 지났는데 아직 안 쓰인 {late.length}명 — {late.slice(0, 3).map((w) => `${show(w.person)}(${w.skill})`).join(", ")}{late.length > 3 ? " …" : ""} · 그 역량이 필요한 과제로 연결해 보세요</p>}
        </div>
      </div>
    </section>
  );
}

// ── I 사람 모양 ───────────────────────────────────────────────────────────────

export function PersonShapeCard({ person }: { person: string }) {
  const [period, setPeriod] = useState<"3y" | "all">("3y");
  const [data, setData] = useState<PersonShape | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = () => {
    api.personShape(person, period).then((d) => { setData(d); setLoadError(null); })
      .catch((err: Error) => { setData(null); setLoadError(isForbidden(err) ? null : err.message); });
  };
  useEffect(load, [person, period]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return loadError ? <InlineRetry what="역량 모양" message={loadError} onRetry={load} /> : null;
  const max = Math.max(1, ...data.axes.map((a) => a.experiences));
  return (
    <div className="card person-shape" data-testid="person-shape">
      <div className="card-head">
        <h3>{person} — 역량 모양 <span className="muted">축 {data.spread}개에 걸침 · 역량 {data.total_skills}가지</span></h3>
        <select aria-label="모양 범위" value={period} onChange={(e) => setPeriod(e.target.value as "3y" | "all")}>
          <option value="3y">최근 3년</option><option value="all">전체</option>
        </select>
      </div>
      <p className="hint">축마다 경험 수(막대)와 가진 역량 가짓수 — 한 축에 깊은지, 여러 축에 넓게 걸쳤는지. 다른 사람과 견주지 않습니다(구조화 · 확정 경험). <b>배운 것</b>은 교육 기록의 관련 역량 — 세지 않고 옆에 적습니다.</p>
      <ul className="shape-bars">
        {data.axes.map((a) => (
          <li key={a.axis} title={a.names.join(", ")}>
            <span className="shape-axis">{a.axis}</span>
            <span className="shape-bar"><span style={{ width: `${Math.round((a.experiences / max) * 100)}%` }} /></span>
            <span className="shape-num">경험 {a.experiences} · 역량 {a.skills}</span>
            {/* 310 C — 배운 것(교육 기록의 관련 역량) — 세지 않고 옆에 옅게 */}
            {(a.learned ?? []).length > 0 && (
              <span className="shape-learned" data-testid="shape-learned">배운 것: {(a.learned ?? []).join(", ")}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

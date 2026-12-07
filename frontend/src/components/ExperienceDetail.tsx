import { useEffect, useState } from "react";
import { CircleHelp, FileText, Tags, TriangleAlert } from "lucide-react";
import { api } from "../api";
import { getMe, isManager, isMember } from "../me";
import { notifyError } from "../notify";
import { backTarget, personLink, projectLink, setPageTitle } from "../nav";
import type { ConsistencyWarning, Experience, ExperienceQuant, ExperienceResponseFile, ExperienceSkill, SkillDictionary, SkillEntry } from "../types";
import { ConfirmBar, ConsistencyCard, QuestionAnswers, guessKind, type AnswerTarget } from "./ExperienceConfirm";
import IconTitle from "./IconTitle";
import QuantGuide from "./QuantGuide";
import { SkillTagBrowser, SkillTagInput, tagKey } from "./SkillTagPicker";
import { useEditedUnsaved, axisLabel } from "../util";

const AXES: ExperienceSkill["axis"][] = ["기술", "업무", "리더십", "문제해결"];
const KINDS: ExperienceQuant["baseline_kind"][] = ["비교", "집계", "조건", "미확인"];

/** 고칠 수 있는 칸만 — 저장할 때 이것을 보낸다 */
type Form = Pick<Experience, "title" | "start" | "end" | "role" | "kind" | "situation" | "goal" | "result_qual" | "impact" |
  "lesson" | "lesson_source" | "skills" | "quants"> & { actions: string; open_questions: string; tools: string };

function toForm(item: Experience): Form {
  return {
    title: item.title, start: item.start, end: item.end, role: item.role, kind: item.kind, situation: item.situation,
    goal: item.goal, result_qual: item.result_qual, impact: item.impact, lesson: item.lesson, lesson_source: item.lesson_source,
    skills: item.skills.map((skill) => ({ ...skill })), quants: item.quants.map((quant) => ({ ...quant })),
    actions: item.actions.join("\n"), open_questions: item.open_questions.join("\n"), tools: (item.tools ?? []).join(", "),
  };
}

const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/**
 * 412 — 확정에 걸리는 칸(서버 `check.confirm_ready` 1 ~ 4 와 같은 규칙을 지금 적힌 값으로 + 5 정합성 경고는 서버 값).
 * `marks` 는 주황 테두리를 칠 칸, `targets` 는 [확정하기 (n곳 남음)] 이 차례로 갈 자리(그 수가 n).
 */
export function confirmNeeds(form: Form, item: Experience): { marks: Map<string, string>; targets: string[] } {
  const marks = new Map<string, string>();
  const targets: string[] = [];
  if (item.status === "확정") return { marks, targets };
  const need = (key: string, tag = "확정에 필요") => { marks.set(key, tag); };
  for (const key of ["title", "role", "kind"] as const) {
    if (!String(form[key] ?? "").trim()) { need(key); targets.push(`exp-f-${key}`); }
  }
  const hasResult = form.quants.some((q) => q.metric.trim()) || Boolean(form.result_qual.trim());
  const filled = [Boolean(form.situation.trim()), lines(form.actions).length > 0, hasResult];
  if (filled.filter(Boolean).length < 2) {
    const empty = (["situation", "actions", "result"] as const).filter((_, i) => !filled[i]);
    empty.forEach((key) => need(key, "상황 · 행동 · 결과 중 둘 이상"));
    targets.push(`exp-f-${empty[0]}`);
  }
  if (lines(form.open_questions).length) { need("questions", "답하거나 지우기"); targets.push("exp-questions"); }
  form.quants.forEach((q, i) => {
    if (q.metric.trim() && q.baseline_kind === "미확인") { need(`quant:${i}`, "기준 종류 정하기"); targets.push(`exp-f-quant-${i}`); }
  });
  if (item.consistency.some((w) => !w.acknowledged)) { need("consistency", "고치거나 [확인함]"); targets.push("exp-consistency"); }
  return { marks, targets };
}

/**
 * 경험 상세 (TODO 257 · 253 의 2단계 — 원본 UX S-05 의 2단계 몫).
 *
 * 초안 · 구조화를 고친다(구조화는 고쳐도 구조화 — 3단계.md ⑨). [확정하기] · 정합성 경고(4단계)는 자리만 둔다.
 * 응답 되받기(TODO 258)로 만든 경험은 재료에 **AI 응답 원문**이 걸린다 — 눌러서 읽기 전용으로 본다.
 * 확인 필요는 본문 위(원본 원칙 4) — 남아 있으면 확정할 수 없다는 것을 늘 보이게.
 */
export default function ExperienceDetail({ id, back }: { id: string; back?: string | null }) {
  const [item, setItem] = useState<Experience | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [raw, setRaw] = useState<ExperienceResponseFile | null>(null);
  const [dictionary, setDictionary] = useState<SkillDictionary | null>(null);
  // 409 — [사전에서 고르기] 펼침: 더하기 · "사전에 없음" 줄 바꾸기
  const [browser, setBrowser] = useState<{ kind: "add" } | { kind: "replace"; index: number } | null>(null);
  // 412 — [확정하기 (n곳 남음)] 을 누를 때마다 다음 칸으로
  const [gotoAt, setGotoAt] = useState(0);
  const manager = isManager();
  // 팀원 보완 (TODO 262 · 5단계.md ⑦) — 팀원 PC 는 자기 경험의 초안 · 구조화만 고친다(확정 · 확인함 · 지우기는 팀장)
  // 296 — 확정한 경험은 누구도 바로 고치지 않는다(팀장도 [확정 풀기] 뒤에)
  const editable = Boolean(item && item.status !== "확정") && (manager || Boolean(item && isMember() && getMe().name === item.person));

  // 역량 사전 (TODO 260) — "사전에 없음" 의 [기존 역량으로 ▾] · 태그 입력 자동 완성이 쓴다
  useEffect(() => {
    if (!editable) return;
    api.experienceSkills().then(setDictionary).catch(() => setDictionary(null));
  }, [editable]);

  useEffect(() => {
    api
      .experience(id)
      .then((next) => {
        setItem(next);
        setForm(toForm(next));
        setPageTitle(`${next.id} ${next.title}`);
      })
      .catch((err: Error) => setError(err.message));
  }, [id]);

  const dirty = Boolean(item && form && JSON.stringify(form) !== JSON.stringify(toForm(item)));
  useEditedUnsaved(`experience:${id}`, dirty ? "1" : "0", "0", busy);

  if (error) return <section className="experience-detail"><div className="card"><p className="error">{error}</p></div></section>;
  if (!item || !form) return <section className="experience-detail"><p className="muted">불러오는 중…</p></section>;

  async function openRaw(name: string) {
    try {
      setRaw(await api.experienceResponse(item!.person, name));
    } catch (err) {
      notifyError((err as Error).message);
    }
  }

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm({ ...form, [key]: value });
  const setQuant = (index: number, patch: Partial<ExperienceQuant>) =>
    set("quants", form.quants.map((quant, i) => (i === index ? { ...quant, ...patch } : quant)));
  const setSkill = (index: number, patch: Partial<ExperienceSkill>) =>
    set("skills", form.skills.map((skill, i) => (i === index ? { ...skill, ...patch } : skill)));
  // 409 — 칸이 비었을 때 보일 "이 경험에 맞을 만한" 것: ① 이 경험 글(제목 · 상황 · 한 일 · 결과 …)에 이름 · 다른 이름이 나온 역량
  // ② 팀에서 많이 쓰는 역량. 이미 넣은 것은 뺀다
  const hints = (index: number): SkillEntry[] => {
    const all = dictionary?.dictionary ?? [];
    const taken = new Set(form.skills.filter((_, i) => i !== index).map((sk) => `${sk.axis}|${sk.name}`));
    const text = tagKey(Object.values(form).filter((v): v is string => typeof v === "string").join(" "));
    const inText = all.filter((d) => [d.name, ...d.aliases].some((label) => tagKey(label).length >= 2 && text.includes(tagKey(label))));
    const used = [...all].sort((a, b) => (dictionary?.usage[`${b.axis}|${b.name}`] ?? 0) - (dictionary?.usage[`${a.axis}|${a.name}`] ?? 0));
    const out: SkillEntry[] = [];
    for (const d of [...inText, ...used]) if (!taken.has(`${d.axis}|${d.name}`) && !out.includes(d)) out.push(d);
    return out.slice(0, 8);
  };

  async function save(): Promise<Experience | null> {
    if (!form || !item) return null;
    setBusy(true);
    try {
      const next = await api.updateExperience(item.id, {
        ...form, actions: lines(form.actions), open_questions: lines(form.open_questions),
        tools: form.tools.split(",").map((tool) => tool.trim()).filter(Boolean),
        skills: form.skills.filter((skill) => skill.name.trim()), quants: form.quants.filter((quant) => quant.metric.trim()),
        base_updated_at: item.updated_at,
      } as Partial<Experience> & { base_updated_at: string });
      setItem(next);
      setForm(toForm(next));
      setNotice("저장했습니다.");
      window.setTimeout(() => setNotice(""), 3000);
      return next;
    } catch (err) {
      notifyError((err as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** 서버가 돌려준 경험으로 바꾼다 — 고치던 칸이 없을 때만 부른다 */
  function adopt(next: Experience, message: string) {
    setItem(next);
    setForm(toForm(next));
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3000);
  }

  async function act(run: () => Promise<Experience>, message: string) {
    setBusy(true);
    try {
      adopt(await run(), message);
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function ack(warning: ConsistencyWarning) {
    if (dirty) {
      notifyError("고친 것을 먼저 저장하세요 — [확인함]은 저장한 내용에 붙습니다.");
      return;
    }
    void act(() => api.acknowledgeWarning(item!.id, warning.code, warning.key), `${warning.code} 을(를) 확인함으로 넘겼습니다.`);
  }

  /** 확인 필요 [반영] — 답을 고른 칸 끝에 덧붙이고 질문을 지운다(저장은 [저장]으로) */
  function applyAnswer(question: string, answer: string, target: AnswerTarget) {
    if (!form) return;
    const rest = lines(form.open_questions).filter((q) => q !== question).join("\n");
    const next: Form = { ...form, open_questions: rest };
    if (target.startsWith("quant:")) {
      const index = Number(target.slice(6));
      next.quants = form.quants.map((q, i) => (i === index ? { ...q, baseline: answer, baseline_kind: q.baseline_kind === "미확인" ? guessKind(answer) : q.baseline_kind } : q));
    } else if (target === "actions") {
      next.actions = [form.actions.trim(), answer].filter(Boolean).join("\n");
    } else {
      const key = target as "role" | "situation" | "goal" | "result_qual" | "impact" | "lesson";
      const old = String(form[key] ?? "").trim();
      next[key] = old ? (key === "role" || key === "impact" ? `${old} / ${answer}` : `${old}\n${answer}`) : answer;
    }
    setForm(next);
    setNotice("반영했습니다 — [저장]을 눌러야 남습니다.");
  }

  function dropQuestion(question: string) {
    if (!form) return;
    set("open_questions", lines(form.open_questions).filter((q) => q !== question).join("\n"));
  }

  async function addToDictionary(skill: ExperienceSkill) {
    if (!dictionary) return;
    try {
      await api.saveSettings({ skill_dictionary: [...dictionary.dictionary, { axis: skill.axis, name: skill.name, aliases: [] }] });
      setDictionary(await api.experienceSkills());
      setItem({ ...item!, skills_unknown: item!.skills_unknown.filter((name) => name !== skill.name) });
      setNotice(`역량 사전에 ‘${skill.name}’ 을(를) 더했습니다.`);
    } catch (err) {
      notifyError((err as Error).message);
    }
  }

  // 412 — 칸 표시 · 남은 곳
  const needs = confirmNeeds(form, item);
  // 정합성 경고(⑤)는 서버가 **저장된 글**로 센다 — 고친 것이 있으면 그 경고가 이미 풀렸을 수 있으니 [저장하고 확정]을 막지 않는다
  // (저장한 뒤 서버가 다시 세고, 남으면 저장만 하고 그 카드로 — saveAndConfirm)
  const left = dirty ? needs.targets.filter((t) => t !== "exp-consistency").length : needs.targets.length;
  const markOf = (key: string) => needs.marks.get(key);
  const needCls = (key: string, base = "") => [base, markOf(key) ? "need-fill" : ""].filter(Boolean).join(" ") || undefined;
  const needTag = (key: string) => markOf(key) ? <span className="need-tag">{markOf(key)}</span> : null;
  function gotoNeed() {
    if (!needs.targets.length) return;
    const id = needs.targets[gotoAt % needs.targets.length];
    setGotoAt(gotoAt + 1);
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const field = el.matches("input,textarea,select") ? el : el.querySelector<HTMLElement>("input,textarea,select,button");
    window.setTimeout(() => (field as HTMLElement | null)?.focus({ preventScroll: true }), 250);
  }
  /** 410 — [저장하고 확정]: 저장한 뒤 바로 확정. 저장하며 정합성 경고가 새로 생기면 저장만 하고 그 자리로 */
  async function saveAndConfirm() {
    const next = await save();
    if (!next) return;
    if (next.confirm_missing.length) {
      setNotice(`저장했습니다 — 확정 전에 남은 것: ${next.confirm_missing.join(" / ")}`);
      window.setTimeout(() => document.getElementById("exp-consistency")?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
      return;
    }
    await act(() => api.confirmExperience(next.id), "저장하고 확정했습니다.");
  }

  async function remove() {
    if (!item || !window.confirm(`${item.id} ${item.title} — 삭제 보관함으로 옮길까요? 번호는 다시 쓰지 않습니다.`)) return;
    try {
      await api.deleteExperience(item.id);
      window.location.hash = back ? backTarget(back).href : personLink(item.person);
    } catch (err) {
      notifyError((err as Error).message);
    }
  }

  const warnings = item.problems.filter((problem) => problem.level === "경고");
  const questions = lines(form.open_questions);
  return (
    <section className="experience-detail">
      {/* 293 — 실려 온 곳으로(팀 역량 · 정리함 · 이력…). 없을 때만 그 사람 이력 */}
      {back && !back.startsWith("person/") ? (
        <a className="back" href={backTarget(back).href}>← {backTarget(back).label}</a>
      ) : (
        <a className="back" href={back ? backTarget(back).href : personLink(item.person)}>← {item.person}의 이력</a>
      )}
      {/* 410 — 단추를 한 곳에(화면 위에 붙어 내려가도 보임): [저장] · [확정하기] | [지우기] */}
      {(editable || manager) && (
        <div className="exp-actionbar" data-testid="exp-actionbar">
          <span className="exp-actionbar-title"><span className="project-id">{item.id}</span> {item.title}</span>
          {dirty && <span className="exp-dirty" title="[저장]을 눌러야 남습니다">● 고친 것 있음</span>}
          {notice && <span className="hint notice">{notice}</span>}
          <span className="grow" />
          {editable && (
            <button type="button" className={dirty ? undefined : "ghost"} disabled={busy || !dirty} onClick={() => void save()} data-testid="exp-save-top">
              {busy ? "저장 중…" : "저장"}
            </button>
          )}
          {manager ? (
            <ConfirmBar item={item} dirty={dirty} busy={busy} left={left} onGoto={gotoNeed} onSaveConfirm={() => void saveAndConfirm()}
              onConfirm={() => void act(() => api.confirmExperience(item.id), "확정했습니다.")}
              onUnconfirm={() => void act(() => api.unconfirmExperience(item.id), "구조화로 되돌렸습니다.")} />
          ) : left > 0 && (
            <button type="button" className="ghost exp-confirm-left" onClick={gotoNeed} data-testid="confirm-goto"
              title="팀장이 확정하려면 채워야 하는 칸 — 누르면 그 칸으로">확정에 필요 {left}곳</button>
          )}
          {manager && <button type="button" className="ghost danger exp-remove" onClick={() => void remove()}>지우기</button>}
        </div>
      )}
      <div className="card experience-head">
        <div className="card-head">
          <h1>
            <span className="project-id">{item.id}</span> {item.title}
            <span className={`exp-status exp-${item.status}`}>{item.status}</span>
          </h1>
        </div>
        <p className="muted">
          {item.person}
          {item.project && (
            <> · 과제 {item.project_gone ? <span>{item.project} (지운 과제)</span> : <a href={projectLink(item.project)}>{item.project} {item.project_title}</a>}</>
          )}
          {item.edited_by_member_at && (
            <> · <span className="exp-member-edit" title="팀원이 자기 PC 에서 보완했습니다 — 확정하면 표시가 지워집니다">팀원이 고침 {item.edited_by_member_at.slice(5, 10)}</span></>
          )}
          {" "}· 만든 때 {item.created_at.slice(0, 10)}{item.created_by ? ` (${item.created_by})` : ""} · 출처 {item.source}
        </p>
        <p className="hint experience-stage">
          {item.status === "확정"
            ? <>팀장이 검토해 사실로 인정한 <b>확정</b> 경험입니다 — 업무 이력 파일에 들어갑니다. <b>고치려면 [확정 풀기]</b>로 구조화로 되돌린 뒤 고치고 다시 확정하세요.</>
            : item.status === "초안"
              ? <>지금은 <b>초안</b>입니다 — [AI 로 정리]로 다듬거나 손으로 채운 뒤, 조건 다섯이 맞으면 확정합니다.</>
              : <>AI 응답을 읽어 채운 <b>구조화</b> 경험입니다 — 검토하고 조건 다섯이 맞으면 확정합니다.</>}
        </p>
      </div>

      {/* 확인 필요 — 본문 위(원본 S-05) */}
      <div id="exp-questions" className={needCls("questions", questions.length ? "card experience-questions has" : "card experience-questions")}>
        <IconTitle icon={CircleHelp}>확인 필요 {questions.length}건 {needTag("questions")}</IconTitle>
        <p className="hint">답을 적고 <b>[반영]</b>하면 고른 칸에 들어가고 질문이 지워집니다. [해당 없음]은 질문만 지웁니다. 남아 있으면 확정할 수 없습니다.</p>
        <QuestionAnswers questions={questions} quants={form.quants} editable={editable} onApply={applyAnswer} onDrop={dropQuestion} />
        <textarea className="exp-lines" value={form.open_questions} readOnly={!editable} rows={Math.max(3, questions.length + 1)}
          onChange={(event) => set("open_questions", event.target.value)} aria-label="확인 필요" />
      </div>

      <div id="exp-consistency" className={needCls("consistency", "exp-consistency-wrap")}>
        <ConsistencyCard warnings={item.consistency} editable={manager} busy={busy} onAck={ack} />
      </div>

      {warnings.length > 0 && (
        <div className="card experience-warnings">
          <IconTitle icon={TriangleAlert}>검사 {warnings.length}건</IconTitle>
          <ul className="exp-warn-list">
            {warnings.map((problem, index) => <li key={index}>{problem.message}</li>)}
          </ul>
        </div>
      )}

      <div className="experience-columns">
        <div className="card experience-body">
          <IconTitle icon={FileText}>본문</IconTitle>
          <fieldset disabled={!editable} className="exp-fields">
            <label className={needCls("title")}>제목{needTag("title")}<input id="exp-f-title" value={form.title} onChange={(event) => set("title", event.target.value)} /></label>
            <div className="form-row">
              <label>시작<input value={form.start} placeholder="2026-03" onChange={(event) => set("start", event.target.value)} /></label>
              <label>끝<input value={form.end} placeholder="비우면 진행 중" onChange={(event) => set("end", event.target.value)} /></label>
              <label className={needCls("kind")}>구분{needTag("kind")}
                <select id="exp-f-kind" value={form.kind} onChange={(event) => set("kind", event.target.value)}>
                  <option value="">—</option><option>업무</option><option>업무 외</option>
                </select>
              </label>
            </div>
            <label className={needCls("role")}>역할{needTag("role")}<input id="exp-f-role" value={form.role} placeholder="본인이 한 일 / 다른 주체(팀원 · 외부 · 도구)가 한 일" onChange={(event) => set("role", event.target.value)} /></label>
            <label className={needCls("situation")}>상황{needTag("situation")}<textarea id="exp-f-situation" rows={3} value={form.situation} onChange={(event) => set("situation", event.target.value)} /></label>
            <label>목표<textarea rows={2} value={form.goal} onChange={(event) => set("goal", event.target.value)} /></label>
            <label className={needCls("actions")}>행동 <span className="muted">— 한 줄에 하나</span>{needTag("actions")}
              <textarea id="exp-f-actions" className="exp-lines" rows={4} value={form.actions} onChange={(event) => set("actions", event.target.value)} />
            </label>
            <div className={needCls("result", "exp-quants")}>
              <span className="exp-label">결과 · 정량 {needTag("result")}</span>
              <div className="table-scroll">
                <table className="grid exp-quant-table">
                  <thead><tr><th>지표</th><th>값</th><th>기준</th><th>종류</th><th>시점</th>{editable && <th />}</tr></thead>
                  <tbody>
                    {form.quants.map((quant, index) => (
                      <tr key={index}>
                        <td><input aria-label="지표" value={quant.metric} onChange={(event) => setQuant(index, { metric: event.target.value })} /></td>
                        <td><input aria-label="값" value={quant.value} onChange={(event) => setQuant(index, { value: event.target.value })} /></td>
                        <td><input aria-label="기준" value={quant.baseline} placeholder="기준 없음" onChange={(event) => setQuant(index, { baseline: event.target.value })} /></td>
                        <td>
                          <select aria-label="종류" id={`exp-f-quant-${index}`} className={markOf(`quant:${index}`) ? "need-fill" : undefined}
                            title={markOf(`quant:${index}`) ? "확정하려면 기준 종류(비교 · 집계 · 조건)를 정하세요" : undefined} value={quant.baseline_kind} onChange={(event) => setQuant(index, { baseline_kind: event.target.value as ExperienceQuant["baseline_kind"] })}>
                            {KINDS.map((kind) => <option key={kind}>{kind}</option>)}
                          </select>
                        </td>
                        <td><input aria-label="시점" value={quant.when} onChange={(event) => setQuant(index, { when: event.target.value })} /></td>
                        {editable && <td><button type="button" className="ghost small danger" onClick={() => set("quants", form.quants.filter((_, i) => i !== index))}>빼기</button></td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {editable && (
                <button type="button" className="ghost small" onClick={() => set("quants", [...form.quants, { metric: "", value: "", baseline: "", baseline_kind: "미확인", when: "" }])}>
                  + 정량 성과
                </button>
              )}
              {/* 283 — 칸 뜻 · 대표 예시(전극봉 원단위 절감) · 여러 경우 · 자주 하는 실수. 고칠 수 있으면 [표에 넣기] */}
              <details className="quant-guide-box" data-testid="quant-guide-box">
                <summary>작성 예시 ▾ — 지표 · 값 · 기준 · 종류 · 시점을 어떻게 쓰나</summary>
                <QuantGuide onPick={editable ? (quant) => set("quants", [...form.quants, quant]) : undefined} />
              </details>
            </div>
            <label className={needCls("result")}>결과 · 정성{needTag("result")}<textarea id="exp-f-result" rows={3} value={form.result_qual} onChange={(event) => set("result_qual", event.target.value)} /></label>
            <label>업무 영향<input value={form.impact} onChange={(event) => set("impact", event.target.value)} /></label>
            <div className="form-row">
              <label className="grow">교훈<textarea rows={2} value={form.lesson} onChange={(event) => set("lesson", event.target.value)} /></label>
              <label>출처<input value={form.lesson_source} onChange={(event) => set("lesson_source", event.target.value)} /></label>
            </div>
          </fieldset>
          {notice && <p className="hint notice">{notice}</p>}
          {editable && (
            <div className="form-actions">
              <button disabled={busy || !dirty} onClick={() => void save()}>{busy ? "저장 중…" : "저장"}</button>
            </div>
          )}
        </div>

        <div className="card experience-side">
          <IconTitle icon={Tags}>역량 태그 · 재료</IconTitle>
          <p className="hint">저장하면 역량 사전의 이름 · 축으로 맞춥니다. 사전에 없는 태그는 그대로 두고 표시만 합니다(확정은 막지 않음).</p>
          <ul className="exp-skill-list">
            {form.skills.map((skill, index) => (
              <li key={index}>
                <select aria-label="축" disabled={!editable} value={skill.axis} onChange={(event) => setSkill(index, { axis: event.target.value as ExperienceSkill["axis"] })}>
                  {AXES.map((axis) => <option key={axis} value={axis}>{axisLabel(axis)}</option>)}
                </select>
                {/* 409 — 긴 브라우저 목록 대신 적으면 좁혀 보기(많아야 8개 · 축 · 중분류). 고르면 축도 사전의 것으로 */}
                <SkillTagInput value={skill.name} disabled={!editable} dictionary={dictionary?.dictionary ?? []} hints={hints(index)}
                  onPick={(entry) => setSkill(index, { name: entry.name, axis: entry.axis })}
                  onText={(text) => {
                    // 사전의 이름 · 다른 이름을 그대로 적으면 축도 사전의 것으로(역량태그입력.md — 입력할 때 맞추기)
                    const hit = dictionary?.dictionary.find((d) => d.name === text || d.aliases.includes(text));
                    setSkill(index, hit ? { name: hit.name, axis: hit.axis } : { name: text });
                  }} />
                {editable && <button type="button" className="ghost small danger" onClick={() => set("skills", form.skills.filter((_, i) => i !== index))}>빼기</button>}
                {item.skills_unknown.includes(skill.name) && item.skills.some((s) => s.name === skill.name && s.axis === skill.axis) && (
                  <span className="exp-unknown" data-unknown={skill.name}>
                    <span className="exp-unknown-tag">사전에 없음</span>
                    {editable && dictionary && (
                      <>
                        {manager && <button type="button" className="link-button" onClick={() => void addToDictionary(skill)}>사전에 추가</button>}
                        <button type="button" className="link-button" aria-label="기존 역량으로" onClick={() => setBrowser({ kind: "replace", index })}>기존 역량으로 ▾</button>
                      </>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {editable && (
            <div className="exp-skill-add">
              <button type="button" className="ghost small" onClick={() => set("skills", [...form.skills, { axis: "기술", name: "" }])}>+ 역량 태그</button>
              {dictionary && <button type="button" className="ghost small" data-testid="skill-browse" aria-expanded={browser?.kind === "add"}
                onClick={() => setBrowser(browser?.kind === "add" ? null : { kind: "add" })}>사전에서 고르기</button>}
            </div>
          )}
          {editable && dictionary && browser && (browser.kind === "add" || form.skills[browser.index]) && (
            <SkillTagBrowser dictionary={dictionary.dictionary} chosen={form.skills.filter((sk) => sk.name.trim())}
              mode={browser.kind === "add" ? { kind: "add" } : { kind: "replace", axis: form.skills[browser.index].axis, name: form.skills[browser.index].name }}
              onToggle={(entry) => {
                const has = form.skills.some((sk) => sk.axis === entry.axis && sk.name === entry.name);
                // 넣기 — 빈 줄이 있으면 그 줄을 채우고, 없으면 줄을 더한다 / 빼기 — 그 줄을 뺀다
                if (has) set("skills", form.skills.filter((sk) => !(sk.axis === entry.axis && sk.name === entry.name)));
                else {
                  const blank = form.skills.findIndex((sk) => !sk.name.trim());
                  set("skills", blank >= 0 ? form.skills.map((sk, i) => (i === blank ? { axis: entry.axis, name: entry.name } : sk)) : [...form.skills, { axis: entry.axis, name: entry.name }]);
                }
              }}
              onReplace={(entry) => { if (browser.kind === "replace") setSkill(browser.index, { axis: entry.axis, name: entry.name }); setBrowser(null); }}
              onClose={() => setBrowser(null)} />
          )}
          <label className="exp-tools">보유 기술(도구) <span className="muted">— 무엇으로 했는가: 프로그래밍 언어 · 소프트웨어 · 장비(쉼표로, 사전의 대표 이름으로 맞춰집니다). 분석 기법 · 방법은 위의 역량 태그에. 역량 태그와 따로 업무 이력 파일에 들어갑니다</span>
            <input aria-label="보유 기술(도구)" disabled={!editable} value={form.tools} placeholder="Python, SQL" onChange={(event) => set("tools", event.target.value)} />
          </label>
          {/* 확정 전에 알린다 — 막지 않는다 (TODO 273) */}
          {(item.tool_notes ?? []).map((note) => <p key={note} className="hint exp-tool-note" data-testid="tool-note">ⓘ {note}</p>)}
          {item.materials.length > 0 && (
            <>
              <h3>재료 — ★성과 일지 · AI 응답 원문</h3>
              <ul className="exp-materials">
                {item.materials.map((text) =>
                  text.startsWith("response:") ? (
                    <li key={text}>
                      <button type="button" className="link-button" data-response={text.slice(9)} onClick={() => void openRaw(text.slice(9))}>
                        AI 응답 원문 {text.slice(9)}
                      </button>
                    </li>
                  ) : (
                    <li key={text}>{text.replace(/^entry:\d+\s*/, "")}</li>
                  ),
                )}
              </ul>
              {raw && (
                <div className="exp-raw" data-testid="experience-raw">
                  <div className="exp-raw-head">
                    <b>AI 응답 원문 {raw.name}</b>
                    <span className="muted">고치지 않습니다</span>
                    <button type="button" className="ghost small" onClick={() => setRaw(null)}>닫기</button>
                  </div>
                  <pre>{raw.text}</pre>
                </div>
              )}
            </>
          )}
          {item.evidences.length > 0 && (
            <>
              <h3>증빙</h3>
              <ul className="exp-materials">{item.evidences.map((evidence, index) => <li key={index}>{evidence.type} · {evidence.text}</li>)}</ul>
            </>
          )}
          <p className="muted exp-stamps">고친 때 {item.updated_at.slice(0, 16).replace("T", " ")}</p>
        </div>
      </div>
    </section>
  );
}

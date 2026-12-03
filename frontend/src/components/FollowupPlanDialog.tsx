import { useEffect, useState } from "react";
import { api } from "../api";
import type { Meeting, MeetingFollowup } from "../types";
import Modal from "./Modal";

const GOAL_WAYS = ["과제", "교육", "짝", "기타"];
const PLAN_WAYS = ["짝 과제", "공유 세션", "교육", "기타"];

/**
 * 면담의 "하기로 한 것" → 육성 목표 · 승계 · 짝 계획 (TODO 400).
 *
 * 면담에서 정한 교육 · 짝 · 과제 배치를 손으로 옮겨 적지 않게, 줄에서 바로 만든다. 메모에 "면담 날짜: 그 줄" 을 남기고,
 * 만든 뒤에는 그 줄에 "→ 육성 목표 2026 · 역량" / "→ 승계 P-003" 표시를 남긴다(줄은 그대로 — 닫는 것은 사람이).
 * 승계 계획의 가진 사람은 서버가 찾는다.
 */
export default function FollowupPlanDialog({ meeting, index, onClose, onDone }: {
  meeting: Meeting; index: number; onClose: () => void; onDone: () => void;
}) {
  const item = meeting.followups[index];
  const year = String(new Date().getFullYear());
  const [target, setTarget] = useState<"goal" | "plan">(/교육|과제/.test(item.text) && !/짝|승계|인수/.test(item.text) ? "goal" : "plan");
  const [kind, setKind] = useState<"역량" | "보유 기술">("역량");
  const [name, setName] = useState("");
  const [way, setWay] = useState(/교육/.test(item.text) ? "교육" : /짝/.test(item.text) ? "짝" : "과제");
  const [due, setDue] = useState("");
  const [skills, setSkills] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const note = `면담 ${meeting.date}: ${item.text}`.slice(0, 200);

  useEffect(() => {
    api.experienceSkills().then((d) => setSkills(d.dictionary.map((s) => s.name))).catch(() => setSkills([]));
  }, []);

  const save = async () => {
    if (!name.trim()) { setError("무엇을(역량 · 보유 기술) 적어 주세요."); return; }
    setBusy(true);
    setError(null);
    try {
      let linked: string;
      if (target === "goal") {
        const now = await api.growth(meeting.person, year);
        if (now.goals.length >= (now.max ?? 3)) throw new Error(`${meeting.person} 님의 ${year} 육성 목표는 ${now.max ?? 3}개까지입니다 — 면담 탭의 육성 목표에서 하나를 정리한 뒤 다시.`);
        await api.saveGrowth(meeting.person, year, [...now.goals.map((g) => ({ skill: g.skill, way: g.way, note: g.note, mark: g.mark })), { skill: name.trim(), way, note, mark: "" }]);
        linked = `육성 목표 ${year} · ${name.trim()}`;
      } else {
        const plan = await api.addPlan({ kind, name: name.trim(), learner: meeting.person, way: PLAN_WAYS.includes(way) ? way : "짝 과제", note, ...(due ? { due } : {}) });
        linked = `승계 ${plan.id} · ${plan.name}`;
      }
      const followups: MeetingFollowup[] = meeting.followups.map((f, i) => (i === index ? { ...f, linked } : f));
      await api.updateMeeting(meeting.id, { followups });
      onDone();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const ways = target === "goal" ? GOAL_WAYS : PLAN_WAYS;
  return (
    <Modal label="하기로 한 것을 계획으로" onClose={onClose} busy={busy} className="name-dialog followup-plan-dialog" testId="followup-plan-dialog">
      <h2>하기로 한 것 → 계획으로</h2>
      <p className="hint"><b>{meeting.person}</b> · {meeting.date} 면담 — “{item.text}”</p>
      <div className="followup-plan-target" role="radiogroup" aria-label="어디로">
        <label><input type="radio" checked={target === "goal"} onChange={() => { setTarget("goal"); setKind("역량"); if (!GOAL_WAYS.includes(way)) setWay("교육"); }} /> 육성 목표({year}) — 이 사람이 키울 역량</label>
        <label><input type="radio" checked={target === "plan"} onChange={() => { setTarget("plan"); if (!PLAN_WAYS.includes(way)) setWay("짝 과제"); }} /> 승계 · 짝 계획 — 이 사람이 배울 사람</label>
      </div>
      {target === "plan" && (
        <label>구분
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="역량">역량</option><option value="보유 기술">보유 기술</option>
          </select>
        </label>
      )}
      <label>무엇을
        <input value={name} onChange={(e) => setName(e.target.value)} list="followup-plan-names" placeholder="예: 공정 데이터 분석" data-testid="followup-plan-name" autoFocus />
      </label>
      <datalist id="followup-plan-names">{(target === "goal" || kind === "역량" ? skills : []).map((n) => <option key={n} value={n} />)}</datalist>
      <label>{target === "goal" ? "경로" : "방법"}
        <select value={way} onChange={(e) => setWay(e.target.value)}>{ways.map((w) => <option key={w}>{w}</option>)}</select>
      </label>
      {target === "plan" && (
        <label>기한 <span className="muted">(비우면 기본)</span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
      )}
      <p className="hint">메모에 “{note}” 가 남고, 면담의 그 줄에 → 표시가 붙습니다. {target === "plan" ? "가진 사람은 저절로 찾습니다." : "경로를 교육으로 고르면 [팀역량]의 교육 수요에 모입니다."}</p>
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <span className="grow" />
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>취소</button>
        <button type="button" onClick={() => void save()} disabled={busy} data-testid="followup-plan-save">{busy ? "만드는 중…" : "만들기"}</button>
      </div>
    </Modal>
  );
}

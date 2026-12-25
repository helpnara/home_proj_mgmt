import { useState } from "react";
import { api } from "../api";
import { addDays } from "../inputRules";
import { canEditProject } from "../me";
import { projectLink } from "../nav";
import { notifyError, notifyInfo } from "../notify";
import { isReadonly } from "../readonly";
import { formatDate, todayIso } from "../util";

export type StartDue = { total: number; items: { id: string; title: string; start_date: string; days: number; owners: string[] }[] };

/**
 * 가정용 TODO 82 (기업용 513) — 시작일이 지났는데 아직 '예정'인 일. 상태는 자동으로 바꾸지 않는다(시작일은 계획한 날짜 —
 * 정말 시작했는지는 사람이 안다). 골라서 [진행 중으로](일마다 진행일지에 상태 줄) · 줄마다 [시작일 미루기].
 * 단추는 고칠 수 있는 일에만 — 대표는 모두, 구성원은 담당인 일(시작은 구성원이 직접 바꾼다, TODO 80).
 */
export default function StartDueBox({ data, onChanged }: { data: StartDue; onChanged: () => void }) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<{ id: string; date: string } | null>(null);
  const can = (id: string) => !isReadonly() && canEditProject(id);
  const mine = data.items.filter((item) => can(item.id));
  const picked = mine.filter((item) => checked.has(item.id));
  const all = mine.length > 0 && picked.length === mine.length;
  const toggle = (id: string, on: boolean) => setChecked((now) => {
    const next = new Set(now);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const start = async () => {
    setBusy(true);
    const failed: string[] = [];
    for (const item of picked) await api.updateProject(item.id, { status: "in_progress" }).catch((err: Error) => { failed.push(`${item.title} — ${err.message}`); });
    const done = picked.length - failed.length;
    if (done > 0) notifyInfo(`${done}건을 진행중으로 바꿨습니다 — 일마다 진행일지에 한 줄 남겼습니다.`);
    if (failed.length > 0) notifyError(`바꾸지 못한 일 ${failed.length}건: ${failed[0]}`);
    setChecked(new Set());
    setBusy(false);
    onChanged();
  };
  const postpone = async (item: StartDue["items"][number]) => {
    if (!moving?.date) return;
    setBusy(true);
    try {
      await api.updateProject(item.id, { start_date: moving.date });
      notifyInfo(`「${item.title}」의 시작일을 ${formatDate(moving.date)}로 미뤘습니다.`);
      setMoving(null);
      onChanged();
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wk-box wk-check" data-tone={"check"} data-testid="home-start-due">
      <p className="hint">
        <b>시작일이 지난 예정 일 {data.total}건</b> 상태는 저절로 바뀌지 않습니다 — 시작했으면 [진행 중으로], 아직이면 [시작일 미루기].
      </p>
      {mine.length > 0 && (
        <div className="start-due-actions">
          {mine.length > 1 && (
            <label className="check-label">
              <input type="checkbox" checked={all} onChange={(event) => setChecked(event.target.checked ? new Set(mine.map((item) => item.id)) : new Set())} />
              모두 선택
            </label>
          )}
          <button type="button" className="ghost small" disabled={busy || picked.length === 0} data-testid="start-due-go"
            title={picked.length === 0 ? "아래에서 시작한 일을 먼저 골라 주세요" : undefined} onClick={() => void start()}>
            {picked.length > 0 ? `${picked.length}건 진행 중으로` : "진행 중으로"}
          </button>
        </div>
      )}
      <ul className="home-stale home-start-due">
        {data.items.map((item) => (
          <li key={item.id}>
            {can(item.id) && <input type="checkbox" checked={checked.has(item.id)} aria-label={`${item.title} 고르기`} onChange={(event) => toggle(item.id, event.target.checked)} />}
            <span className="due due-warn">{formatDate(item.start_date)} · {item.days}일 지남</span>
            <a href={projectLink(item.id)}>{item.title}</a>
            {item.owners.length > 0 && <span className="muted">{item.owners.join(", ")}</span>}
            {can(item.id) && (moving?.id === item.id ? (
              <span className="start-due-move">
                <input type="date" value={moving.date} min={addDays(todayIso(), 1)} aria-label="새 시작일" data-testid="start-due-date"
                  onChange={(event) => setMoving({ id: item.id, date: event.target.value })} />
                <button type="button" className="ghost small" disabled={busy || !moving.date} data-testid="start-due-save" onClick={() => void postpone(item)}>미루기</button>
                <button type="button" className="link-button" onClick={() => setMoving(null)}>그만두기</button>
              </span>
            ) : (
              <button type="button" className="link-button" data-testid="start-due-move" onClick={() => setMoving({ id: item.id, date: "" })}>시작일 미루기</button>
            ))}
          </li>
        ))}
      </ul>
      {data.total > data.items.length && <p className="hint">앞의 {data.items.length}건만 보입니다 — 바꾸면 나머지가 올라옵니다.</p>}
    </section>
  );
}

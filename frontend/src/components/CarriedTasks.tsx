import { formatDate } from "../util";
import { useEffect, useState } from "react";
import { api } from "../api";
import { canEditProject } from "../me";
import { projectLink } from "../nav";
import { notifyError } from "../notify";
import type { OpenTask } from "../types";

/**
 * 앞 단계에서 넘어온 확인 사항 (TODO 389).
 *
 * 다년도 일에서 앞 단계를 완료 · 중단하면 거기 남은 할 일(`- [ ]`)이 뒤 단계 일의 머리에 이어 보인다. 복사가 아니라
 * **원본 줄 그대로** — [완료] · [넘기지 않음]은 앞 단계 파일의 그 줄에 적는다(뒤 단계가 여럿이면 한 곳에서 닫아도 모두에서 사라진다).
 * 처음에는 접어 두고 건수만(습관적으로 남긴 할 일이 많을 수 있다).
 */
export default function CarriedTasks({ projectId, refreshKey }: { projectId: string; refreshKey?: unknown }) {
  const [items, setItems] = useState<OpenTask[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.projectTasks(projectId).then((data) => { if (alive) setItems(data.carried ?? []); }).catch(() => undefined);
    return () => { alive = false; };
  }, [projectId, refreshKey]);

  if (items.length === 0) return null;
  const editable = canEditProject(projectId);

  const close = async (task: OpenTask, action: "done" | "drop") => {
    if (action === "drop" && !window.confirm(`'${task.text}' 을(를) 다음 단계로 넘기지 않고 닫을까요?\n앞 단계 원본 줄에 "넘기지 않음" 으로 남습니다.`)) return;
    setBusy(true);
    try {
      const data = await api.closeCarried(projectId, {
        source_project: task.from_project!, entry_id: task.entry_id, line: task.line, text: task.text, action,
      });
      setItems(data.carried ?? []);
    } catch (err) {
      notifyError((err as Error).message);
      api.projectTasks(projectId).then((data) => setItems(data.carried ?? [])).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="carried-tasks" data-testid="carried-tasks">
      <button type="button" className={`linkish${open ? " on" : ""}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        ↳ 앞 단계에서 넘어온 확인 사항 {items.length}건 {open ? "▴" : "▾"}
      </button>
      <span className="hint"> 앞 단계를 마칠 때 남아 있던 할 일입니다 — 원본은 앞 단계에 있고, 여기서 닫으면 원본에 적습니다.</span>
      {open && (
        <ul className="open-task-list carried-list">
          {items.map((task) => (
            <li key={`${task.from_project}-${task.entry_id ?? "o"}-${task.line}`}>
              <span className="muted" data-testid="carried-from">{task.from_project} {task.from_title}</span>{" "}
              <a href={projectLink(task.from_project!, task.entry_id ? { entry: String(task.entry_id) } : undefined)}
                title={`${task.from_title} · ${task.entry_id ? task.entry_title : "개요"} — 원본으로`}>
                ☐ {task.text}
              </a>
              <span className="muted"> · {task.date ? formatDate(task.date) : "개요"}</span>
              {editable && (
                <span className="carried-actions">
                  <button type="button" data-write className="ghost small" disabled={busy} onClick={() => void close(task, "done")}>완료</button>
                  <button type="button" data-write className="ghost small" disabled={busy} onClick={() => void close(task, "drop")}>넘기지 않음</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

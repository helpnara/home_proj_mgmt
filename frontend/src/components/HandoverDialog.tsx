import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useEscape } from "../util";
import { useNotifyError } from "../notify";
import InlineRetry from "./InlineRetry";
import { changeCounts } from "./NameDialog";

type Target = { id: string; title: string; status: string; role: string };

/**
 * 담당 넘기기 창 (TODO 352 D2) — 과제마다 받을 사람을 따로 고르고, 인수인계 메모를 남긴다.
 *
 * "모두 같은 사람에게" 를 고르면 아래 칸이 한꺼번에 바뀐다. 칸을 비우면 그 과제는 넘기지 않는다.
 * 메모는 넘긴 과제마다 진행일지 `(담당) A → B` 줄에 함께 남는다.
 */
export default function HandoverDialog({
  from,
  roster,
  onDone,
  onClose,
}: {
  from: string;
  roster: string[];
  onDone: () => void;
  onClose: () => void;
}) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [all, setAll] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string[] | null>(null);
  const setError = useNotifyError();
  const people = roster.filter((name) => name !== from);

  const load = useCallback(() => {
    setLoadError(null);
    api
      .handoverTargets(from)
      .then((body) => {
        setTargets(body.projects);
        setPicked(Object.fromEntries(body.projects.map((row) => [row.id, ""])));
      })
      .catch((err: Error) => setLoadError(err.message));
  }, [from]);
  useEffect(load, [load]);

  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  useEscape(close);

  const chooseAll = (name: string) => {
    setAll(name);
    setPicked((prev) => Object.fromEntries(Object.keys(prev).map((id) => [id, name])));
  };
  const count = Object.values(picked).filter(Boolean).length;

  async function submit() {
    if (busy || count === 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.handover(from, all, false, { assignments: picked, memo });
      const names = [...new Set(Object.values(picked).filter(Boolean))].join(", ");
      setDone([`"${from}" 의 과제 ${count}건을 ${names} 에게 넘겼습니다.`, `바꾼 것 — ${changeCounts(result)}`]);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = `"${from}" 의 일을 누구에게 넘길까요?`;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={close}>
      <div className="modal name-dialog handover-dialog" data-testid="handover-dialog" onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        <div className="hint name-dialog-message">
          과제마다 받을 사람을 고를 수 있습니다. 칸을 비워 두면 그 과제는 넘기지 않습니다. 끝난 과제는 그대로 둡니다 — 그때 그 사람이 한
          것은 사실이기 때문입니다. 명부에서 이름이 사라지지는 않습니다.
        </div>
        {done ? (
          <div className="name-dialog-done" role="status">
            {done.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        ) : loadError ? (
          <InlineRetry what="넘길 과제" message={loadError} onRetry={load} />
        ) : !targets ? (
          <p className="hint">과제를 읽는 중…</p>
        ) : targets.length === 0 ? (
          <p className="hint">넘길 끝나지 않은 과제가 없습니다.</p>
        ) : (
          <>
            <label className="stack-label">
              모두 같은 사람에게
              <select value={all} onChange={(event) => chooseAll(event.target.value)} data-testid="handover-all">
                <option value="">— 고르세요 —</option>
                {people.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <ul className="handover-list">
              {targets.map((row) => (
                <li key={row.id}>
                  <span className="handover-project">
                    <b>{row.id}</b> {row.title} <span className="hint">({row.role})</span>
                  </span>
                  <select
                    aria-label={`${row.id} 받을 사람`}
                    value={picked[row.id] ?? ""}
                    onChange={(event) => setPicked((prev) => ({ ...prev, [row.id]: event.target.value }))}
                  >
                    <option value="">넘기지 않음</option>
                    {people.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
            <label className="stack-label">
              인수인계 메모 (선택 — 넘긴 과제마다 진행일지에 남습니다)
              <textarea value={memo} maxLength={500} rows={3} onChange={(event) => setMemo(event.target.value)} />
            </label>
          </>
        )}
        <div className="form-actions">
          {done ? (
            <button onClick={onClose}>닫기</button>
          ) : (
            <>
              <button className="ghost" disabled={busy} onClick={close}>
                취소
              </button>
              <button disabled={busy || count === 0} onClick={() => void submit()}>
                {busy ? "넘기는 중…" : `넘기기 (${count}건)`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

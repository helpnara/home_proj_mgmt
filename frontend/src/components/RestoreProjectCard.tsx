import { useState } from "react";
import { ArchiveRestore } from "lucide-react";
import { api } from "../api";
import { projectLink } from "../nav";
import { notifyError, notifyInfo } from "../notify";
import type { RestoreProjectItem } from "../types";
import CardIntro from "./CardIntro";
import IconTitle from "./IconTitle";

/**
 * 과제 하나만 되살리기 (TODO 371 · 전수 검토 D9) — 전체 백업 · 과제 백업 ZIP 에서 과제 하나를 골라 지금 데이터에 넣는다.
 * 같은 번호가 있으면 [새 번호로](함께 둔다) 또는 [덮어쓰기](지금 것은 삭제 보관함으로). 서버 PC(관리자)에서만.
 */
export default function RestoreProjectCard() {
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [items, setItems] = useState<RestoreProjectItem[]>([]);
  const [pick, setPick] = useState("");
  const [mode, setMode] = useState<"new" | "overwrite">("new");
  const [done, setDone] = useState<{ id: string; title: string; text: string } | null>(null);
  const [find, setFind] = useState("");

  async function inspect(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setDone(null);
    try {
      const result = await api.inspectProjectRestore(file);
      setToken(result.token);
      setItems(result.items);
      setPick(result.items.length === 1 ? result.items[0].key : "");
    } catch (err) {
      setToken(null);
      setItems([]);
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const chosen = items.find((item) => item.key === pick) ?? null;
  const needle = find.trim();
  const shown = needle ? items.filter((item) => `${item.id} ${item.title}`.includes(needle)) : items;

  async function apply() {
    if (!token || !chosen) return;
    if (chosen.exists && mode === "overwrite"
      && !window.confirm(`지금 있는 ${chosen.id} "${chosen.current_title}" 을(를) 삭제 보관함으로 옮기고, 백업의 것으로 바꿀까요?`)) return;
    setBusy(true);
    try {
      const result = await api.applyProjectRestore(token, chosen.key, chosen.exists ? mode : "new");
      const text = result.renumbered
        ? `${result.from_id} 를 새 번호 ${result.id} 로 되살렸습니다 — 지금 있던 과제는 그대로입니다.`
        : result.replaced
          ? `${result.id} 를 백업의 것으로 바꿨습니다 — 바꾸기 전 것은 설정 › 삭제 보관함에 있습니다.`
          : `${result.id} 를 되살렸습니다.`;
      setDone({ id: result.id, title: result.title, text });
      notifyInfo(text);
      setToken(null);
      setItems([]);
      setPick("");
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card restore-project-card" data-testid="restore-project-card">
      <IconTitle icon={ArchiveRestore}>과제 하나만 되살리기</IconTitle>
      <CardIntro id="restore-project">
        전체 백업 ZIP 이나 과제 백업 ZIP(과제 상세 › 내보내기 › 원본 폴더 그대로)에서 <b>과제 하나만</b> 골라 지금 데이터에 넣습니다.
        다른 과제는 건드리지 않습니다. 같은 번호가 있으면 <b>새 번호로</b>(둘 다 둠) 또는 <b>덮어쓰기</b>(지금 것은 삭제 보관함으로)를 고릅니다.
        합친 문서 · HTML 내보내기는 원본이 아니라 되살릴 수 없습니다.
      </CardIntro>
      <label className="stack-label">
        ZIP 고르기
        <input type="file" accept=".zip,application/zip" disabled={busy} data-testid="restore-project-file"
          onChange={(event) => void inspect(event.target.files?.[0])} />
      </label>
      {busy && <p className="hint">처리하는 중…</p>}
      {items.length > 0 && (
        <>
          {items.length > 8 && (
            <input type="search" placeholder="번호 · 제목으로 찾기" value={find} onChange={(event) => setFind(event.target.value)} />
          )}
          <ul className="restore-project-list" role="radiogroup" aria-label="되살릴 과제">
            {shown.map((item) => (
              <li key={item.key || item.id}>
                <label>
                  <input type="radio" name="restore-project" checked={pick === item.key} onChange={() => setPick(item.key)} />
                  <b>{item.id}</b> {item.title} <span className="muted">파일 {item.files}개</span>
                  {item.exists && <span className="tag warn" title={`지금: ${item.current_title}`}>같은 번호 있음</span>}
                </label>
              </li>
            ))}
          </ul>
          {chosen?.exists && (
            <fieldset className="restore-project-mode">
              <legend>{chosen.id} 가 지금도 있습니다 — "{chosen.current_title}"</legend>
              <label><input type="radio" checked={mode === "new"} onChange={() => setMode("new")} /> 새 번호로 — 둘 다 둡니다</label>
              <label><input type="radio" checked={mode === "overwrite"} onChange={() => setMode("overwrite")} /> 덮어쓰기 — 지금 것은 삭제 보관함으로</label>
            </fieldset>
          )}
          <div className="form-actions">
            <button disabled={busy || !chosen} onClick={() => void apply()} data-testid="restore-project-apply">
              {busy ? "되살리는 중…" : "이 과제 되살리기"}
            </button>
          </div>
        </>
      )}
      {done && (
        <p className="hint notice">
          {done.text} <a href={projectLink(done.id)}>{done.id} {done.title} 열기 →</a>
        </p>
      )}
    </div>
  );
}

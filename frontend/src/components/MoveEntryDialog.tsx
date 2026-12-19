import { formatDate } from "../util";
import { useEffect, useState } from "react";
import { api } from "../api";
import { canEditProject, isMember } from "../me";
import { projectLink } from "../nav";
import { notifyInfo } from "../notify";
import type { Entry } from "../types";
import Modal from "./Modal";

/**
 * 진행일지를 다른 일로 옮기기 · 다음 단계로 이어 쓰기 (TODO 390).
 *
 * 고르는 목록은 **같은 줄기(다음 단계 · 앞 단계)를 위에**, 그다음 끝나지 않은 일. 구성원 PC 는 담당 일만 보인다(서버도 403).
 * 확정 정리에 들어간 일지는 옮기지 않고 **이어 쓰기**만 — 앞 단계 정리 이력과 근거가 어긋나지 않게.
 * 옮긴 뒤 아래 알림의 [되돌리기]는 같은 끝점으로 원래 일에 다시 옮긴다(흔적도 지운다).
 */
export default function MoveEntryDialog({ entry, projectId, onClose, onDone }: {
  entry: Entry;
  projectId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [targets, setTargets] = useState<{ id: string; title: string; status: string; relation: string }[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reported = Boolean(entry.reported_on);

  useEffect(() => {
    api.moveTargets(projectId).then((data) => {
      const items = isMember() ? data.items.filter((item) => canEditProject(item.id)) : data.items;
      setTargets(items);
      setPick(items[0]?.id ?? "");
    }).catch((err: Error) => setError(err.message));
  }, [projectId]);

  const run = async (how: "move" | "continue") => {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      const done = how === "move" ? await api.moveEntry(entry.id, pick) : await api.continueEntry(entry.id, pick);
      onDone();
      onClose();
      if (how === "move") {
        notifyInfo(`'${entry.title}' 일지를 ${done.project_id}(${done.project_title})에 옮겼습니다.`, {
          label: "되돌리기",
          run: async () => { await api.moveEntry(done.id, projectId); onDone(); },
        });
      } else {
        notifyInfo(`${done.project_id}(${done.project_title})에 이어 쓰는 일지를 만들었습니다.`, {
          label: "열기",
          run: () => { window.location.hash = projectLink(done.project_id, { entry: String(done.id) }).replace(/^#/, ""); },
        });
      }
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const chosen = targets?.find((item) => item.id === pick);
  return (
    <Modal label="다른 일로 옮기기" onClose={onClose} busy={busy} className="name-dialog move-entry-dialog" testId="move-entry-dialog">
      <h2>다른 일로 옮기기</h2>
      <p className="hint">
        <b>{formatDate(entry.date)} · {entry.title}</b> — 첨부 · 메모와 답 · 남은 할 일 · 이전 버전이 함께 갑니다. 이 일에는 어디로 옮겼는지 한 줄이 남습니다.
      </p>
      {targets === null ? (
        <p className="muted loading-line" role="status">불러오는 중…</p>
      ) : targets.length === 0 ? (
        <p className="muted">옮겨 갈 수 있는 일이 없습니다.</p>
      ) : (
        <label>
          옮겨 갈 일
          <select value={pick} onChange={(event) => setPick(event.target.value)} data-testid="move-target">
            {targets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.relation ? `[${item.relation}] ` : ""}{item.id} {item.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {chosen && !chosen.relation && <p className="hint">같은 줄기(선행 · 후속)가 아닌 일입니다 — 잘못 쓴 일지를 바로잡을 때 씁니다.</p>}
      {reported && (
        <p className="hint warn-text">
          {formatDate(entry.reported_on)} 정리에 들어간 일지라 옮기지 않습니다(앞 일의 정리이력과 근거가 어긋납니다). 원문은 두고
          <b> [이어 쓰기]</b>로 고른 일에 새 일지를 만듭니다 — 맨 위에 원문 링크가 붙습니다.
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <span className="grow" />
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>취소</button>
        <button type="button" className={reported ? "" : "ghost"} disabled={busy || !pick} onClick={() => void run("continue")}
          title="원문은 그대로 두고, 고른 일에 이어 쓰는 새 일지(오늘 날짜)를 만듭니다">
          이어 쓰기
        </button>
        {!reported && (
          <button type="button" disabled={busy || !pick} onClick={() => void run("move")} data-testid="move-confirm">
            {busy ? "옮기는 중…" : "옮기기"}
          </button>
        )}
      </div>
    </Modal>
  );
}

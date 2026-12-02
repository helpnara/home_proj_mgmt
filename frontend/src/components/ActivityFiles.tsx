import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { api } from "../api";
import type { ActivityFile } from "../types";
import { formatBytes, uploadAttachment } from "../upload";

/**
 * 팀원역량 기록의 첨부 (TODO 386).
 *
 * * 목록 줄 — 같은 행사로 묶인 기록들의 첨부를 **모두** 보인다(한 번 올리면 같이 간 사람 모두의 줄에). 누구나 열고 내려받는다.
 * * 고치는 자리(`editable`) — [자료 첨부] · 줄마다 [×]. 올리고 지우는 것은 **바로** 저장된다(기록의 [저장]과 따로).
 *   팀장 · 관리자만(`data-write` — 팀원 PC · 읽기 전용에서는 단추가 숨는다, 서버도 403).
 * * 387 — 다른 편집기처럼 **끌어다 놓기**: 이 칸(놓을 때 테두리가 파랗게) · 기록 수정 칸 어디에 놓아도 올린다(`ref.upload`).
 */
export interface ActivityFilesHandle {
  upload: (files: File[]) => Promise<void>;
}

const ActivityFiles = forwardRef<ActivityFilesHandle, {
  activityId?: number;
  files: ActivityFile[];
  editable?: boolean;
  /** 같은 행사의 여러 기록을 함께 보일 때 — 첨부 → 올린 기록의 사람 이름 */
  owners?: Map<ActivityFile, string>;
  onChanged?: () => void;
}>(function ActivityFiles({ activityId, files, editable = false, owners, onChanged }, ref) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  // 391 — 올리는 중에 또 놓거나 고른 파일은 버리지 않고 줄 세워 이어서 올린다(전에는 조용히 무시됐다)
  const queue = useRef<File[]>([]);
  const running = useRef(false);
  const upload = async (picked: File[] | FileList | null) => {
    if (!picked || picked.length === 0 || activityId === undefined) return;
    queue.current.push(...Array.from(picked));
    if (running.current) return;
    running.current = true;
    setError(null);
    try {
      while (queue.current.length > 0) {
        const file = queue.current.shift()!;
        setBusy(`${file.name} 올리는 중…${queue.current.length ? ` (뒤에 ${queue.current.length}개)` : ""}`);
        await uploadAttachment(`/api/activities/${activityId}/attachments`, file, (loaded, total) =>
          setBusy(`${file.name} 올리는 중… ${Math.round((loaded / Math.max(total, 1)) * 100)}%${queue.current.length ? ` (뒤에 ${queue.current.length}개)` : ""}`),
        ).promise;
      }
      onChanged?.();
    } catch (err) {
      queue.current = [];
      setError((err as Error).message);
      onChanged?.();
    } finally {
      running.current = false;
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  useImperativeHandle(ref, () => ({ upload: (picked: File[]) => upload(picked) }));

  const remove = async (file: ActivityFile) => {
    if (activityId === undefined) return;
    if (!window.confirm(`'${file.orig_name}' 첨부를 삭제 보관함으로 옮길까요?`)) return;
    setError(null);
    try {
      await api.deleteActivityFile(file.activity_id ?? activityId, file.rel_path);   // 391 — 같은 행사의 다른 기록 첨부면 그 기록에서
      onChanged?.();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!editable && files.length === 0) return null;
  return (
    <div
      className={`${editable ? "activity-files editing" : "activity-files"}${over ? " drag-over" : ""}`}
      data-testid="activity-files"
      onDragOver={editable ? (event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } } : undefined}
      onDragLeave={editable ? () => setOver(false) : undefined}
      onDrop={editable ? (event) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        void upload(Array.from(event.dataTransfer.files));
      } : undefined}
    >
      <span className="activity-files-label">자료</span>
      {files.map((file) => (
        <span key={file.url} className="activity-file">
          <a href={file.url} target="_blank" rel="noreferrer" title={`${file.orig_name} · ${formatBytes(file.size_bytes)} — 눌러서 열기 · 내려받기`}>
            📎 {file.orig_name}
          </a>
          <span className="muted"> {formatBytes(file.size_bytes)}</span>
          {owners?.get(file) && <span className="muted"> · {owners.get(file)}</span>}
          {editable && (
            <button type="button" data-write className="ghost small danger activity-file-del" aria-label={`${file.orig_name} 지우기`}
              onClick={() => void remove(file)}>×</button>
          )}
        </span>
      ))}
      {editable && (
        <>
          <input ref={input} type="file" multiple hidden onChange={(event) => void upload(event.target.files)} data-testid="activity-file-input" />
          <button type="button" data-write className="ghost small" disabled={busy !== null} onClick={() => input.current?.click()}>
            자료 첨부
          </button>
          <span className="hint">{busy ?? "수료증 · 교재 · 발표 자료 등 — 끌어다 놓아도 됩니다. 올리면 바로 저장되고, 팀원 모두가 봅니다."}</span>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
});

export default ActivityFiles;

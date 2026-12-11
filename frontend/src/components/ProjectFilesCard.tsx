import TitleIcon from "./TitleIcon";
import { Paperclip } from "lucide-react";
import { api } from "../api";
import { attempt, notifyError } from "../notify";
import { formatBytes } from "../upload";
import AttachmentList from "./AttachmentList";
import { cleanupOrphans } from "./ProjectDetailParts";

import type { DetailView } from "./ProjectDetailState";

/** 381 — 과제 상세의 한 조각(예전 ProjectDetail 본체에서 옮김). 동작은 그대로 */
export default function ProjectFilesCard({ v }: { v: DetailView }) {
  const {
    project, files, showFiles, setShowFiles, cleaning, setCleaning, cleanNote, setCleanNote, load,
  } = v;

  return (
    <>
      {/* 첨부 자료 묶음 — 정리 · 지우기는 대표 (233). 구성원은 기록 · 개요 편집기 안에서 붙이고 뗀다 */}
      <div className="card readonly-zone" id="detail-files">
        <div className="card-head">
          <h2><TitleIcon icon={Paperclip} />
            첨부 자료 {files.items.length}건 · {formatBytes(files.total_bytes)}
            {files.orphan_count > 0 && (
              <span className="orphan-tag">본문에서 쓰지 않는 파일 {files.orphan_count}건</span>
            )}
            {files.orphan_count > 0 && (
              <button
                data-write
                className="ghost small orphan-cleanup"
                disabled={cleaning}
                title="본문 어디에서도 쓰지 않는 첨부를 삭제 보관함으로 옮깁니다. 정리 자료는 옮기지 않습니다."
                onClick={async () => {
                  if (!window.confirm(`본문에서 쓰지 않는 파일 ${files.orphan_count}건을 삭제 보관함으로 옮길까요?`)) return;
                  setCleaning(true);
                  try {
                    const result = await cleanupOrphans(project.id);
                    setCleanNote(`${result.moved}건을 보관함으로 옮겼습니다`);
                    window.setTimeout(() => setCleanNote(null), 6000);
                    load();
                  } catch (err) {
                    notifyError((err as Error).message);
                  } finally {
                    setCleaning(false);
                  }
                }}
              >
                {cleaning ? "정리 중…" : "정리"}
              </button>
            )}
            {cleanNote && (
              <span className="hint clean-note" role="status">
                {cleanNote}
              </span>
            )}
          </h2>
          <button className="ghost" onClick={() => setShowFiles((value) => !value)}>
            {showFiles ? "접기" : "펼치기"}
          </button>
        </div>
        {showFiles && (
          <AttachmentList
            attachments={files.items}
            onDelete={async (attachment) => {
              if (!window.confirm(`${attachment.orig_name} 을(를) 삭제 보관함으로 옮길까요?`)) return;
              if (!(await attempt(() => api.deleteAttachment(attachment.id)))) return;
              load();
            }}
          />
        )}
      </div>

    </>
  );
}

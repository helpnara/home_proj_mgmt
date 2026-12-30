import { useState } from "react";
import { saveFile } from "../saveFile";
import { type Attachment, formatBytes } from "../upload";

/** 이보다 많으면 파일 이름을 접어 둔다 — 서넛까지는 한두 줄이라 그대로 보이는 편이 낫다 */
export const FILES_FOLD_FROM = 4;

/**
 * 일지 아래의 첨부 줄 (가정용 TODO 96 · 115).
 *
 * 가정용 TODO 115 — 사진을 많이 붙인 일지는 "IMG_8195.jpeg 2.2 MB" 같은 이름표가 여러 줄로 늘어서 보기 나빴다(사용자, 사진은 본문에 이미 보인다).
 * 넷부터는 **접어서** "📎 첨부 8개 · 33.4 MB ▾" 한 줄로 두고, 누르면 이름표를 편다. [한번에 내려받기] 는 접힌 채로도 그 줄 오른쪽에 있다.
 * 이름표는 접혀도 지우지 않고 감추기만 한다 — 인쇄할 때는 모두 찍는다(styles.css 의 인쇄 규칙).
 */
export default function EntryFiles({ entryId, files }: { entryId: number; files: Attachment[] }) {
  const foldable = files.length >= FILES_FOLD_FROM;
  const [open, setOpen] = useState(false);
  if (files.length === 0) return null;
  const total = files.reduce((sum, file) => sum + (file.size_bytes ?? 0), 0);
  return (
    <div className={`entry-files${foldable ? (open ? " foldable" : " foldable folded") : ""}`} data-testid="entry-files">
      {foldable ? (
        <button type="button" className="files-toggle" data-testid="entry-files-toggle" aria-expanded={open}
          title={open ? "첨부 이름 접기" : "첨부 이름 펴기"} onClick={() => setOpen((now) => !now)}>
          📎 첨부 {files.length}개 <span className="muted">{formatBytes(total)}</span> <span className="files-caret" aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
      ) : <span className="muted">첨부</span>}
      {files.map((file) => (
        <a key={file.id} href={file.url} target="_blank" rel="noreferrer" className="file-chip">
          {file.is_image ? "🖼" : "📄"} {file.orig_name}
          <span className="muted">{formatBytes(file.size_bytes)}</span>
        </a>
      ))}
      {/* 가정용 TODO 96 — 첨부가 여럿이면 zip 하나로. 홈 화면 앱(아이폰)은 화면을 옮기지 않고 받아 둔다 */}
      {files.length > 1 && (
        <a className="button-like ghost small files-all" data-testid="entry-files-all" href={`/api/entries/${entryId}/attachments.zip`}
          title={`첨부 ${files.length}개를 zip 파일 하나로 받습니다`}
          onClick={(event) => {
            if (saveFile(event.currentTarget.getAttribute("href") ?? "", { size: total })) event.preventDefault();
          }}>
          한번에 내려받기
        </a>
      )}
    </div>
  );
}

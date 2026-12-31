import { useState } from "react";
import { storageGet, storageSet } from "../storage";
import type { Entry } from "../types";
import { formatDate } from "../util";
import { splitMemos } from "./ProjectDetailParts";

/** 이보다 적으면 목록을 세우지 않는다 — 두세 건은 화면에 다 보인다 */
export const INDEX_FROM = 4;
/** 처음에 보이는 줄 수 — 넘으면 [더 보기]. 처음에는 열 건이었으나 사용자 — "많을때라도 최근 5건만 보이게 하자"(2026-12-31) */
export const INDEX_SHOWN = 5;
const OPEN_KEY = "entry-index-open";

/**
 * 일지 목록 (가정용 TODO 120) — 진행일지 맨 위의 "날짜 · 제목" 한 줄씩. 누르면 그 일지로 바로 간다.
 *
 * 사용자 — "일 하나에 진행일지를 누적시켜서 길게 작성하니깐 … 해당 글로 바로 갈 수 있게 간단하게 목록을 어딘가 상단에."
 * 새 일지 다섯은 펼쳐져 있어(사진 · 메모까지) 아래 일지를 찾으려면 한참 내려야 했다.
 *
 * - 자리: 휴대폰 · 아이패드 · PC 모두 "진행일지 (N건)" 바로 아래(사용자가 고름)
 * - 처음에는 펼친 채로, 접고 편 상태는 기기에 기억(사용자가 고름). 접고 펴는 단추는 요약 줄의 왼쪽 · ▾ / ▴ (docs/DESIGN.md 8)
 * - 많으면 최근 다섯 건 + [더 보기]
 * - 👍 · 💬 는 있는 것만 수로(누르는 단추가 아니라 표시 — 차례는 늘 👍 → 💬)
 */
export default function EntryIndex({ entries, onPick, active }: { entries: Entry[]; onPick: (id: number) => void; active: number | null }) {
  const [open, setOpen] = useState(() => storageGet(OPEN_KEY) !== "off");
  const [all, setAll] = useState(false);
  if (entries.length < INDEX_FROM) return null;
  const shown = all ? entries : entries.slice(0, INDEX_SHOWN);
  const rest = entries.length - shown.length;
  return (
    <nav className={open ? "entry-index" : "entry-index folded"} data-testid="entry-index" aria-label="일지 목록">
      <button type="button" className="entry-index-toggle" data-testid="entry-index-toggle" aria-expanded={open}
        title={open ? "일지 목록 접기" : "일지 목록 펴기"}
        onClick={() => setOpen((now) => { storageSet(OPEN_KEY, now ? "off" : "on"); return !now; })}>
        목록 {entries.length}건 <span className="files-caret" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <ol className="entry-index-list">
          {shown.map((entry) => {
            const likes = entry.likes?.length ?? 0, memos = splitMemos(entry.body).marks.length;
            return (
              <li key={entry.id}>
                <button type="button" className={active === entry.id ? "entry-index-row on" : "entry-index-row"} data-testid="entry-index-row" onClick={() => onPick(entry.id)}>
                  <span className="entry-index-date" title={entry.date}>{formatDate(entry.date)}</span>
                  <span className="entry-index-title">{entry.title}</span>
                  {(likes > 0 || memos > 0) && (
                    <span className="entry-index-marks">
                      {likes > 0 && <span title={`👍 ${likes}`}>👍 {likes}</span>}
                      {memos > 0 && <span title={`메모 ${memos}개`}>💬 {memos}</span>}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {open && (rest > 0 || all) && entries.length > INDEX_SHOWN && (
        <button type="button" className="link-button entry-index-more" data-testid="entry-index-more" onClick={() => setAll((now) => !now)}>
          {all ? "줄이기 ▴" : `더 보기 (${rest}건 더) ▾`}
        </button>
      )}
    </nav>
  );
}

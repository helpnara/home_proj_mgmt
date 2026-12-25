import { hasDraft } from "../unsaved";

/**
 * 가정용 TODO 82 (기업용 533) — 저장하지 않은 글이 남아 있다는 표시. 전에는 "작성 중" 이라 글이 미완성이라는 말로 읽혔다.
 * 누르면 그 편집기가 열리고 글이 되살아난다. `onOpen` 이 없으면(줄 전체가 이미 단추인 곳) 글자만.
 */
export default function DraftWaiting({ draftKey, onOpen }: { draftKey: string; onOpen?: () => void }) {
  if (!hasDraft(draftKey)) return null;
  const text = "저장 안 한 글 있음";
  const why = "고치다가 저장하지 않은 글이 남아 있습니다. 화면에 보이는 것은 마지막으로 저장한 내용입니다.";
  if (!onOpen) return <span className="draft-waiting" title={why}>{text}</span>;
  return (
    <button type="button" data-write className="draft-waiting" title={`${why} 누르면 그 글이 열립니다.`}
      onClick={(event) => { event.stopPropagation(); onOpen(); }}>
      {text}
    </button>
  );
}

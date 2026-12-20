import { useState } from "react";
import { attempt } from "../notify";

export type LikePerson = { name: string; at?: string };

/**
 * 가정용 TODO 70 — 👍(봤어요). 진행일지 · 메모마다 하나. 누르면 내 이름이 들고, 다시 누르면 빠진다.
 * 글을 꼭 남기지 않아도 "확인했어요" 를 알린다. 메모에 👍 가 달리면 그 메모는 "답할 메모" 에서 빠진다(서버).
 * 보기만 계정도 누른다 — 그래서 `data-write` 를 달지 않는다(읽기 전용 화면이 숨기는 단추가 아니다).
 */
export default function LikeButton({ people, me, onToggle, testid, what, showNames = true }: {
  people: LikePerson[] | undefined;
  me: string;
  onToggle: (on: boolean) => Promise<unknown>;
  testid: string;
  /** 화면 읽기 프로그램 · 올렸을 때 글 — "이 일지" · "이 메모" */
  what: string;
  showNames?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const list = people ?? [];
  const mine = Boolean(me) && list.some((person) => person.name === me);
  const names = list.map((person) => person.name);
  const tip = names.length ? `👍 ${names.join(" · ")}` : `${what}에 👍(봤어요)를 남깁니다 — 글을 쓰지 않아도 확인했다는 표시입니다`;
  return (
    <span className="like" data-testid={testid}>
      <button type="button" className={mine ? "ghost small like-button on" : "ghost small like-button"} aria-pressed={mine}
        aria-label={`${what}에 👍${names.length ? ` (${names.length}명: ${names.join(", ")})` : ""}`} title={tip} disabled={busy}
        onClick={async (event) => {
          event.stopPropagation();
          setBusy(true);
          await attempt(() => onToggle(!mine));
          setBusy(false);
        }}>
        <span aria-hidden="true">👍</span>{names.length > 0 && <span className="like-count">{names.length}</span>}
      </button>
      {showNames && names.length > 0 && <span className="like-names" data-testid={`${testid}-names`}>{names.join(" · ")}</span>}
    </span>
  );
}

/** 메모(답) 한 줄을 가리키는 열쇠 — 서버 entry_likes.memo_key 와 같은 꼴 */
export const memoKey = (mark: { date: string; by: string; text: string }) => `${mark.date}|${mark.by.trim()}|${mark.text.trim()}`;

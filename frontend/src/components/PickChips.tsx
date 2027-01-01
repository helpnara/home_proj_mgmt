import { TOUCH } from "../touch";

/**
 * 가정용 TODO 121 — 손가락 기기(아이폰 · 아이패드)에서는 브라우저의 자동완성 목록(`<datalist>`)을 쓰지 않는다.
 *
 * 아이폰은 그 목록을 칸 **위**에 띄워 칸의 이름과 바로 위 칸을 덮었다(사용자 화면 — 정리의 "받는 사람"). 어디에 띄울지는 브라우저가 정해
 * 우리가 옮길 수 없다. 그래서 손가락 기기에서는 목록을 떼고(`listFor`), 칸 아래에 **눌러 넣는 칩**을 세운다 — 진행일지 태그 ·
 * "쓰던 받는 사람" 과 같은 방식(칸을 밀어낼 뿐 덮지 않는다). 마우스 기기는 전처럼 칸 아래로 열리는 목록을 쓴다.
 */
export const listFor = (id: string): string | undefined => (TOUCH ? undefined : id);

type Option = string | { value: string; label?: string };
const squash = (text: string) => text.replace(/\s+/g, "").toLowerCase();

export default function PickChips({ options, value, onPick, label, multi = false, max = 6, typedOnly = false, show = TOUCH, testid }: {
  options: Option[]; value: string;
  /** 고른 뒤 칸에 들어갈 **전체 값**(여럿을 적는 칸이면 쉼표로 이은 것) */
  onPick: (value: string) => void;
  /** 칩 앞의 작은 이름("쓰던 그룹" 같은) */
  label: string;
  /** 쉼표로 여럿을 적는 칸 — 마지막 조각으로 거르고, 이미 적은 이름은 빼고, 고르면 덧붙인다 */
  multi?: boolean; max?: number;
  /** 고를 것이 많은 칸(앞선 일) — 글자를 쳤을 때만 보인다 */
  typedOnly?: boolean; show?: boolean; testid?: string;
}) {
  if (!show) return null;
  const all = options.map((option) => (typeof option === "string" ? { value: option, label: option } : { value: option.value, label: option.label ?? option.value }));
  const parts = multi ? value.split(",").map((part) => part.trim()) : [value.trim()];
  const last = parts[parts.length - 1] ?? "";
  // 여럿을 적는 칸 — 마지막 조각이 목록의 이름과 똑같으면 "다 적은 것" 으로 본다: 나머지 이름이 이어서 보이고, 고르면 쉼표로 덧붙는다.
  // 적다 만 조각이면 그 글자로 거르고, 고르면 그 조각을 바꾼다
  const complete = multi && all.some((row) => row.value === last);
  const kept = multi ? (complete ? parts : parts.slice(0, -1)).filter(Boolean) : [];
  const typed = complete ? "" : squash(last);
  if (typedOnly && !typed) return null;
  const rows = all
    .filter((row) => !kept.includes(row.value) && squash(row.value) !== typed)
    .filter((row) => !typed || squash(row.label).includes(typed))
    .slice(0, max);
  const pick = (picked: string) => onPick(multi ? [...kept, picked].join(", ") : picked);
  if (rows.length === 0) return null;
  return (
    <span className="tag-suggest pick-chips" data-testid={testid}>
      <span className="muted">{label}</span>
      {rows.map((row) => (
        <button key={row.value} type="button" className="tag-pick" onClick={() => pick(row.value)}>{row.label}</button>
      ))}
    </span>
  );
}

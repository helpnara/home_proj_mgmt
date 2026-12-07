import { useMemo, useState } from "react";
import type { ExperienceSkill, SkillEntry } from "../types";
import { axisLabel } from "../util";

/**
 * 경험의 역량 태그 입력 (TODO 409) — 브라우저 목록(datalist)에 사전 전체를 넣어 칸을 누르면 수십 줄이 늘어지던 것을 바꾼다.
 *
 * * `SkillTagInput` — 적으면 좁혀 보기: 칸 아래 작은 상자에 맞는 것만 많아야 8개(이름 · 같은 말 · 띄어쓰기 무시 · 초성),
 *   줄마다 `축 · 중분류`. ↑↓ · Enter 로 고르고 Esc 로 닫는다. 비어 있을 때는 "이 경험에 맞을 만한" 몇 개만.
 *   사전에 없는 이름은 그대로 적어도 된다(저장 · 확정 막지 않음).
 * * `SkillTagBrowser` — [사전에서 고르기]: 다 훑어볼 때만 여는 카드 안 펼침. 축 탭 → 중분류 묶음 → 칩.
 *   더하기(여러 개를 눌러 한 번에) · 바꾸기("사전에 없음" 줄의 [기존 역량으로] — 이름이 가까운 것부터) 두 쓰임.
 */
export const MAX_SHOWN = 8;
const AXES: ExperienceSkill["axis"][] = ["기술", "업무", "리더십", "문제해결"];
export const tagKey = (text: string) => text.replace(/[\s·・‧•_\-,]+/g, "").toLowerCase();

const CHO = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
/** 한글 글자 → 초성(ㄱㄴ…), 나머지는 그대로 */
const initials = (text: string) => [...tagKey(text)].map((ch) => {
  const code = ch.charCodeAt(0) - 0xac00;
  return code >= 0 && code < 11172 ? CHO[Math.floor(code / 588)] : ch;
}).join("");
const onlyInitials = (text: string) => /^[ㄱ-ㅎ]+$/.test(text);

const bigrams = (text: string) => { const k = tagKey(text); const out = new Set<string>(); for (let i = 0; i < k.length - 1; i += 1) out.add(k.slice(i, i + 2)); return out; };
export const likeness = (a: string, b: string) => {
  const x = bigrams(a), y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  x.forEach((g) => { if (y.has(g)) both += 1; });
  return (2 * both) / (x.size + y.size);
};

interface Match { entry: SkillEntry; via?: string }

/** 적은 글에 맞는 사전 항목 — 이름 앞부분 > 이름 안 > 같은 말 > 초성 순 */
export function matchSkills(text: string, dictionary: SkillEntry[], limit = MAX_SHOWN): Match[] {
  const q = tagKey(text);
  if (!q) return [];
  const scored: { m: Match; s: number }[] = [];
  for (const entry of dictionary) {
    const name = tagKey(entry.name);
    let s = name.startsWith(q) ? 4 : name.includes(q) ? 3 : 0;
    let via: string | undefined;
    if (!s) {
      const alias = entry.aliases.find((a) => tagKey(a).includes(q));
      if (alias) { s = 2; via = alias; }
    }
    if (!s && onlyInitials(q) && initials(entry.name).includes(q)) s = 1;
    if (s) scored.push({ m: { entry, via }, s });
  }
  scored.sort((a, b) => b.s - a.s || a.m.entry.name.length - b.m.entry.name.length);
  return scored.slice(0, limit).map((x) => x.m);
}

export function SkillTagInput({ value, dictionary, hints, disabled, onText, onPick }: {
  value: string;
  dictionary: SkillEntry[];
  /** 칸이 비었을 때 보일 "이 경험에 맞을 만한" 항목 */
  hints: SkillEntry[];
  disabled?: boolean;
  onText: (text: string) => void;
  onPick: (entry: SkillEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const typed = value.trim();
  const list: Match[] = typed ? matchSkills(typed, dictionary) : hints.slice(0, MAX_SHOWN).map((entry) => ({ entry }));
  const exact = dictionary.some((d) => d.name === typed);
  const show = open && list.length > 0 && !(exact && list.length === 1 && list[0].entry.name === typed);
  const pick = (entry: SkillEntry) => { onPick(entry); setOpen(false); };

  return (
    <span className="skill-tag-input">
      <input aria-label="역량 태그" disabled={disabled} value={value} autoComplete="off" role="combobox" aria-expanded={show}
        aria-autocomplete="list" placeholder="적으면 찾아 줍니다(초성도)"
        onFocus={() => { setOpen(true); setActive(0); }}
        onBlur={() => setOpen(false)}
        onChange={(event) => { onText(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(event) => {
          if (!show) return;
          if (event.key === "ArrowDown") { event.preventDefault(); setActive((active + 1) % list.length); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive((active - 1 + list.length) % list.length); }
          else if (event.key === "Enter") { event.preventDefault(); pick(list[active].entry); }
          else if (event.key === "Escape") { setOpen(false); }
        }} />
      {show && (
        <ul className="skill-tag-suggest" role="listbox" data-testid="skill-tag-suggest">
          {!typed && <li className="skill-tag-suggest-head muted" aria-hidden>이 경험에 맞을 만한 것</li>}
          {list.map(({ entry, via }, i) => (
            <li key={`${entry.axis}|${entry.name}`} role="option" aria-selected={i === active} className={i === active ? "on" : undefined}
              onMouseDown={(event) => { event.preventDefault(); pick(entry); }} onMouseEnter={() => setActive(i)}>
              <span className="skill-tag-name">{entry.name}</span>
              {via && <span className="muted"> ← {via}</span>}
              <span className="skill-tag-where muted">{axisLabel(entry.axis)}{entry.group ? ` · ${entry.group}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

export function SkillTagBrowser({ dictionary, chosen, mode, onToggle, onReplace, onClose }: {
  dictionary: SkillEntry[];
  /** 이미 넣은 태그 — 파랗게, 다시 누르면 뺀다(더하기 쓰임) */
  chosen: { axis: string; name: string }[];
  /** add — 여러 개를 더하고 빼기 / replace — "사전에 없음" 줄을 사전 것으로 바꾸기(그 줄의 축 · 이름) */
  mode: { kind: "add" } | { kind: "replace"; axis: string; name: string };
  onToggle: (entry: SkillEntry) => void;
  onReplace: (entry: SkillEntry) => void;
  onClose: () => void;
}) {
  const [axis, setAxis] = useState<string>(mode.kind === "replace" ? mode.axis : AXES[0]);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const inAxis = dictionary.filter((d) => d.axis === axis);
  const groups = useMemo(() => {
    const out = new Map<string, SkillEntry[]>();
    for (const d of inAxis) out.set(d.group || "(중분류 없음)", [...(out.get(d.group || "(중분류 없음)") ?? []), d]);
    return [...out.entries()];
  }, [inAxis]);
  const close = mode.kind === "replace"
    ? dictionary.map((d) => ({ d, s: likeness(mode.name, d.name) + (d.axis === mode.axis ? 0.15 : 0) })).filter((x) => x.s > 0.2).sort((a, b) => b.s - a.s).slice(0, 6).map((x) => x.d)
    : [];
  const isChosen = (d: SkillEntry) => chosen.some((c) => c.axis === d.axis && c.name === d.name);
  const chip = (d: SkillEntry) => (
    <button key={`${d.axis}|${d.name}`} type="button" className={isChosen(d) && mode.kind === "add" ? "chip on" : "chip"}
      aria-pressed={mode.kind === "add" ? isChosen(d) : undefined}
      onClick={() => (mode.kind === "add" ? onToggle(d) : onReplace(d))}>{d.name}</button>
  );

  return (
    <div className="skill-tag-browser" data-testid="skill-tag-browser">
      <div className="skill-tag-browser-head">
        <b>{mode.kind === "add" ? "사전에서 고르기" : `‘${mode.name}’ → 기존 역량으로`}</b>
        <span className="muted">{mode.kind === "add" ? "누르면 넣고, 다시 누르면 뺍니다" : "고르면 그 줄이 바뀝니다"}</span>
        <button type="button" className="ghost small" onClick={onClose}>닫기</button>
      </div>
      {close.length > 0 && (
        <div className="skill-tag-close"><span className="muted">이름이 가까운 것</span> {close.map(chip)}</div>
      )}
      <div className="skill-tag-axes" role="tablist" aria-label="축">
        {AXES.map((a) => (
          <button key={a} type="button" role="tab" aria-selected={axis === a} className={axis === a ? "chip on" : "chip"} onClick={() => setAxis(a)}>
            {axisLabel(a)} <b>{dictionary.filter((d) => d.axis === a).length}</b>
          </button>
        ))}
      </div>
      <div className="skill-tag-groups">
        {groups.map(([g, items], gi) => {
          // 묶음이 셋 이하면 모두, 많으면 첫 묶음만 펼쳐 둔다(나머지는 눌러 펼침)
          const isOpen = opened[g] ?? (groups.length <= 3 || gi === 0);
          const picked = items.filter(isChosen).length;
          return (
            <div key={g} className="skill-tag-group">
              <button type="button" className="link-button skill-tag-group-head" aria-expanded={isOpen} onClick={() => setOpened({ ...opened, [g]: !isOpen })}>
                {isOpen ? "▾" : "▸"} {g} <span className="muted">{items.length}{picked && mode.kind === "add" ? ` · 넣음 ${picked}` : ""}</span>
              </button>
              {isOpen && <div className="skill-tag-chips">{items.map(chip)}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

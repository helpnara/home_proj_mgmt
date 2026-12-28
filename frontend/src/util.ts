import { useCallback, useEffect, useRef } from "react";
import { useUnsaved } from "./unsaved";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/**
 * 화면에 보이는 날짜 — 가정용 TODO 35 U8. `2026-12-09` 꼴 대신 **"12월 9일"**, 올해가 아니면 "2025년 12월 9일".
 * `weekday` 를 켜면 "12월 9일 (수)". 파일 · 주소 · 입력 칸 · [표 복사] 의 값은 그대로 `YYYY-MM-DD` 다 — 여기서는 보이는 글만 바꾼다.
 * 날짜 꼴이 아니면(자유롭게 적은 값) 손대지 않는다.
 */
export function formatDate(value: string | null | undefined, weekday = false): string {
  if (!value) return "—";
  const found = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!found) return value.slice(0, 10);
  const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
  const text = `${year === new Date().getFullYear() ? "" : `${year}년 `}${month}월 ${day}일`;
  return weekday ? `${text} (${WEEKDAYS[new Date(year, month - 1, day).getDay()]})` : text;
}

/** 마감일까지 남은 일수. 지난 경우 음수. */
export function daysUntil(due: string | null | undefined): number | null {
  if (!due) return null;
  const target = new Date(`${due.slice(0, 10)}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

/** 끝난 일 — 마감이 지났다고 경고할 이유가 없다. */
const FINISHED_STATUSES = new Set(["done", "dropped"]);

/**
 * 마감 표시.
 * 빨간 초과 표시는 "기한이 지났는데 아직 못 끝냈다"는 경고이므로,
 * 이미 끝난 일(완료·중단)에는 띄우지 않는다. 그래야 진짜 늦은 일이 눈에 띈다.
 * 보류는 멈춰 있을 뿐 끝난 것이 아니라서 그대로 경고한다.
 */
/**
 * 1년을 넘긴 경과일은 "D+1368" 보다 "3년 넘음" 이 읽힌다 (TODO 232 H · 343 — 홈에만 있던 것을 모든 화면에).
 * 정확한 날수는 부르는 쪽이 title(마우스를 올리면)로 함께 둔다.
 */
export function sinceText(days: number | null | undefined): string {
  if (days === null || days === undefined) return "D+?";
  return days >= 365 ? `${Math.floor(days / 365)}년 넘음` : `D+${days}`;
}

export function dueLabel(
  due: string | null | undefined,
  status?: string,
): { text: string; tone: string } | null {
  const days = daysUntil(due);
  if (days === null) return null;
  if (status && FINISHED_STATUSES.has(status)) return null;
  if (days < 0) return { text: -days >= 365 ? `${sinceText(-days)} 지남` : `D+${-days} 지남`, tone: "danger" };
  if (days === 0) return { text: "D-day", tone: "danger" };
  if (days <= 7) return { text: `D-${days}`, tone: "warn" };
  return { text: `D-${days}`, tone: "muted" };
}

/** '2026-09-08T17:40:00+09:00' → '2026-09-08 17:40' */
/** 가정용 TODO 107 — 할 일 글 속 기한의 표시: "1/1까지 · D-4" · "1/15 이후" · "27년 5월까지". 기한이 없으면 null */
export function taskDueLabel(task: { due?: string | null; due_kind?: string; due_month?: boolean; due_days?: number }): { text: string; tone: "" | "warn" | "danger" } | null {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(task.due ?? "");
  if (!found) return null;
  const [year, month, day] = [Number(found[1]), Number(found[2]), Number(found[3])];
  const days = task.due_days ?? 0;
  const otherYear = year !== new Date(year, month - 1, day - days).getFullYear();   // 서버의 오늘 기준(기한 − 남은 날수)
  const when = task.due_month
    ? `${otherYear ? `${String(year).slice(2)}년 ` : ""}${month}월`
    : `${otherYear && Math.abs(days) > 180 ? `${String(year).slice(2)}.` : ""}${month}/${day}`;
  if (task.due_kind === "after") return { text: `${when} 이후`, tone: "" };
  const left = days < 0 ? ` · ${-days}일 지남` : days === 0 ? " · 오늘" : days <= 7 ? ` · D-${days}` : "";
  return { text: `${when}까지${left}`, tone: days < 0 ? "danger" : days <= 7 ? "warn" : "" };
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  // 가정용 TODO 55 — "2026-09-08T17:40:00+09:00" · "2026-09-08 17:40:13" 모두 "9월 8일 17:40"(초는 뺀다). 시각이 없으면 날짜만
  const found = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(value);
  if (!found) return value;
  return found[2] ? `${formatDate(found[1])} ${found[2]}` : formatDate(found[1]);
}

/** 가정용 TODO 55 — 달까지만: "2026-03-15" → "3월"(올해가 아니면 "2027년 3월"). 로드맵 줄기의 기간처럼 날까지 필요 없는 곳 */
export function formatMonth(value: string | null | undefined): string {
  const found = /^(\d{4})-(\d{2})/.exec(value ?? "");
  if (!found) return value ? value.slice(0, 7) : "—";
  return `${Number(found[1]) === new Date().getFullYear() ? "" : `${found[1]}년 `}${Number(found[2])}월`;
}

/** 시작·마감이 비어 있을 때 "— ~ —" 로 보이지 않게 한다. */
export function periodText(start: string | null | undefined, due: string | null | undefined): string {
  if (start && due) return `기간 ${formatDate(start)} ~ ${formatDate(due)}`;
  if (start) return `시작 ${formatDate(start)}`;
  if (due) return `마감 ${formatDate(due)}`;
  return "기간 미정";
}

export function todayIso(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

/**
 * 방금 연 편집기를 화면 안으로 데려온다.
 *
 * 편집기를 열면 2단이 1단으로 바뀌면서 화면 배치가 통째로 달라진다.
 * 스크롤 위치는 그대로 남으므로, 목록 아래쪽 항목을 고치려고 [수정]을 누르면
 * 편집기가 화면 밖으로 밀려 다시 찾아 내려가야 한다. 그 수고를 없앤다.
 *
 * 배치가 다시 그려진 뒤에 움직여야 엉뚱한 위치로 가지 않으므로 한 프레임 기다린다.
 * 상단 고정 헤더에 가리지 않는 것은 CSS 의 scroll-margin-top 이 맡는다.
 *
 * 편집을 닫고 원래 자리로 되돌아갈 때는 block="center" 를 쓴다. 닫으면서 목록을
 * 다시 읽어 오므로 높이가 조금 달라지는데, 가운데로 두면 그 정도 어긋남은 묻힌다.
 */
export function scrollEditorIntoView(
  el: HTMLElement | null,
  block: ScrollLogicalPosition = "start",
): void {
  if (!el) return;
  requestAnimationFrame(() => {
    el.scrollIntoView({ behavior: "smooth", block });
  });
}

/**
 * 다루던 것을 화면에 붙들어 둔다 (가정용 TODO 92).
 *
 * 편집을 여닫거나 확정 · 해제하면 2단 ↔ 1단으로 배치가 바뀌고 긴 양식이 사라져, 보던 자리가 화면 밖으로
 * 수천 px 밀려났다(일지가 많을수록 멀리). 배치가 바뀐 **바로 그때**(그리기 전, useLayoutEffect 에서) 부른다.
 * 이미 잘 보이는 자리(위 여백 ~ 화면의 `low` 만큼)에 있으면 움직이지 않는다 — 괜히 튀지 않게.
 * 자리가 통째로 바뀐 뒤라 부드럽게 굴리면 엉뚱한 곳을 훑고 지나간다 — 곧바로 옮긴다.
 */
export function keepInView(el: HTMLElement | null | undefined, low = 0.5): void {
  if (!el) return;
  const settle = () => {
    if (!el.isConnected || el.getClientRects().length === 0) return;   // 휴대폰의 다른 탭 등 숨은 것
    const head = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const top = el.getBoundingClientRect().top;
    if (top >= head - 12 && top <= window.innerHeight * low) return;
    el.scrollIntoView({ block: "start", behavior: "instant" });
  };
  settle();
  // 브라우저가 스스로 자리를 맞추는 것(scroll anchoring)이 뒤늦게 다시 옮길 수 있다 — 한 번 더 본다
  requestAnimationFrame(settle);
}

/** 일 금액의 단위. 사내에서 쓰는 표기를 그대로 따른다 (backend/app/config.py 와 같은 값). */
export const EFFECT_UNIT = "만원";

/**
 * 금액 한 줄 표기.
 *
 * 예산과 쓴 돈은 시점이 다른 별개의 값이다. 둘 다 있으면 `1.2 → 1.4` 로 나란히
 * 보여 "예상은 얼마였고 실제로 얼마였나"가 한눈에 들어오게 한다.
 * 아무것도 안 적힌 일은 null 을 돌려주고, 화면에서는 아예 그리지 않는다 —
 * "0"으로 적으면 실제로 예산이 0인 일과 구분되지 않는다.
 */
/**
 * 금액 한 숫자를 글자로 — **어디서나 소수 첫째 자리, 끝의 0 도 적는다** (TODO 156).
 *
 * `3` → `3.0`, `1.2` → `1.2`, `1.25` → `1.3`.
 * 전에는 둘째 자리까지 적고 끝의 0 을 뗐다(`3` · `3.5` · `1.25`) — 한 표 안에서 줄마다 자릿수가 달라
 * 눈으로 견주기 어려웠다. **입력·저장은 여전히 둘째 자리**(1억 2,500만 원, TODO 76)이고 보일 때만 줄인다.
 * 합계는 원래 값으로 더한 뒤 여기서 한 번 반올림한다 — 반올림한 값끼리 더하면 줄의 합과 어긋난다.
 *
 * `toFixed(1)` 을 그냥 쓰면 `1.15` 가 `1.1` 이 된다(2진수로 1.1499…). 저장 값은 둘째 자리까지라
 * 아주 작은 값을 더해 반올림하면 서버(`round`)·엑셀과 같은 사사오입이 된다.
 */
export function effectNumber(value: number): string {
  const tenths = Math.round(value * 10 + (value >= 0 ? 1e-9 : -1e-9));
  return (tenths / 10).toFixed(1);
}

/**
 * 표 안에서 값이 없거나 0 일 때 쓰는 표시 (TODO 158).
 * 표 밖(요약 카드·상세 화면)의 빈 값은 그대로 `—` 다 — 카드의 `0건` 은 "없다" 를 말하는 값이다.
 */
export const DASH = "-";

/** 표 칸의 수. 0 이면 `-` (TODO 158). */
export function cellCount(value: number | null | undefined, suffix = ""): string {
  return value ? `${value}${suffix}` : DASH;
}

/** 표 칸의 금액. 없거나 소수 첫째 자리에서 0 이면 `-` (TODO 156 · 158). */
export function cellEffect(value: number | null | undefined): string {
  if (value == null) return DASH;
  const text = effectNumber(value);
  return Number(text) === 0 ? DASH : text;
}

/** 표의 합계 줄 (TODO 157) — 걸러져 보이는 줄을 **원래 값으로** 더한다. 빈 값은 0 으로 본다. */
export function sumBy<T>(rows: T[], pick: (row: T) => number | null | undefined): number {
  return rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
}

/** 가정용 TODO 13 — 쓴 돈 ÷ 예산(%). 예산이 없거나 0, 쓴 돈이 없으면 null */
export function budgetPercent(expected: number | null | undefined, verified: number | null | undefined): number | null {
  if (!expected || expected <= 0 || verified == null) return null;
  return Math.round((verified / expected) * 100);
}

/** 만원 금액 — 정수면 정수로, 아니면 소수 둘째 자리까지(쉼표) */
export function formatMoney(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

/** 예산 대비 % 딱지 — 100% 를 넘으면 붉게, 80% 를 넘으면 노랗게 */
export function budgetTone(percent: number): "over" | "near" | "ok" {
  return percent > 100 ? "over" : percent >= 80 ? "near" : "ok";
}

export function effectText(
  expected: number | null | undefined,
  verified: number | null | undefined,
): { text: string; verified: boolean } | null {
  const num = effectNumber;
  if (expected != null && verified != null) {
    return { text: `${num(expected)} → ${num(verified)}`, verified: true };
  }
  if (verified != null) return { text: num(verified), verified: true };
  if (expected != null) return { text: num(expected), verified: false };
  return null;
}

/** Esc 로 닫히는 창 (TODO 169) — 승격 창 · 엑셀 [내용 보기] 가 Esc 에 안 닫혔다(사전점검 창만 닫혔다). */
export function useEscape(onEscape: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape, active]);
}

/**
 * 불러온 뒤 고치는 칸(설정 카드들)의 "저장 안 한 것" (TODO 211 ②).
 *
 * `useFormUnsaved` 는 **처음 그린 값**과 견준다 — 설정 카드는 빈 값으로 서고 서버 값이 뒤에 오므로, 그대로 쓰면
 * 불러오자마자 "고쳤다" 가 된다. 여기서는 **마지막으로 불러오거나 저장한 값**(saved)과 견준다.
 * saved 가 아직 없으면(불러오는 중 · 실패) 묻지 않는다. 고쳤는가를 돌려준다.
 */
export function useEditedUnsaved(key: string, current: unknown, saved: unknown, busy = false): boolean {
  const edited = saved !== undefined && saved !== null && JSON.stringify(current) !== JSON.stringify(saved);
  useUnsaved(key, edited && !busy);
  return edited;
}

/** 입력 양식의 [취소] · [닫기] · Esc — 고친 것이 있으면 한 번 묻는다 (TODO 211 ①, 편집기와 같은 문구) */
export const DISCARD_MESSAGE = "저장하지 않은 내용을 버릴까요?";

export function confirmDiscard(dirty: boolean): boolean {
  return !dirty || window.confirm(DISCARD_MESSAGE);
}

/**
 * 날짜 칸 검사 (TODO 212) — 서버 422 를 받기 전에 화면에서.
 * 시작이 끝보다 늦으면 문구를, 아니면 null. 한쪽이라도 비면 따지지 않는다.
 */
export function dateOrderProblem(start: string | null | undefined, end: string | null | undefined, startLabel: string, endLabel: string): string | null {
  if (!start || !end) return null;
  return start > end ? `${startLabel}(${start})이 ${endLabel}(${end})보다 늦습니다.` : null;
}

/**
 * 같은 조건으로 다시 부를 때 **늦게 온 옛 응답**을 버린다 (TODO 210 ①).
 * `const take = useLatest();` → 부를 때 `const mine = take();` → 응답에서 `if (!mine()) return;`
 */
export function useLatest(): () => () => boolean {
  const counter = useRef(0);
  useEffect(
    () => () => {
      counter.current += 1; // 떠난 화면에 늦게 온 응답도 버린다
    },
    [],
  );
  return useCallback(() => {
    counter.current += 1;
    const ticket = counter.current;
    return () => ticket === counter.current;
  }, []);
}

/**
 * 입력 양식의 Enter 규칙 (TODO 211 ⑥) — **한 줄 칸에서 누른 Enter** 인가.
 * 여러 줄 칸(textarea) · 단추 · 선택 상자 · 체크 · 한글 조합 중(IME) · Shift/Ctrl/Alt 와 함께면 아니다.
 * 목록에 줄을 더하는 칸(하기로 한 것 · 앞선 일)은 `data-enter="add"` 로 표시해 따로 다룬다.
 */
export function isPlainEnter(event: React.KeyboardEvent): boolean {
  if (event.key !== "Enter" || event.defaultPrevented) return false;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
  if ((event.nativeEvent as KeyboardEvent).isComposing || event.keyCode === 229) return false;
  const target = event.target as HTMLElement;
  if (!(target instanceof HTMLInputElement)) return false;
  if (target.dataset.enter === "add") return false;
  return !["checkbox", "radio", "button", "submit", "file", "reset"].includes(target.type);
}

/**
 * 줄을 눌러 여는 편의 — 단 **제목 링크 · 가운데 클릭 · Ctrl/Shift/⌘ 클릭은 브라우저에 맡긴다** (TODO 210 ⑤).
 * 새 탭으로 열려는 클릭을 가로채 지금 탭을 옮기면 안 된다. 글자를 끌어 고르는 중이어도 옮기지 않는다.
 */
export function openRowClick(event: React.MouseEvent, href: string): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if ((event.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
  if (window.getSelection()?.toString()) return;
  window.location.hash = href;
}

/** 역량 축의 보이는 이름 (TODO 273) — 저장 값 · 응답 형식의 키는 "기술" 그대로, 화면에서는 보유 기술과 헷갈리지 않게 "전문기술"(붙여 씀 — 274) */
export function axisLabel(axis: string): string {
  return axis === "기술" ? "전문기술" : axis;
}

/**
 * 글자 수에 맞춘 입력 칸 폭 (TODO 277) — 고정 폭(%)이면 세 글자 이름에도 250px 칸이 서서 표에 빈 공간이 컸다.
 * 한 열의 값들(자리표시 글 포함) 중 가장 긴 것에 맞춘다 — 한글 · 전각은 영문 두 칸쯤. `min` · `max` 는 글자 칸(ch) 수.
 */
export function fitWidth(texts: (string | undefined | null)[], min = 4, max = 40): string {
  const units = Math.max(0, ...texts.map((text) => [...(text ?? "")].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 1.9 : 1.05), 0)));
  return `calc(${Math.min(max, Math.max(min, Math.ceil(units)))}ch + 26px)`;
}

/** 394 — ISO 시각 → "2026-11-25 12:34"(파일에 적힌 그 PC 의 시각 그대로). 못 읽으면 "" */
export function stampText(iso: string | null | undefined): string {
  const found = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(iso ?? "");
  return found ? `${formatDate(found[1])} ${found[2]}:${found[3]}` : "";
}

/**
 * 394 — 진행일지 · 검토기록의 "2026-11-25 12:34 작성 / 2026-11-26 23:34 수정".
 * 고친 적이 없으면(분까지 같으면) "수정" 은 빼 줄을 짧게. 작성 시각이 없는 옛 기록(바깥에서 만든 파일)은 수정만, 둘 다 없으면 "".
 */
export function stampLine(createdAt: string | null | undefined, updatedAt: string | null | undefined): string {
  return stampParts(createdAt, updatedAt).join(" / ");
}

/** 가정용 TODO 54 — 위의 한 줄을 조각으로("… 작성" · "… 수정"). 조각 안에서는 줄이 꺾이지 않게 그리려고 나눈다 */
export function stampParts(createdAt: string | null | undefined, updatedAt: string | null | undefined): string[] {
  const made = stampText(createdAt);
  const changed = stampText(updatedAt);
  return [made && `${made} 작성`, changed && changed !== made && `${changed} 수정`].filter(Boolean) as string[];
}

/** 가정용 TODO 20 · 26 — 반복 간격 열쇠와 화면 이름(서버 projects.REPEATS 와 같다). 간격은 성격이 정한다 */
export const REPEATS: [string, string][] = [
  ["1y", "매년 반복"],
  ["6m", "반기별 반복"],
  ["3m", "분기별 반복"],
];

/** 가정용 TODO 26 — 성격의 고정 넷(서버 config.RHYTHMS 와 같다). 설정에서 고치거나 지울 수 없다 */
export const RHYTHMS = ["매년 반복", "반기별 반복", "분기별 반복", "반복 없음"];

export function repeatLabel(key: string | null | undefined): string {
  return REPEATS.find(([value]) => value === key)?.[1] ?? "";
}

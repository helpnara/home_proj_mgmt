/**
 * 본문의 금액 읽기 · 쓴 돈 칸의 덧셈 (가정용 TODO 97).
 *
 * 쓴 내용을 자세히 적다 보면 한 일지에 금액이 여럿이다("용돈 30만원 … 80,820원 … 35.5만원"). 합을 내려고 엑셀이나 계산기에
 * 한 번 더 옮겨 적고 있었다. 이미 적은 글에서 금액을 읽어 주고(무엇을 셀지는 사람이 고른다), 칸에서도 바로 더하게 한다.
 * 쓴 돈의 단위는 만원(소수 둘째 자리까지).
 */

export interface FoundAmount {
  /** 같은 글이 여럿이어도 가를 수 있는 이름 — "30만원#2" (둘째로 나온 30만원) */
  key: string;
  line: number;
  /** 적은 그대로 — "35.5만원" · "80,820원" */
  raw: string;
  /** 만원으로 */
  manwon: number;
  /** 그 줄의 글(글머리 · 체크 표시는 뺀다) */
  context: string;
  /** 그 줄에서 이 금액의 앞 · 뒤 글 — 한 줄에 금액이 여럿일 때 어느 것인지 짚어 보이려고 (가정용 TODO 98) */
  before: string;
  after: string;
  /** 처음부터 빼 두는 것 — 뒤에 "?" 가 붙었거나, 예정 · 예상 · 견적이거나, 계획 칸에 적은 금액 */
  unsure: boolean;
}

const NUM = "(\\d[\\d,]*(?:\\.\\d+)?)";
// 1 부호 · 2 억 3 (억 뒤) 만 · 4 만 5 (만 뒤) 천 · 6 천 · 7 원 · 8 단위 없이 세 자리씩 끊어 적은 수
// 8 (가정용 TODO 98) — "예상가격 : 255.270 (정가 319,000원…)" 의 앞 금액처럼 "원" 을 안 붙이고 쉼표 · 점으로 끊어 적은 수도 원으로 읽는다.
//   사람 수 · 걸음 수 같은 것(1,200명 · 12,000보 · 3,000km)과 영문 뒤에 붙은 수(v1.234)는 뺀다
const AMOUNT = new RegExp(
  `(?:(?<![\\d\\w가-힣)])([-−]))?(?<![\\d.,])(?:${NUM}\\s*억\\s*(?:${NUM}\\s*만\\s*)?원?|${NUM}\\s*만\\s*(?:${NUM}\\s*천\\s*)?원|${NUM}\\s*천\\s*원|${NUM}\\s*원`
  + `|((?<![A-Za-z#@/])\\d{1,3}(?:[,.]\\d{3})+)(?![\\d,.]|\\s*(?:%|명|개|건|장|권|회|번|보|점|살|세|km|kg|cm|mm|ml|[mgL](?![A-Za-z]))))`,
  "g",
);
const PLAN_HEAD = /^\s{0,3}#{2,3}\s*(다음\s*)?(계획|할\s*일)\s*$|^\s{0,3}#{2,3}\s*다음\s*$/;
const ANY_HEAD = /^\s{0,3}#{1,6}\s/;
const NOT_YET = /예정|예상|견적/;

const number = (text: string | undefined): number => (text ? Number(text.replace(/,/g, "")) : 0);
/** 원으로 적은 수 — "255.270" 처럼 점으로 세 자리씩 끊은 것은 끊는 점이다(원에는 소수가 없다) */
const won = (text: string | undefined): number => (text ? Number(/^\d{1,3}(?:\.\d{3})+$/.test(text) ? text.replace(/\./g, "") : text.replace(/,/g, "")) : 0);
const plain = (text: string): string => text.replace(/\*\*|__|`/g, "");
export const roundMoney = (value: number): number => Math.round(value * 100) / 100;

/** 본문에서 금액을 모두 — 나온 차례대로 */
export function amountsIn(body: string): FoundAmount[] {
  const out: FoundAmount[] = [];
  const seen = new Map<string, number>();
  let fenced = false;
  let plan = false;
  body.split("\n").forEach((text, line) => {
    if (text.trimStart().startsWith("```")) { fenced = !fenced; return; }
    if (fenced) return;
    if (ANY_HEAD.test(text)) { plan = PLAN_HEAD.test(text); return; }
    const lead = /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/.exec(text)![0].length;
    const context = plain(text.slice(lead)).trim();
    for (const found of text.matchAll(AMOUNT)) {
      const [whole, sign, eok, eokMan, man, manCheon, cheon, wonText, bare] = found;
      const value = eok !== undefined ? number(eok) * 10000 + number(eokMan)
        : man !== undefined ? number(man) + number(manCheon) / 10
          : cheon !== undefined ? number(cheon) / 10
            : won(wonText ?? bare) / 10000;
      if (!Number.isFinite(value) || value === 0) continue;
      const raw = whole.trim();
      const nth = (seen.get(raw) ?? 0) + 1;
      seen.set(raw, nth);
      const after = text.slice((found.index ?? 0) + whole.length, (found.index ?? 0) + whole.length + 4);
      out.push({
        key: `${raw}#${nth}`, line, raw, manwon: roundMoney(sign ? -value : value), context,
        before: plain(text.slice(Math.min(lead, found.index ?? 0), found.index ?? 0)).trimStart(),
        after: plain(text.slice((found.index ?? 0) + whole.length)).trimEnd(),
        unsure: plan || /^\s*\(?\s*\?/.test(after) || NOT_YET.test(text),
      });
    }
  });
  return out;
}

/** 고른 금액의 합(만원) */
export function sumAmounts(found: FoundAmount[], picked: (item: FoundAmount) => boolean): number {
  return roundMoney(found.filter(picked).reduce((sum, item) => sum + item.manwon, 0));
}

// ── 쓴 돈 칸의 덧셈 — "30+35.5+80820원" ────────────────────────────────────────────
const UNITS: Array<[RegExp, number]> = [[/^억\s*원?/, 10000], [/^만\s*원?/, 1], [/^천\s*원/, 0.1], [/^원/, 0.0001]];

/**
 * 칸에 적은 것을 만원 숫자로. 그냥 숫자("143.39" · "1,200" · "-5")도, 셈("30+35.5-5" · "(30+5)*2")도, 단위를 붙인 것("80820원+30만원")도 읽는다.
 * 치는 중인 끝의 연산자("30+")는 봐준다. 읽을 수 없으면 null. `eval` 은 쓰지 않는다.
 */
export function evalMoney(input: string): number | null {
  const text = input.replace(/[−–]/g, "-").replace(/[×xX]/g, "*").replace(/÷/g, "/").replace(/\s+/g, "").replace(/[-+*/]+$/, "");
  if (!text) return null;
  let at = 0;
  const fail = (): never => { throw new Error("읽을 수 없음"); };
  const value = (): number => {
    if (text[at] === "+") { at += 1; return value(); }
    if (text[at] === "-") { at += 1; return -value(); }
    if (text[at] === "(") {
      at += 1;
      const inner = sum();
      if (text[at] !== ")") fail();
      at += 1;
      return inner;
    }
    const found = /^\d[\d,]*(?:\.\d+)?|^\.\d+/.exec(text.slice(at));
    if (!found) return fail();
    at += found[0].length;
    let result = Number(found[0].replace(/,/g, ""));
    for (const [unit, times] of UNITS) {
      const hit = unit.exec(text.slice(at));
      if (hit) { at += hit[0].length; result *= times; break; }
    }
    return result;
  };
  const product = (): number => {
    let left = value();
    while (text[at] === "*" || text[at] === "/") {
      const op = text[at];
      at += 1;
      const right = value();
      left = op === "*" ? left * right : left / right;
    }
    return left;
  };
  const sum = (): number => {
    let left = product();
    while (text[at] === "+" || text[at] === "-") {
      const op = text[at];
      at += 1;
      const right = product();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };
  try {
    const result = sum();
    if (at !== text.length || !Number.isFinite(result)) return null;
    return roundMoney(result);
  } catch {
    return null;
  }
}

/** 그냥 숫자가 아니라 셈이나 단위가 든 글인가 — 칸을 벗어날 때 숫자로 바꿔 준다 */
export function isSum(input: string): boolean {
  return /[+*/×÷xX()억만천원]/.test(input) || /\d\s*[-−–]/.test(input);
}

/** 칸에 넣을 글 — 쉼표 없는 숫자 */
export function moneyText(value: number): string {
  return String(roundMoney(value));
}

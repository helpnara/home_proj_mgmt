// 마크다운 편집 규칙 시험 (TODO 321) — frontend/src/mdEdit.ts 를 esbuild 로 묶어 node 로 돌린다.
// 사용: node tests/ui/md-edit.mjs   (화면 없이 몇 초)
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const front = join(here, "..", "..", "frontend");
const require = createRequire(join(front, "package.json"));
const esbuild = require("esbuild");
const out = join(mkdtempSync(join(tmpdir(), "md-edit-")), "mdEdit.mjs");
await esbuild.build({ entryPoints: [join(front, "src", "mdEdit.ts")], bundle: true, format: "esm", outfile: out, logLevel: "silent" });
const md = await import(out);

let pass = 0, fail = 0;
const apply = (text, e) => text.slice(0, e.from) + e.insert + text.slice(e.to);
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass += 1; else { fail += 1; console.log(`  ✗ ${name}\n      기대 ${JSON.stringify(want)}\n      실제 ${JSON.stringify(got)}`); }
}
/** "|" 로 커서, "[" "]" 로 고른 범위를 적은 글 → [글, 처음, 끝] */
function at(s) {
  if (s.includes("[")) { const a = s.indexOf("["); const b = s.indexOf("]") - 1; return [s.replace("[", "").replace("]", ""), a, b]; }
  const c = s.indexOf("|"); return [s.replace("|", ""), c, c];
}
function show(text, e) { const t = apply(text, e); return t.slice(0, e.selStart) + (e.selStart === e.selEnd ? "|" : "[" + t.slice(e.selStart, e.selEnd) + "]") + t.slice(e.selEnd); }

// 서식 걸기 · 풀기
let [t, s, e] = at("가나 [다라] 마");
eq("굵게 걸기", show(t, md.toggleWrap(t, s, e, "**")), "가나 **[다라]** 마");
[t, s, e] = at("가나 **[다라]** 마");
eq("굵게 풀기(바깥 표시)", show(t, md.toggleWrap(t, s, e, "**")), "가나 [다라] 마");
[t, s, e] = at("가나 [**다라**] 마");
eq("굵게 풀기(고른 글 안 표시)", show(t, md.toggleWrap(t, s, e, "**")), "가나 [다라] 마");
[t, s, e] = at("가[나다 ]라");
eq("앞뒤 빈칸은 표시 밖", show(t, md.toggleWrap(t, s, e, "**")), "가**[나다]** 라");
[t, s, e] = at("가|나");
eq("고른 것 없으면 자리 글", show(t, md.toggleWrap(t, s, e, "~~")), "가~~[글]~~나");
// 가정용 TODO 110 — 형광펜 ==
[t, s, e] = at("가나 [다라] 마");
eq("형광펜 걸기", show(t, md.toggleWrap(t, s, e, "==")), "가나 ==[다라]== 마");
[t, s, e] = at("가나 ==[다라]== 마");
eq("형광펜 풀기(바깥 표시)", show(t, md.toggleWrap(t, s, e, "==")), "가나 [다라] 마");
[t, s, e] = at("가==나[]다==라");
eq("형광펜 안에 있으면 단추가 눌린 모양", md.activeAt(t, s).wraps.includes("=="), true);
[t, s, e] = at("a == b[] == c");
eq("빈칸으로 띄운 == 는 형광펜으로 치지 않는다(걸기는 그대로)", show(t, md.toggleWrap(t, s, e, "==")), "a == b==[글]== == c");
[t, s, e] = at("가 **[나]** 다");
eq("굵게 안의 기울임은 굵게를 안 푼다", show(t, md.toggleWrap(t, s, e, "*")), "가 ***[나]*** 다");

// 줄 앞 표시
[t, s, e] = at("[가\n나\n\n다]");
eq("번호 목록 — 1. 2. 3. 다시 셈, 빈 줄 그대로", apply(t, md.toggleLine(t, s, e, "number")), "1. 가\n2. 나\n\n3. 다");
[t, s, e] = at("[- 가\n- 나]");
eq("글머리 목록 풀기", apply(t, md.toggleLine(t, s, e, "bullet")), "가\n나");
[t, s, e] = at("[- 가\n  - 나]");
eq("글머리 → 할 일(들여쓰기 그대로)", apply(t, md.toggleLine(t, s, e, "task")), "- [ ] 가\n  - [ ] 나");
[t, s, e] = at("## 제|목");
eq("제목2 → 제목1 갈아 끼우기", apply(t, md.toggleLine(t, s, e, "h1")), "# 제목");
[t, s, e] = at("인|용");
eq("인용", apply(t, md.toggleLine(t, s, e, "quote")), "> 인용");

// 가정용 TODO 87 — 휴대폰 [제목] 하나로 돌아간다
for (const [now, next] of [["", "## "], ["## ", "### "], ["### ", "# "], ["# ", ""], ["- ", "## "]]) {
  eq(`제목 돌리기 — "${now}글" → "${next}글"`, show(`${now}글`, md.cycleHeading(`${now}글`, now.length, now.length)), `${next}글|`);
  eq(`제목 돌리기 — 빈 줄 "${now}" → "${next}"`, show(now, md.cycleHeading(now, now.length, now.length)), `${next}|`);
}
[t, s, e] = at("[\n## 가\n나]");
eq("제목 돌리기 — 여러 줄은 글이 있는 첫 줄 기준", apply(t, md.cycleHeading(t, s, e)), "\n### 가\n### 나");

// 가정용 TODO 86 — 빈 줄에 커서만 두고 눌러도 기본 형태가 나온다
const MARKS = { h1: "# ", h2: "## ", h3: "### ", bullet: "- ", number: "1. ", task: "- [ ] ", quote: "> " };
for (const [kind, mark] of Object.entries(MARKS)) {
  for (const [where, before, after] of [["빈 칸", "", ""], ["글 아래 빈 줄", "가\n", ""], ["글 사이 빈 줄", "가\n", "\n나"], ["글 위 빈 줄", "", "\n나"]]) {
    const text = before + after, pos = before.length;
    const once = md.toggleLine(text, pos, pos, kind);
    eq(`${where} — ${kind} 넣고 커서는 그 뒤`, show(text, once), `${before}${mark}|${after}`);
    const put = apply(text, once);
    eq(`${where} — ${kind} 한 번 더 누르면 지운다`, show(put, md.toggleLine(put, once.selStart, once.selEnd, kind)), `${before}|${after}`);
  }
  for (const [other, next] of Object.entries(MARKS)) if (other !== kind) eq(`빈 ${kind} → ${other} 로 바꾼다`, show(mark, md.toggleLine(mark, mark.length, mark.length, other)), `${next}|`);
}
eq("들여쓴 빈 줄 — 목록은 들여쓰기 그대로", show("- 가\n  ", md.toggleLine("- 가\n  ", 6, 6, "bullet")), "- 가\n  - |");
[t, s, e] = at("[- 가\n\n- 나]");
eq("여러 줄 — 사이 빈 줄이 있어도 풀린다", apply(t, md.toggleLine(t, s, e, "bullet")), "가\n\n나");
[t, s, e] = at("[- 가\n- ]");
eq("여러 줄 — 빈 항목도 함께 바뀐다", apply(t, md.toggleLine(t, s, e, "task")), "- [ ] 가\n- [ ] ");

// 목록에서 Enter
[t] = at("1. 가나|");
eq("번호 다음", show(t, md.enterInList(t, t.length)), "1. 가나\n2. |");
t = "- [x] 했음";
{ const e1 = md.enterInList(t, t.length); eq("할 일 다음은 빈 칸", [apply(t, e1), e1.selStart], ["- [x] 했음\n- [ ] ", t.length + 7]); }
[t] = at("- 가\n  - |");
eq("겹친 빈 항목 → 한 단계 위로", show(t, md.enterInList(t, t.length)), "- 가\n- |");
[t] = at("- 가\n- |");
eq("맨 위 빈 항목 → 표시 지움", show(t, md.enterInList(t, t.length)), "- 가\n|");
eq("목록이 아니면 null", md.enterInList("보통 글", 5), null);
[t, s] = at("- 가|나");
eq("글 가운데서 Enter — 뒤 글이 새 항목으로", show(t, md.enterInList(t, s)), "- 가\n- |나");

// 들여쓰기 · 내어쓰기
[t, s] = at("1. 가\n- |나");
eq("번호 아래는 세 칸", apply(t, md.shiftLines(t, s, s, true)), "1. 가\n   - 나");
[t, s] = at("1. 가\n2. |나");
eq("번호를 들이면 그 단계 1. 부터", apply(t, md.shiftLines(t, s, s, true)), "1. 가\n   1. 나");
[t, s] = at("1. 가\n   1. |나");
eq("내어 쓰면 위 번호 + 1", apply(t, md.shiftLines(t, s, s, false)), "1. 가\n2. 나");
[t, s] = at("- 가\n- |나");
eq("글머리 아래는 두 칸", apply(t, md.shiftLines(t, s, s, true)), "- 가\n  - 나");
[t, s] = at("- 가\n  - |나");
eq("내어쓰기", apply(t, md.shiftLines(t, s, s, false)), "- 가\n- 나");

// 표 · 링크
[t] = at("|");
eq("표 넣기", apply(t, md.insertTable(t, 0, 2, 2)), "| 제목1 | 제목2 |\n| --- | --- |\n|    |    |\n");
[t, s, e] = at("[사이트]");
eq("링크 — 주소 자리를 고름", show(t, md.insertLink(t, s, e)), "[사이트]([https://])");

// 줄바꿈 고치기
eq("U+2028 · 줄 앞 붙는 빈칸", md.repairLineBreaks("가\u2028\u00a0 - 나\u2029다 \u00a0라"), "가\n  - 나\n다 \u00a0라");
eq("고칠 것 없으면 null", md.repairLineBreaks("가\n나"), null);

// 눌린 모습
eq("커서가 굵게 안", md.activeAt("가 **나다** 라", 5).wraps, ["**"]);
eq("줄 종류", md.activeAt("- [ ] 할 일", 3).line, "task");

// 321 2단계 — 읽기 화면 체크박스 · `>>` 일 연결
eq("할 일 끝냄", md.toggleTask("- [ ] 가\n- [ ] 나", 1), "- [ ] 가\n- [x] 나");
eq("할 일 되돌림(번호 · 들여쓰기)", md.toggleTask("1. 가\n   2. [X] 나", 1), "1. 가\n   2. [ ] 나");
eq("할 일 줄이 아니면 null", md.toggleTask("- 가", 0), null);
eq(">> 찾을말", md.linkQuery("앞 >>V0", 6), { from: 2, query: "V0" });
eq(">> 빈칸 뒤면 아님", md.linkQuery(">>가 나", 5), null);
{ const tx = "관련 >>일|"; const c = tx.indexOf("|"); const t2 = tx.replace("|", "");
  eq("일 링크 넣기", show(t2, md.linkProject(t2, c, "P-12", "새 [일]")), "관련 [새 일](#/projects/P-12)|"); }

// 가정용 TODO 97 — 본문의 금액 읽기 · 쓴 돈 칸의 덧셈
{
  const outMoney = join(mkdtempSync(join(tmpdir(), "money-")), "money.mjs");
  await esbuild.build({ entryPoints: [join(front, "src", "money.ts")], bundle: true, format: "esm", outfile: outMoney, logLevel: "silent" });
  const money = await import(outMoney);
  const body = ["## 내용", "", "- 할머니", "  - 용돈 30만원(?) → 못 드린 것 같기도", "  - 방문해서 용돈(30만원) 전달 완료", "- 자전거 구입(35.5만원, 7/12@가게)", "- 엄마 : 용돈 30만원",
    "- 선물 구입(9/13@백화점)", "  - 80,820원(가게 하나), 98,100원(가게 둘)", "- 아빠 : 용돈 30만원", "- 장인어른 : 예정", "", "## 계획", "", "- [ ] 인증사진 등록 예정 : 38만원"].join("\n");
  const found = money.amountsIn(body);
  eq("금액을 차례대로 읽는다", found.map((a) => a.raw), ["30만원", "30만원", "35.5만원", "30만원", "80,820원", "98,100원", "30만원", "38만원"]);
  eq("만원으로", found.map((a) => a.manwon), [30, 30, 35.5, 30, 8.08, 9.81, 30, 38]);
  eq("? · 계획 칸의 금액은 처음부터 뺀다", found.map((a) => a.unsure), [true, false, false, false, false, false, false, true]);
  eq("같은 글도 가를 수 있다", found.filter((a) => a.raw === "30만원").map((a) => a.key), ["30만원#1", "30만원#2", "30만원#3", "30만원#4"]);
  eq("줄의 글(글머리 빼고)", found[2].context, "자전거 구입(35.5만원, 7/12@가게)");
  eq("고른 것의 합", money.sumAmounts(found, (a) => !a.unsure), 143.39);
  eq("단위 여러 가지", money.amountsIn("보증금1억원 / 월세240만원 · 1억 2,000만원 · 12만 3천원 · 5천원 · 1,200원 · 환급 -5만원").map((a) => a.manwon), [10000, 240, 12000, 12.3, 0.5, 0.12, -5]);
  eq("글머리의 - 는 빼기가 아니다 · 범위의 - 도", money.amountsIn("- 30만원\n10-20만원").map((a) => a.manwon), [30, 20]);
  eq("금액이 아닌 것", money.amountsIn("7/12 방문 · 3명 · 병원 · 2026년\n```\n30만원\n```").length, 0);
  eq("예정 · 견적 줄", money.amountsIn("견적 120만원\n잔금 50만원 예정\n계약금 10만원").map((a) => a.unsure), [true, true, false]);
  // 가정용 TODO 98 — 한 줄의 금액을 저마다 · 단위 없이 끊어 적은 수
  { const line = money.amountsIn("- ※ 예상가격 : 255.270 (정가 319,000원에서 20% 할인 수준)");
    eq("단위 없이 점으로 끊은 금액도 따로", line.map((a) => [a.raw, a.manwon, a.unsure]), [["255.270", 25.53, true], ["319,000원", 31.9, true]]);
    eq("줄에서 제 금액의 앞 · 뒤", [line[0].before, line[0].after, line[1].before, line[1].after], ["※ 예상가격 : ", " (정가 319,000원에서 20% 할인 수준)", "※ 예상가격 : 255.270 (정가 ", "에서 20% 할인 수준)"]); }
  eq("쉼표로 끊은 수 · 점으로 끊고 원", money.amountsIn("결제 1,234,567 완료 · 255.270원 · 35.5만원").map((a) => a.manwon), [123.46, 25.53, 35.5]);
  eq("금액이 아닌 끊은 수", money.amountsIn("참가 1,200명 · 12,000보 · 3,000km · 5,000개 · v1.234 · 2026.12.27 · 득표 12,345 건 · 30.5").length, 0);
  eq("칸의 덧셈", money.evalMoney("30+35.5+30+8.08+9.81+30"), 143.39);
  eq("그냥 숫자 · 쉼표 · 음수", [money.evalMoney("143.39"), money.evalMoney("1,200"), money.evalMoney("-5"), money.evalMoney(" 30 ")], [143.39, 1200, -5, 30]);
  eq("단위를 붙여서", money.evalMoney("30만원+80820원+98,100원+5천원"), 48.39);
  eq("곱하기 · 괄호 · 빼기", [money.evalMoney("(30+5)*2-10"), money.evalMoney("30×3"), money.evalMoney("100/4")], [60, 90, 25]);
  eq("치는 중인 끝의 +", money.evalMoney("30+35.5+"), 65.5);
  eq("읽을 수 없는 것", [money.evalMoney("삼십"), money.evalMoney("30+가"), money.evalMoney("(30"), money.evalMoney(""), money.evalMoney("1/0")], [null, null, null, null, null]);
  eq("셈인가", [money.isSum("30+5"), money.isSum("80820원"), money.isSum("30-5"), money.isSum("-5"), money.isSum("143.39"), money.isSum("1,200")], [true, true, true, false, false, false]);
  eq("칸에 넣을 글", [money.moneyText(143.392), money.moneyText(30)], ["143.39", "30"]);
}

console.log(`\n마크다운 편집 규칙 ${pass}건 통과, ${fail}건 실패`);
process.exit(fail ? 1 : 0);

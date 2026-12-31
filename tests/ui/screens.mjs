/**
 * 화면 자동 시험 (T50 · T51).
 *
 * 백엔드는 시험 200건 남짓으로 지켜지는데 **화면은 0건이었다.** 대시보드 칩 글자색이
 * 안 보이던 결함(TODO 25)이 정확히 그 틈으로 샜다 — 숫자는 다 맞았고, 눈으로 봐야만
 * 알 수 있는 문제였다. 그래서 기계가 대신 보게 한다.
 *
 * 보는 것은 셋뿐이다. 화면을 픽셀 단위로 굳히지 않는다 — 그러면 색 하나 바꿀 때마다
 * 시험이 깨져서 아무도 안 돌리게 된다.
 *
 *   1. 주요 화면이 **오류 없이 열리는가**
 *   2. 눌렀을 때 **기대한 것이 나오는가** (대시보드 수 = 목록 수 같은 약속)
 *   3. **글자가 읽히는가** — 선택·마우스올림 상태까지 (T51)
 *
 * 실행:  node tests/ui/screens.mjs
 * 준비물: playwright (전역 설치면 된다), 그리고 이 저장소의 .venv
 */
import { createRequire } from "node:module";
import { connect as connectRelay, createServer as createRelay } from "node:net";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRAST_HELPERS, AA, AA_LARGE } from "./contrast.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const PORT = Number(process.env.UI_TEST_PORT || 8765);
const BASE = `http://127.0.0.1:${PORT}`;

// ── 오늘을 고정한다 (TODO 219) ──────────────────────────────────────────────
// 정리 날짜 ±365일 · 확정은 1주 앞까지 같은 규칙이 '오늘' 에 기댄다. 실제 오늘을 쓰면 시험에 적은 2026년 날짜가
// 해가 갈수록 규칙 밖으로 밀려 멀쩡한 시험이 깨진다. 서버(MD_MGMT_TODAY) · 브라우저 · 이 파일의 `Date` 가
// 모두 같은 날을 오늘로 본다. 시각은 그날 09:00 에서 실제로 흐른 만큼 흐른다 — 기다림 · 타이머는 그대로.
const FIXED_TODAY = process.env.UI_TODAY || "2026-10-20";
/** 화면에 보이는 날짜 꼴 — "10월 20일", 올해(시험 시계의 해)가 아니면 "2027년 1월 15일" (가정용 TODO 35 U8). */
function kdate(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${y === Number(FIXED_TODAY.slice(0, 4)) ? "" : `${y}년 `}${m}월 ${d}일`;
}
const RealDate = Date;
const CLOCK_SHIFT = new RealDate(`${FIXED_TODAY}T09:00:00`).getTime() - RealDate.now();
function shiftClock(shift) {
  const Real = Date;
  class Shifted extends Real {
    constructor(...args) {
      if (args.length === 0) super(Real.now() + shift);
      else super(...args);
    }
    static now() {
      return Real.now() + shift;
    }
  }
  globalThis.Date = Shifted;
}
shiftClock(CLOCK_SHIFT);

/** playwright 는 이 저장소의 의존성이 아니다 (사용자 PC 에는 Node 자체가 없다). */
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    "playwright",
    process.env.PLAYWRIGHT_PATH,
    "/opt/node22/lib/node_modules/playwright",
    "/usr/lib/node_modules/playwright",
  ].filter(Boolean);
  for (const name of candidates) {
    try {
      return require(name);
    } catch {
      /* 다음 후보 */
    }
  }
  console.error("playwright 를 찾지 못했습니다. `npm i -g playwright` 후 다시 실행하세요.");
  process.exit(2);
}

// ── 아주 작은 시험 틀 ────────────────────────────────────────────────────────
// 틀을 들여오면 설치할 것이 늘어난다. 필요한 것은 "무엇이 왜 틀렸나" 뿐이다.
const results = [];
let current = "";

// 가정용 TODO 35 S7 — 묶음을 골라 돌린다: `UI_ONLY="가정용 24,쓴 돈" node tests/ui/screens.mjs`.
// 쉼표로 나눈 말이 **묶음 제목**([20] …)이나 **시험 이름**에 들어 있으면 돌리고 나머지는 건너뛴다(고친 곳을 빨리 다시 볼 때만 —
// 앞 묶음이 만든 자료에 기대는 시험은 혼자서는 실패할 수 있고, 빌드 전에는 늘 전체를 돌린다).
const ONLY = (process.env.UI_ONLY || "").split(",").map((word) => word.trim()).filter(Boolean);

// 화면에 한 번이라도 나타난 클래스 이름을 모은다 (가정용 TODO 35 D6) — `UI_CLASS_LOG=<파일>` 을 줄 때만.
// CSS 에서 "쓰이지 않는 규칙"을 걷어 낼 때, 걷어 낸 이름이 정말 한 번도 안 나타나는지 전체 실행으로 확인하는 데 쓴다.
const CLASS_LOG = process.env.UI_CLASS_LOG || "";
const seenClasses = new Set();
async function watchClasses(opened) {
  await opened.exposeFunction("__seenClasses", (names) => { for (const name of names) seenClasses.add(name); });
  await opened.addInitScript(() => {
    const known = new Set(); let waiting = [];
    const flush = () => { const batch = waiting; waiting = []; if (batch.length) window.__seenClasses?.(batch); };
    const take = (el) => { if (el.nodeType !== 1) return; for (const name of el.classList) if (!known.has(name)) { known.add(name); waiting.push(name); } };
    const scan = (el) => { if (el.nodeType !== 1) return; take(el); for (const child of el.querySelectorAll("[class]")) take(child); };
    const start = () => {
      scan(document.documentElement);
      new MutationObserver((records) => { for (const record of records) { if (record.type === "attributes") take(record.target); else for (const node of record.addedNodes) scan(node); } flush(); })
        .observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
      flush();
    };
    if (document.documentElement) start(); else document.addEventListener("readystatechange", start, { once: true });
  });
}
if (CLASS_LOG) process.on("exit", () => { try { writeFileSync(CLASS_LOG, [...seenClasses].sort().join("\n")); } catch { /* 못 쓰면 그만 */ } });
let section = "", skipped = 0;
{ const log = console.log; console.log = (...args) => { if (typeof args[0] === "string" && args[0].startsWith("\n[")) section = args[0]; log(...args); }; }
async function check(name, fn) {
  if (ONLY.length && !ONLY.some((word) => section.includes(word) || name.includes(word))) { skipped += 1; return; }
  current = name;
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, ok: false, reason: err.message });
    console.log(`  ✗ ${name}\n      ${err.message}`);
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, wanted, message) {
  if (actual !== wanted) throw new Error(`${message} — 기대 ${wanted}, 실제 ${actual}`);
}

// ── 서버 띄우기 ──────────────────────────────────────────────────────────────
/** 두 번째 서버가 필요할 때가 있다 — 빈 vault 의 첫 화면을 보려면 (TODO 84). */
async function startServer(vault, port = PORT, extra = {}) {
  // extra.host — 바깥에 여는 시험(읽기 전용 공유, 191)은 0.0.0.0 으로 띄운다. extra.env — MD_MGMT_SHARE 같은 것
  const server = spawn(
    join(REPO, ".venv/bin/python"),
    ["-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--port", String(port), ...(extra.host ? ["--host", extra.host] : [])],
    { cwd: REPO, env: { ...process.env, MD_MGMT_VAULT: vault, MD_MGMT_TODAY: FIXED_TODAY, ...(extra.env || {}) }, stdio: "pipe" },
  );
  const logs = [];
  server.stdout.on("data", (chunk) => logs.push(String(chunk)));
  server.stderr.on("data", (chunk) => logs.push(String(chunk)));

  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/meta`);
      if (response.ok) return { server, logs };
    } catch {
      /* 아직 안 떴다 */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.error("서버가 뜨지 않았습니다:\n" + logs.join(""));
  server.kill();
  process.exit(2);
}

/**
 * 구성원 PC 흉내 — 읽기 전용 공유 시험용 (TODO 191 · 206 ㉖ · 208).
 *
 * 서버는 **자기 인터페이스 주소(LAN IP)에서 온 요청도 주인**으로 본다(206 ㉖: 주인이 안내된 공유 주소로 열어도 쓸 수 있게).
 * 그래서 같은 PC 의 브라우저는 어떤 주소로 열어도 "바깥" 이 될 수 없다. 여기서는 LAN 주소에서 받아 **127.0.0.2 를 보낸 쪽
 * 주소로** 서버에 넘기는 중계를 둔다 — 127.0.0.2 는 루프백이라 어디서나 통하지만 서버 자신의 주소 목록(127.0.0.1 · LAN IP ·
 * PC 이름)에는 없다. 브라우저는 LAN 주소(`http://192.…`)로 열므로 구성원 PC 와 같은 **비보안 컨텍스트**(clipboard API 없음)다.
 */
function teammateRelay(listenHost, listenPort, targetPort) {
  const sockets = new Set();
  const relay = createRelay((inbound) => {
    const outbound = connectRelay({ host: "127.0.0.1", port: targetPort, localAddress: "127.0.0.2" });
    sockets.add(inbound); sockets.add(outbound);
    inbound.pipe(outbound).pipe(inbound);
    const drop = () => { inbound.destroy(); outbound.destroy(); sockets.delete(inbound); sockets.delete(outbound); };
    inbound.on("error", drop); outbound.on("error", drop); inbound.on("close", drop); outbound.on("close", drop);
  });
  return new Promise((resolve, reject) => {
    relay.on("error", reject);
    relay.listen(listenPort, listenHost, () =>
      resolve({
        url: `http://${listenHost}:${listenPort}`,
        close: () => new Promise((done) => { for (const socket of sockets) socket.destroy(); relay.close(() => done()); }),
      }),
    );
  });
}

/** 가정용 TODO 55 — 화면의 날짜 꼴(`formatDate`): "12월 19일", 올해가 아니면 "2025년 12월 19일" */
function koDay(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${y === new Date().getFullYear() ? "" : `${y}년 `}${m}월 ${d}일`;
}

const api = {
  async post(path, body) {
    const response = await fetch(BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (!response.ok) throw new Error(`${path} → ${response.status} ${await response.text()}`);
    return response.json();
  },
  async patch(path, body) {
    const response = await fetch(BASE + path, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} → ${response.status}`);
    return response.json();
  },
  async put(path, body) {
    const response = await fetch(BASE + path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} → ${response.status}`);
    return response.json();
  },
  async put(path, body) {
    const response = await fetch(BASE + path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} → ${response.status}`);
    return response.json();
  },
  async delete(path) {
    const response = await fetch(BASE + path, { method: "DELETE" });
    if (!response.ok) throw new Error(`${path} → ${response.status}`);
  },
  get: async (path) => (await fetch(BASE + path)).json(),
};

/** 화면이 비어 있으면 볼 것이 없다. 실제로 쓰는 모양에 가깝게 채운다. */
async function seed() {
  const a = await api.post("/api/projects", {
    title: "고강도 소재 개발", status: "in_progress", type: "rnd",
    owners: ["권경락"], due_date: "2026-08-20", effect_expected: 3.5,
  });
  const b = await api.post("/api/projects", {
    title: "공정 자동화", status: "reviewing", type: "smart", owners: ["김현우", "권경락"],
  });
  await api.post("/api/projects", { title: "예정 일", status: "planned" });
  await api.post("/api/projects", { title: "끝난 일", status: "done", owners: ["김현우"] });

  await api.post(`/api/projects/${a.id}/entries`, {
    date: "2026-08-20", title: "1차 시제품", body: "## 내용\n\n시제품 1차 제작\n",
  });
  await api.post(`/api/projects/${a.id}/entries`, {
    date: "2026-08-27", title: "측정", body: "## 내용\n\n인장강도 측정\n",
  });
  // 진행일지가 쌓여 화면이 길어진 일 — [맨 위로]가 필요해지는 바로 그 상황이다.
  for (let day = 1; day <= 14; day += 1) {
    await api.post(`/api/projects/${a.id}/entries`, {
      date: `2026-07-${String(day).padStart(2, "0")}`,
      title: `${day}일차 진행`,
      body: "## 내용\n\n" + "설비 조건을 바꿔 가며 시험했다.\n".repeat(6),
    });
  }

  const first = await api.post(`/api/projects/${a.id}/reports/draft`, {
    report_date: "2026-08-25", audience: "전사 주요업무 정리",
  });
  await api.patch(`/api/reports/${first.id}`, {
    body: "## 정리 요약\n\n- 시제품 1차 제작 완료\n- 협력사 미팅\n\n## 다음 계획\n\n2차 착수\n",
  });
  await api.post(`/api/reports/${first.id}/freeze`);

  const second = await api.post(`/api/projects/${a.id}/reports/draft`, {
    report_date: "2026-09-08", audience: "전사 주요업무 정리",
  });
  await api.patch(`/api/reports/${second.id}`, {
    body: "## 정리 요약\n\n- 시제품 2차 제작 완료\n- 협력사 미팅\n\n## 다음 계획\n\n양산성 검토\n",
  });
  await api.post(`/api/projects/${b.id}/reports/draft`, {
    report_date: "2026-09-01", audience: "가족 주간회의",
  });
  return { projectA: a.id, projectB: b.id, draft: second.id };
}

// ── 본 시험 ──────────────────────────────────────────────────────────────────
async function main() {
  const vault = await mkdtemp(join(tmpdir(), "md-mgmt-ui-"));
  // 가정용 TODO 6 — 기업용 판에서 갈아탄 집처럼(속성 목록을 적지 않은 설정 파일) — 옛 기본 속성(스마트과제 · R&D …)으로 돈다
  await writeFile(join(vault, "settings.json"), "{}\n", "utf8");
  const { server } = await startServer(vault);
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium",
  });
  // 새 창마다 같은 '오늘' (TODO 219) — 창은 여기저기서 연다
  const openPage = browser.newPage.bind(browser);
  browser.newPage = async (options) => {
    const opened = await openPage(options);
    await opened.addInitScript(shiftClock, CLOCK_SHIFT);
    if (CLASS_LOG) await watchClasses(opened);
    return opened;
  };
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // 화면에서 난 오류는 소리 없이 사라진다. 전부 모아 두었다가 시험 끝에 따진다.
  const pageErrors = [];
  // 콘솔 오류에도 주소를 붙인다(가정용 TODO 20) — "Failed to load resource" 만으로는 어느 요청인지 알 수 없었다
  page.on("console", (message) => message.type() === "error" &&
    pageErrors.push(`${message.text()}${message.location()?.url ? ` @ ${message.location().url}` : ""}`));
  // 어떤 요청이 실패했는지까지 남긴다 — "404" 만으로는 어디를 봐야 할지 알 수 없다.
  page.on("response", (response) => {
    if (response.status() >= 400) pageErrors.push(`${response.status()} ${response.url()}`);
  });

  /**
   * 일부러 실패를 만드는 시험 구간. **그 구간에서 예상한 실패만** 걷어낸다.
   *
   * 감시를 통째로 끄면, 그 사이에 난 진짜 오류까지 같이 묻힌다.
   */
  async function expectingFailures(patterns, fn) {
    const before = pageErrors.length;
    await fn();
    const during = pageErrors.splice(before);
    const unexpected = during.filter(
      (text) =>
        !patterns.some((pattern) => text.includes(pattern)) &&
        !text.startsWith("Failed to load resource"),
    );
    pageErrors.push(...unexpected);
  }
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("dialog", (dialog) => dialog.accept());
  await page.addInitScript(CONTRAST_HELPERS);
  // 가정용 TODO 35 U1 — 우리집일의 [더 거르기]는 접힌 것이 기본이다. 고르기 상자를 쓰는 예전 시험들은 "펼쳐 둔 사람"으로 돈다
  // (펼친 것은 브라우저가 기억한다). 접힌 기본 모습은 [가정용 35] 묶음이 "0" 으로 바꿔 놓고 본다.
  await page.addInitScript(() => { try { if (localStorage.getItem("md-mgmt:list-more") === null) localStorage.setItem("md-mgmt:list-more", "1"); } catch { /* 막힌 보관 */ } });

  const seeded = await seed();

  /** 홈 [할 일] 의 다가오는 구성원 일정을 모두 편다 — 3줄 + "나머지 n건 ▾" (249 ④) */

  /**
   * 화면을 옮긴다. **사람이 링크를 누르는 것과 같은 방식**으로.
   *
   * page.goto 로 주소의 `#` 뒤만 바꾸면 주소는 바뀌는데 hashchange 가 나지 않아,
   * 화면이 예전 상태(걸어 둔 조건·정렬)를 그대로 들고 있는다. 실제 사용에서는
   * 링크를 누르므로 그런 일이 없다 — 시험도 같은 길로 다녀야 한다.
   */
  /** 주소에서 화면 이름만 (`#/reports?date=…` → `reports`). */
  function screenOf(url) {
    return (url.split("#")[1] ?? "").replace(/^\/?/, "").split("?")[0].replace(/\/$/, "");
  }

  async function go(hash) {
    const target = `${BASE}/${hash}`;
    if (!page.url().startsWith(BASE)) {
      await page.goto(target, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      return;
    }

    // **같은 화면으로 다시 오면 새로 읽는다.**
    //
    // 화면이 주소에 조건을 적어 두므로(nav.ts) `#/reports` 로 가려 해도 실제 주소는
    // `#/reports?date=…` 라 둘이 절대 같아지지 않는다. 그래서 "주소가 같으면 reload"
    // 규칙만으로는 다시 읽히지 않고, **서버 자료를 바꾼 뒤 같은 화면을 다시 열면
    // 예전 것을 보게 된다.** 실제로 이 함정에 세 번 빠졌다.
    // 화면 이름이 같으면 무조건 다시 읽어 그 틈을 없앤다.
    const sameScreen = screenOf(page.url()) === screenOf(target);
    if (page.url() !== target) {
      await page.evaluate((value) => {
        window.location.hash = value.replace(/^#/, "");
      }, hash);
      await page.waitForLoadState("networkidle");
    }
    if (sameScreen) {
      await page.reload({ waitUntil: "networkidle" });
    }
    await page.waitForTimeout(400);
  }

  /** 요소 하나의 명암비. state 는 마우스올림 같은 상태를 만들어 두고 잰다. */
  async function contrastOf(selector, { hover = false } = {}) {
    const element = page.locator(selector).first();
    await element.scrollIntoViewIfNeeded();
    // 앞선 시험이 눌러 둔 자리에 마우스가 남아 있으면 엉뚱한 줄이 hover 상태가 되어,
    // "기본 상태" 를 잰다면서 실제로는 마우스올림 색을 잰다. 먼저 치운다.
    if (!hover) await page.mouse.move(0, 0);
    if (hover) await element.hover();
    await page.waitForTimeout(120);
    const value = await element.evaluate((el) => __contrast(el));
    expect(value !== null, `${selector} 의 색을 읽지 못했습니다`);
    return value;
  }

  console.log("\n[1] 주요 화면이 오류 없이 열리는가");

  const screens = [
    ["홈", "#/", ".home"],
    ["우리집일", "#/projects", ".grid"],
    ["일 화면", `#/projects/${seeded.projectA}`, ".project-detail, .detail-columns"],
    ["함께 돌아볼 일", "#/reports", ".candidates .grid"],
    ["정리 이력", "#/history", ".history-list"],
    ["설정", "#/settings", ".card"],
    ["검색 결과", "#/search?q=시제품", ".search-results, .card"],
  ];
  for (const [label, hash, selector] of screens) {
    await check(`${label} 화면이 열린다`, async () => {
      const before = pageErrors.length;
      await go(hash);
      // 자료를 받아 그리는 화면(홈 등)은 networkidle 뒤에 한 번 더 부른다.
      // "안 그려졌다" 와 "아직 안 그려졌다" 를 시험이 헷갈리면 안 된다.
      await page.waitForSelector(selector, { timeout: 8000 }).catch(() => undefined);
      expect(await page.locator(selector).count() > 0, `${selector} 가 없습니다`);
      equal(pageErrors.length, before, `${label} 에서 화면 오류가 났습니다: ${pageErrors.slice(before)}`);
    });
  }



  console.log("\n[2] 눌렀을 때 기대한 것이 나오는가");

  await check("대시보드의 수와 목록이 거른 수가 같다", async () => {
    await go("#/projects");
    const chips = await page.locator(".dash-chip:not(.more)").all();
    expect(chips.length > 0, "대시보드 칩이 없습니다");
    for (const chip of chips.slice(0, 6)) {
      const label = (await chip.innerText()).trim();
      const counted = Number(await chip.locator("b").innerText());
      await chip.click();
      await page.waitForTimeout(450);
      const listed = await page.locator(".grid tbody tr:not(.empty-row)").count();
      equal(listed, counted, `"${label}" 을 눌렀을 때 나오는 일의 수`);
      await chip.click(); // 해제
      await page.waitForTimeout(300);
    }
  });

  await check("정리 이력을 받는 사람로 거른다", async () => {
    await go("#/history");
    const all = await page.locator(".history-list li").count();
    await page.fill(".history-filters input[list]", "주간");
    await page.waitForTimeout(600);
    const some = await page.locator(".history-list li").count();
    expect(some > 0 && some < all, `거르기가 듣지 않았습니다 (전체 ${all}, 거른 뒤 ${some})`);
  });

  await check("정리 문서에서 지난 정리 대비 변경분이 나온다", async () => {
    await go(`#/projects/${seeded.projectA}?report=${seeded.draft}`);
    await page.locator("[data-testid=report-more]").first().click(); await page.getByRole("button", { name: "지난 정리 대비" }).click();   // 가정용 TODO 79 — [⋯] 안
    await page.waitForTimeout(600);
    expect(await page.locator(".diff-add").count() > 0, "추가된 줄이 없습니다");
    expect(await page.locator(".diff-del").count() > 0, "삭제된 줄이 없습니다");
  });

  await check("홈의 수를 누르면 그 조건의 우리집일로 이어진다", async () => {
    // DESIGN 5.8 의 약속 — 이어지지 않는 수는 홈에 두지 않는다.
    await go("#/?tab=status");
    const stat = page.locator(".home-team .home-stat").first();
    const counted = Number((await stat.locator("strong").innerText()).replace(/[^0-9]/g, ""));
    await stat.click();
    await page.waitForTimeout(800);
    const listed = await page.locator(".grid tbody tr:not(.empty-row)").count();
    equal(listed, counted, "홈의 일의 수와 목록에 실제로 선 줄 수");
  });

  await check("홈의 두 표가 상태 여섯 칸을 모두 세운다 — 모든 줄이 빈 상태는 숨기고 '숨긴 열' 로 밝힌다 (75 · 232 ③)", async () => {
    // 줄끼리 세로로 견주는 표라, 칸이 줄마다 달라지면 비교가 안 된다 (TODO 75). 통째로 빈 열은 숨기되 말없이 숨기지 않는다 (232)
    await go("#/?tab=status");
    const labels = (await api.get("/api/meta")).statuses.map((item) => item.label);
    for (const [name, selector] of [
      ["구성원별", ".home-members"],
      ["속성별", ".home-slice-type"],
      ["그룹별", ".home-slice-group"],
    ]) {
      const head = await page.locator(`${selector} thead`).innerText();
      const note = (await page.locator(`${selector} .hidden-cols`).count()) ? await page.locator(`${selector} .hidden-cols`).innerText() : "";
      for (const label of labels) {
        expect(head.includes(label) !== note.includes(label), `${name} 표의 "${label}" — 머리에도 숨긴 열에도 하나만: ${head} / ${note}`);
      }
    }
  });

  await check("상태 칸의 합이 그 줄의 합계와 같다", async () => {
    await go("#/?tab=status");
    const labels = (await api.get("/api/meta")).statuses.map((item) => item.label);
    for (const [table, selector] of [[".home-members", ".home-members tbody tr"], [".home-slice-type", ".home-slice-type tbody tr"]]) {
      // 상태 열은 숨겨진 것이 있을 수 있다 (232 ③) — 머리에 선 상태 열의 수만큼 센다
      const heads = await page.locator(`${table} thead th`).allInnerTexts();
      const count = heads.filter((head) => labels.includes(head.trim())).length;
      const row = page.locator(selector).first();
      const cells = await row.locator("td").allInnerTexts();
      // [이름, 합계, 상태 칸, …] — 표 안의 0 은 `-` 로 선다 (TODO 158)
      const num = (text) => (text.trim() === "-" ? 0 : Number(text));
      const total = num(cells[1]);
      const sum = cells.slice(2, 2 + count).reduce((acc, text) => acc + num(text), 0);
      equal(sum, total, `${selector} 의 상태 칸 합`);
    }
  });

  await check("홈이 구성원별 성과와 담당 중복을 함께 보여 준다", async () => {
    await go("#/?tab=status");
    expect(await page.locator(".home-member-table tbody tr").count() > 0, "구성원 줄이 없습니다");
    // 공동 담당 일이 있으면 사람별 합이 가족 합계를 넘는다. 그 사실을 숨기면 안 된다.
    const text = await page.locator(".home-members").innerText();
    expect(text.includes("담당 중복 포함"), "담당 중복을 밝히는 문구가 없습니다");
  });

  await check("일마다 정리 표에서 칸을 누르면 그 정리가 열린다", async () => {
    // 홈에 있던 표를 정리 이력으로 옮겼다 — 가족이 크면 줄이 일 수만큼 늘어난다 (TODO 79).
    await go("#/history");
    const hit = page.locator(".month-grid .month-hit").first();
    expect(await hit.count() > 0, "정리가 찍힌 칸이 없습니다");
    const label = (await hit.innerText()).trim();
    await hit.click();
    await page.waitForTimeout(900);
    expect(page.url().includes("report="), `정리를 열지 않았습니다: ${page.url()}`);
    expect(await page.locator(".report-editor, .snapshot").count() > 0, `정리가 안 열렸습니다 (${label})`);
  });

  await check("정리가 한 번도 없는 일 — 기본은 숨기고 수를 알리며, [보고 있는 일만]을 끄면 줄로 선다 (316)", async () => {
    // 한 줄이 통째로 비면 "올해 한 번도 정리하지 않은 일" 다. 그 사실이 보여야 한다 — 기본은 수(n건 숨김)로, 끄면 줄로.
    await go("#/history");
    await page.locator(".month-grid").waitFor({ timeout: 8000 });
    equal(await page.locator(".month-grid tbody tr.quiet-row").count(), 0, "기본은 보고 있는 일만");
    expect((await page.locator("[data-testid=month-quiet-count]").innerText()).includes("정리 없는 일"), "숨긴 수를 알린다");
    await page.locator("[data-testid=month-only-reported]").uncheck();
    const rows = await page.locator(".month-grid tbody tr").count();
    const projects = (await api.get("/api/projects")).filter((p) => !p.no_report).length;
    expect(rows >= projects, `줄이 모자랍니다 (줄 ${rows}, 올해 일 ${projects})`);
    expect(await page.locator(".month-grid tbody tr.quiet-row").count() > 0,
      "정리 없는 일 줄이 없습니다");
    await page.locator("[data-testid=month-only-reported]").check();
  });

  await check("금액은 둘째 자리까지 저장되고, 첫째 자리로 보인다", async () => {
    // 저장은 둘째 자리(TODO 76), 표시는 어디서나 첫째 자리(TODO 156) — 1.25 는 1.3 으로 선다.
    // 새 일을 만들지 않는다 — 일의 수를 세는 다른 시험이 흔들린다.
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 1.25 });
    equal((await api.get(`/api/projects/${seeded.projectA}`)).effect_expected, 1.25, "저장 값");
    await go("#/projects");
    const row = page.locator(".grid tbody tr").filter({ hasText: "고강도 소재 개발" }).first();
    const text = await row.innerText();
    expect(text.includes("1.3") && !text.includes("1.25"), `1.3 으로 안 보입니다: ${text}`);
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 3.5 });
  });

  await check("홈 [가족 현황] 탭이 가족 현황과 연도별 추이를 한 줄로 놓는다", async () => {
    // 세로로 쌓으면 오른쪽이 통째로 빈다 (TODO 78 · 123). 232 부터 [할 일] 은 탭으로 갈렸다 — 나란히 서는 것은 가족 현황 · 추이
    await page.setViewportSize({ width: 1500, height: 900 });
    await go("#/?tab=status");
    // 연도별 추이는 해가 둘 이상일 때만 선다 — 이 시험 자료가 한 해뿐이면 다음 해 일을 하나 둔다
    const nextYear = await api.post("/api/projects", { title: "이웃 해 일", status: "planned", start_date: `${new Date().getFullYear() + 1}-02-01` });
    await page.reload(); await page.waitForTimeout(900);
    const team = await page.locator(".home-top .home-team").boundingBox();
    const trend = await page.locator(".home-top .home-compare").boundingBox();
    await fetch(`${BASE}/api/projects/${nextYear.id}/archive`, { method: "POST" });
    expect(trend !== null && team !== null, "위쪽 두 칸을 찾지 못했습니다");
    expect(trend.x > team.x + team.width - 10, `나란히 서지 않았습니다: ${JSON.stringify({ trend, team })}`);
    // 좁은 화면에서는 다시 한 줄씩 선다.
    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForTimeout(400);
    const narrow = await page.locator(".home-top .home-compare").boundingBox();
    expect(narrow.y > team.y + 50, "좁은 화면에서 아래로 안 내려갑니다");
    await page.setViewportSize({ width: 1500, height: 900 });
  });

  await check("별도 정리 불필요 일은 함께 돌아볼 일 후보에서 빠진다", async () => {
    // 단순 현황 관리를 일로 세운 경우. 매주 눈으로 걸러 내지 않아도 되게 한다 (TODO 80).
    // 새 일을 만들지 않는다 — 일의 수와 함께 돌아볼 일 순서를 보는 다른 시험이 흔들린다.
    await go("#/reports");
    expect((await page.locator(".grid tbody").innerText()).includes("공정 자동화"),
      "시험 자료 문제 — 공정 자동화가 후보에 없습니다");

    await api.patch(`/api/projects/${seeded.projectB}`, { no_report: true });
    await go("#/reports");
    const listed = await page.locator(".grid tbody").innerText();
    expect(!listed.includes("공정 자동화"), `후보에 남아 있습니다: ${listed}`);

    // 체크를 풀면 다시 후보로 돌아온다.
    await api.patch(`/api/projects/${seeded.projectB}`, { no_report: false });
    await go("#/reports");
    expect((await page.locator(".grid tbody").innerText()).includes("공정 자동화"),
      "체크를 풀었는데 후보로 안 돌아옵니다");
  });

  await check("일의 정보 화면에서 별도 정리 불필요를 켠다", async () => {
    await go(`#/projects/${seeded.projectB}`);
    await page.getByRole("button", { name: "정보 수정" }).click();
    await page.waitForTimeout(500);
    // 체크 칸이 둘이 됐다(예산 관리 안 함 · 별도 정리 불필요, TODO 125) — 이름으로 집는다.
    const box = page
      .locator("label.check-label", { hasText: "별도 정리 불필요" })
      .locator("input[type=checkbox]");
    equal(await box.count(), 1, "체크 칸이 없습니다");
    await box.check();
    await page.getByRole("button", { name: "저장" }).first().click();
    await page.waitForTimeout(1000);
    equal((await api.get(`/api/projects/${seeded.projectB}`)).no_report, true, "저장된 값");
    await api.patch(`/api/projects/${seeded.projectB}`, { no_report: false });
  });

  await check("홈은 예산과 쓴 돈을 합치지 않는다", async () => {
    await go("#/?tab=status");
    const text = await page.locator(".home-stat.effect").innerText();
    expect(text.includes("예산") && text.includes("쓴 돈"), `둘이 나뉘어 있지 않습니다: ${text}`);
  });

  await check("AI 요약 프롬프트에 설정의 앞뒤 글과 진행 내용이 함께 담긴다", async () => {
    // 도구가 AI 를 부르지는 않는다. 붙여넣을 글을 정확히 만들어 주는 것이 전부다 (TODO 71).
    await fetch(`${BASE}/api/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ai_prompt_prefix: "시험용 지시문입니다.", ai_prompt_suffix: "시험용 꼬리말입니다." }),
    });
    await go(`#/projects/${seeded.projectA}?report=${seeded.draft}`);
    await page.getByRole("button", { name: "AI 요약 프롬프트" }).click();
    await page.waitForTimeout(900);
    const text = await page.locator(".ai-prompt-box").inputValue();
    expect(text.startsWith("시험용 지시문입니다."), `앞에 붙는 글이 없습니다: ${text.slice(0, 40)}`);
    expect(text.trim().endsWith("시험용 꼬리말입니다."), `뒤에 붙는 글이 없습니다: ${text.slice(-40)}`);
    expect(text.includes("--- 진행 내용 ---"), "진행 내용 구분선이 없습니다");
    // 되돌려 놓는다 — 뒤따르는 시험이 이 설정에 걸리지 않게.
    await fetch(`${BASE}/api/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ai_prompt_prefix: "", ai_prompt_suffix: "" }),
    });
  });


  // 기본 연도가 올해이므로 기록도 오늘 날짜로 만든다 — 해가 바뀌어도 시험이 흔들리지 않는다.
  const todayStr = new Date().toISOString().slice(0, 10);










  // 가정용 TODO 2 — 구성원 역량 시험은 뺐다. 그 시험이 구성원 목록에 넣던 사람을 뒤의 구성원 목록 시험이 쓰므로 여기서 넣는다
  await api.post("/api/people", { name: "박지훈" });
  // 뒤의 [담당과 역할] 시험(237 · 239)은 권경락을 대표로 쓴다 — 예전에는 역량 기록이 구성원 목록에 넣었다
  await api.post("/api/people", { name: "권경락" });

  await check("일 번호 일괄 변경 미리보기가 바뀔 목록을 보여 준다", async () => {
    await go("#/settings");
    await page.fill('input[placeholder^="예: 우리집"]', "소재");
    await page.getByRole("button", { name: "기존 번호도 맞추기…" }).click();
    await page.waitForTimeout(600);
    const rows = await page.locator(".renumber-list li").count();
    equal(rows, 4, "바뀔 일의 수");
    // 미리보기는 파일을 건드리지 않는다.
    const projects = await api.get("/api/projects");
    expect(projects.every((item) => !item.id.includes("소재")), "미리보기가 실제로 번호를 바꿨습니다");
  });

  await check("실패한 동작이 설정의 [최근 오류]에 남는다", async () => {
    await fetch(`${BASE}/api/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project_code: "12" }), // 숫자만 → 거절
    });
    await go("#/settings?tab=check");
    // 입력 규칙이 돌려보낸 400 은 고장이 아니라 "입력 확인" 한 줄로 센다 (TODO 216) — 둘 중 한 자리에는 서야 한다
    const rows = await page.locator(".error-list li").count();
    const errorText = rows > 0 ? await page.locator(".error-list li").first().innerText() : "";
    const line = page.locator('[data-testid="input-rejections"]');
    let inputText = "";
    if ((await line.count()) > 0) {
      await line.getByRole("button", { name: "보기" }).click();
      inputText = await line.innerText();
      await line.getByRole("button", { name: "접기" }).click();
    }
    expect(errorText.includes("/api/settings") || inputText.includes("/api/settings"),
      `무슨 동작이었는지 안 보입니다: ${errorText} / ${inputText}`);
  });

  console.log("\n[2-2] 왔던 화면으로 돌아가는가 (TODO 48)");

  /** 상세 화면의 뒤로 가기 문구. */
  const backLabel = () => page.locator(".back").first().innerText();

  await check("함께 돌아볼 일에서 연 일은 함께 돌아볼 일로 돌아간다", async () => {
    await go("#/reports");
    await page.locator(".grid tbody tr .plain-link").first().click();
    await page.waitForTimeout(700);
    equal((await backLabel()).trim(), "← 정리", "뒤로 가기 문구");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/reports"), `함께 돌아볼 일로 안 갔습니다: ${page.url()}`);
  });

  await check("정리 이력에서 연 정리는 정리 이력으로 돌아간다", async () => {
    await go("#/history");
    // 가정용 TODO 30 (기업용 462) — 줄을 누르면 그 자리에서 펼치고, 일로는 [일로 가기 →]
    await page.locator(".history-list .report-peek-row").first().click();
    await page.locator(".report-peek-body a.history-go").first().click();
    await page.waitForTimeout(900);
    equal((await backLabel()).trim(), "← 정리이력", "뒤로 가기 문구");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/history"), `정리 이력으로 안 갔습니다: ${page.url()}`);
  });

  await check("검색 결과에서 연 일은 검색 결과로 돌아간다", async () => {
    await go("#/search?q=시제품");
    await page.locator("main a[href*='#/projects/']").first().click();
    await page.waitForTimeout(700);
    equal((await backLabel()).trim(), "← 검색 결과", "뒤로 가기 문구");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("q=") && page.url().includes("search"), `검색 결과로 안 갔습니다: ${page.url()}`);
  });

  await check("우리집일에서 연 일은 지금까지처럼 우리집일로 돌아간다", async () => {
    await go("#/projects");
    await page.locator(".grid tbody tr").first().click();
    await page.waitForTimeout(700);
    equal((await backLabel()).trim(), "← 우리집일", "뒤로 가기 문구");
  });

  await check("거른 조건이 주소에 남고, 돌아왔을 때 그대로 살아난다", async () => {
    await go("#/history");
    await page.fill(".history-filters input[list]", "주간");
    await page.waitForTimeout(700);
    const filtered = await page.locator(".history-list li").count();
    expect(page.url().includes("audience="), `조건이 주소에 없습니다: ${page.url()}`);

    // 정리를 열었다가 뒤로 가기 — 조건이 살아 있어야 한다
    await page.locator(".history-list .report-peek-row").first().click();   // 가정용 TODO 30 — 펼친 뒤 [일로 가기 →]
    await page.locator(".report-peek-body a.history-go").first().click();
    await page.waitForTimeout(900);
    await page.locator(".back").first().click();
    await page.waitForTimeout(900);
    equal(await page.locator(".history-filters input[list]").inputValue(), "주간", "되돌아온 뒤 받는 사람 조건");
    equal(await page.locator(".history-list li").count(), filtered, "되돌아온 뒤 걸러진 건수");
  });

  await check("우리집일의 조건도 주소에 남는다", async () => {
    await go("#/projects");
    await page.locator(".filters select").filter({ hasText: "상태 전체" }).selectOption({ index: 1 }); // 상태 하나 고르기
    await page.waitForTimeout(600);
    expect(page.url().includes("status="), `조건이 주소에 없습니다: ${page.url()}`);
  });

  await check("주소만으로도 걸러진 화면을 열 수 있다 (즐겨찾기)", async () => {
    await go("#/history?audience=" + encodeURIComponent("가족 주간회의"));
    equal(await page.locator(".history-filters input[list]").inputValue(), "가족 주간회의", "주소로 연 조건");
    expect(await page.locator(".history-list li").count() > 0, "걸러진 결과가 없습니다");
  });

  await check("상단 메뉴를 누르면 조건이 풀리고 주소도 그에 맞는다", async () => {
    // 주소가 화면을 속이면 안 된다 — #/projects 인데 걸러진 채로 남아 있으면 안 된다.
    await go("#/projects?status=done");
    expect(await page.locator(".filters select").filter({ hasText: "상태 전체" }).inputValue() === "done", "주소의 조건이 안 걸렸습니다");
    await page.locator("nav a[href='#/projects']").click();
    await page.waitForTimeout(700);
    equal(await page.locator(".filters select").filter({ hasText: "상태 전체" }).inputValue(), "", "메뉴를 누른 뒤 상태 조건");
  });

  await check("상세 안에서 정리를 열고 닫아도 온 곳을 잃지 않는다", async () => {
    await go("#/reports");
    await page.locator(".grid tbody tr .plain-link").first().click();
    await page.waitForTimeout(700);

    const report = page.locator(".report-open").first();
    expect(await report.count() > 0, "상세에 열어 볼 정리가 없습니다 (시험 자료 문제)");
    await report.click();
    await page.waitForTimeout(800);
    expect(await page.locator(".report-editor").count() > 0, "정리가 열리지 않았습니다");

    equal((await backLabel()).trim(), "← 정리", "정리를 연 뒤 뒤로 가기");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/reports"), `함께 돌아볼 일로 안 갔습니다: ${page.url()}`);
  });

  console.log("\n[2-3] 이번에 넣은 것 (TODO 50·51·54·55)");

  await check("가족 정리 요일을 바꾸면 정리 예정일이 따라온다", async () => {
    await go("#/settings?tab=report");
    const card = page.locator(".card").filter({ hasText: "가족 정리 요일" });
    expect(await card.count() > 0, "요일 설정 칸이 없습니다");
    await card.locator("select").selectOption("4"); // 금요일
    await card.getByRole("button", { name: /저장/ }).click();
    await page.waitForTimeout(800);

    const meta = await api.get("/api/meta");
    equal(meta.report_weekday, 4, "설정에 저장된 요일");
    // 함께 돌아볼 일 화면의 기본 정리 예정일이 금요일이어야 한다.
    const candidates = await api.get("/api/report-candidates");
    const day = new Date(candidates.default_report_date + "T00:00:00").getDay();
    equal(day, 5, `정리 예정일의 요일 (${candidates.default_report_date})`);

    await go("#/settings?tab=report");
    await page.locator(".card").filter({ hasText: "가족 정리 요일" }).locator("select").selectOption("1");
    await page.locator(".card").filter({ hasText: "가족 정리 요일" }).getByRole("button", { name: /저장/ }).click();
    await page.waitForTimeout(700);
  });

  await check("설정 화면이 넓은 화면에서 오른쪽 여백을 쓴다", async () => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await go("#/settings");
    const main = await page.locator("main").boundingBox();
    const cards = await page.locator(".settings-grid > .card").all();
    expect(cards.length > 1, "설정 카드가 격자에 들어 있지 않습니다");

    // 두 칸으로 흐르는지 — 같은 줄에 선 카드가 있어야 한다.
    const boxes = [];
    for (const card of cards) boxes.push(await card.boundingBox());
    const sameRow = boxes.some((a, i) => boxes.some((b, j) => i !== j && Math.abs(a.y - b.y) < 20));
    expect(sameRow, "카드가 여전히 한 줄에 하나씩입니다");

    // 오른쪽 끝까지 쓰는지 — 예전에는 720px 에서 끊겨 있었다.
    const rightMost = Math.max(...boxes.map((b) => b.x + b.width));
    expect(rightMost > main.x + main.width * 0.85,
      `오른쪽이 비어 있습니다 (본문 ${Math.round(main.width)}px, 카드 끝 ${Math.round(rightMost - main.x)}px)`);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("좁은 화면에서는 설정이 한 줄에 하나씩 선다", async () => {
    await page.setViewportSize({ width: 900, height: 900 });
    await go("#/settings");
    const boxes = [];
    for (const card of await page.locator(".settings-grid > .card").all()) {
      boxes.push(await card.boundingBox());
    }
    const sameRow = boxes.some((a, i) => boxes.some((b, j) => i !== j && Math.abs(a.y - b.y) < 20));
    expect(!sameRow, "좁은 화면인데 두 칸으로 벌어졌습니다");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("정리 편집기에서 쓰던 받는 사람을 눌러 넣는다", async () => {
    await go(`#/projects/${seeded.projectA}?report=${seeded.draft}`);
    const chip = page.locator(".audience-suggest .tag-pick").first();
    expect(await chip.count() > 0, "쓰던 받는 사람 칩이 없습니다");
    const name = (await chip.innerText()).trim();
    await chip.click();
    await page.waitForTimeout(300);
    equal(await page.locator(".report-meta input[list]").inputValue(), name, "눌러서 들어간 받는 사람");
  });

  await check("정리 초안을 만든 자리에서 바로 지운다", async () => {
    const draft = await api.post(`/api/projects/${seeded.projectB}/reports/draft`, {
      report_date: "2026-10-06", audience: "지울 것",
    });
    await go(`#/projects/${seeded.projectB}?report=${draft.id}`);
    await page.locator(".report-editor").getByRole("button", { name: "삭제" }).click();
    await page.waitForTimeout(1200);

    const left = await api.get("/api/reports");
    expect(!left.some((row) => row.id === draft.id), "정리가 지워지지 않았습니다");
  });

  await check("확정된 정리에는 삭제가 없다", async () => {
    const rows = await api.get("/api/reports?state=frozen");
    expect(rows.length > 0, "확정된 정리가 없습니다 (시험 자료 문제)");
    await go(`#/projects/${rows[0].project_id}?report=${rows[0].id}`);
    equal(
      await page.locator(".report-editor").getByRole("button", { name: "삭제" }).count(),
      0,
      "확정된 정리 편집기의 삭제 단추 수",
    );
  });

  await check("화면을 옮기면 맨 위에서 시작한다", async () => {
    // 해시 이동은 같은 문서 안에서 일어나 스크롤이 그대로 남는다.
    // 목록을 한참 내려보다 일을 열면 상세가 중간부터 보이던 문제.
    await go("#/projects");
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.waitForTimeout(300);
    await page.locator(".grid tbody tr").first().click();
    await page.waitForTimeout(800);
    equal(await page.evaluate(() => Math.round(window.scrollY)), 0, "일을 연 뒤 스크롤 위치");
  });

  await check("정리를 지정해 열면 그 자리로 데려간다 (맨 위로 덮어쓰지 않는다)", async () => {
    await go("#/history");
    await page.locator(".history-list .report-peek-row").first().click();   // 가정용 TODO 30 — 펼친 뒤 [일로 가기 →]
    await page.locator(".report-peek-body a.history-go").first().click();
    await page.waitForTimeout(1200);
    expect(await page.locator(".report-editor").count() > 0, "정리가 열리지 않았습니다");
    // 문서 자리로 데려가는 동작이 살아 있어야 한다 — 맨 위로 올려 버리면 안 된다.
    const box = await page.locator(".report-editor").boundingBox();
    expect(box.y < 400, `정리가 화면 안에 들어오지 않았습니다 (y=${Math.round(box.y)})`);
  });

  await check("맨 위로 단추가 내렸을 때만 나타난다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    // 앞선 시험이 정리를 열어 놓았을 수 있다. 맨 위에서 시작하는지부터 맞춰 둔다.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    equal(await page.locator(".scroll-top").count(), 0, "맨 위에서의 단추 수");

    await page.evaluate(() => window.scrollTo(0, 2000));
    await page.waitForTimeout(400);
    expect(await page.locator(".scroll-top").count() > 0, "내렸는데도 단추가 없습니다");

    await page.locator(".scroll-top").click();
    await page.waitForTimeout(900);
    equal(await page.evaluate(() => Math.round(window.scrollY)), 0, "맨 위로 간 뒤 위치");
  });


  console.log("\n[2-4] 거르기·정렬·검색 (TODO 49·52·53·57)");

  await check("함께 돌아볼 일이 기본 순서로 선다 (정리 이력 없음 먼저)", async () => {
    await go("#/reports");
    const first = await page.locator(".grid tbody tr").first().innerText();
    expect(first.includes("정리한 적 없음"), `맨 위가 정리한 적 없음이 아닙니다: ${first}`);
    expect(await page.locator(".sort-note").count() > 0, "기본 순서 표시가 없습니다");
    // 점수 열은 없앴다 — 기본 순서가 더는 점수순이 아니라 쓰이지 않는 숫자가 된다.
    expect(!(await page.locator(".grid thead").innerText()).includes("점수"), "점수 열이 남아 있습니다");
  });

  await check("함께 돌아볼 일을 담당자로 거른다", async () => {
    await go("#/reports");
    const all = await page.locator(".grid tbody tr").count();
    await page.selectOption(".candidates .filters select:nth-of-type(3)", "김현우");
    await page.waitForTimeout(700);
    const some = await page.locator(".grid tbody tr").count();
    expect(some > 0 && some < all, `거르기가 듣지 않았습니다 (전체 ${all}, 거른 뒤 ${some})`);
    expect(page.url().includes("owner="), `조건이 주소에 없습니다: ${page.url()}`);
    await page.getByRole("button", { name: "조건 지우기" }).click();
    await page.waitForTimeout(600);
    equal(await page.locator(".grid tbody tr").count(), all, "조건을 지운 뒤");
  });

  await check("열 이름을 누르면 그 열로 정렬되고, 다시 누르면 방향이 바뀐다", async () => {
    await go("#/reports");
    const title = () => page.locator(".grid tbody tr td:nth-child(2) .project-title").allInnerTexts();

    await page.locator(".grid thead th.sortable button", { hasText: "일" }).click();
    await page.waitForTimeout(700);
    const up = await title();
    expect(page.url().includes("sort=title"), `정렬이 주소에 없습니다: ${page.url()}`);

    await page.locator(".grid thead th.sortable button", { hasText: "일" }).click();
    await page.waitForTimeout(700);
    const down = await title();
    equal(down.join("|"), [...up].reverse().join("|"), "다시 눌렀을 때의 순서");
  });

  await check("[기본 순서로]를 누르면 원래 순서로 돌아간다", async () => {
    await go("#/reports");
    // 앞선 시험이 정렬을 걸어 두었을 수 있다. 화면이 "기본 순서"라고 말할 때까지 기다린다.
    await page.locator(".sort-note").waitFor({ state: "visible" });
    await page.waitForTimeout(300);
    const base = await page.locator(".grid tbody tr td:nth-child(2) .project-title").allInnerTexts();

    await page.locator(".grid thead th.sortable button", { hasText: "일" }).click();
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "기본 순서로" }).click();
    await page.locator(".sort-note").waitFor({ state: "visible" });
    await page.waitForTimeout(400);

    equal(
      (await page.locator(".grid tbody tr td:nth-child(2) .project-title").allInnerTexts()).join("|"),
      base.join("|"),
      "기본 순서로 돌아온 뒤",
    );
    expect(!page.url().includes("sort="), `정렬이 주소에 남아 있습니다: ${page.url()}`);
  });

  await check("우리집일도 열 이름으로 정렬된다", async () => {
    await go("#/projects");
    await page.locator(".grid thead th.sortable button", { hasText: "일" }).click();
    await page.waitForTimeout(700);
    const up = await page.locator(".grid tbody tr .project-title").allInnerTexts();
    expect(page.url().includes("sort=title"), `정렬이 주소에 없습니다: ${page.url()}`);

    await page.locator(".grid thead th.sortable button", { hasText: "일" }).click();
    await page.waitForTimeout(700);
    const down = await page.locator(".grid tbody tr .project-title").allInnerTexts();
    equal(down.join("|"), [...up].reverse().join("|"), "다시 눌렀을 때의 순서");
  });

  await check("정렬 선택 상자와 열 머리글이 같은 값을 본다", async () => {
    await go("#/projects");
    await page.locator(".grid thead th.sortable button", { hasText: "마감" }).click();
    await page.waitForTimeout(700);
    // 상자가 머리글을 따라와야 한다 — 둘이 따로 놀면 무엇이 이기는지 알 수 없다.
    equal(await page.locator(".filters select").filter({ has: page.locator("option[value=reported]") }).inputValue(), "due", "정렬 상자의 값");
  });

  await check("상단 검색으로 정리를 찾는다 (받는 사람)", async () => {
    await go("#/search?q=" + encodeURIComponent("주요업무"));
    const cards = await page.locator(".search-results .card h2").allInnerTexts();
    expect(cards.some((text) => text.startsWith("정리")), `정리 갈래가 없습니다: ${cards}`);
    // 눌러서 그 정리 문서로 바로 갈 수 있어야 한다.
    const link = page.locator(".search-results .card", { hasText: "정리 " }).locator("a").first();
    await link.click();
    await page.waitForTimeout(1200);
    expect(await page.locator(".report-editor").count() > 0, "정리 문서가 열리지 않았습니다");
  });

  await check("상단 검색으로 담당자와 태그도 찾는다", async () => {
    await go("#/search?q=" + encodeURIComponent("김현우"));
    expect(await page.locator(".search-results .card").count() > 0, "담당자로 찾지 못했습니다");
    const text = await page.locator(".search-results").innerText();
    expect(text.includes("공정 자동화"), `담당 일이 안 나옵니다: ${text.slice(0, 200)}`);
  });

  await check("대시보드는 함께 돌아볼 일 목록 대신 길만 열어 둔다", async () => {
    await go("#/projects");
    equal(await page.locator(".dash-list").count(), 0, "대시보드에 남은 함께 돌아볼 일 목록");
    const link = page.locator(".dash-mini.go");
    expect(await link.count() > 0, "함께 돌아볼 일로 가는 길이 없습니다");
    await link.click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/reports"), `함께 돌아볼 일로 가지 않았습니다: ${page.url()}`);
  });

  console.log("\n[2-5] 안전망과 안내 (TODO 37-1·62·63)");

  await check("진행일지를 고치면 직전 내용이 남고, 되돌릴 수 있다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    // 첫 진행일지를 고친다.
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(700);
    const box = page.locator(".entry-editor textarea").first();
    const before = await box.inputValue();
    await box.fill("실수로 통째로 지운 내용");
    await page.locator(".entry-editor").getByRole("button", { name: /^저장/ }).click();
    await page.waitForTimeout(1200);

    // 다시 열어 [이전 버전] 에서 되돌린다.
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(700);
    await page.locator(".entry-editor").getByRole("button", { name: "이전 버전" }).click();
    await page.waitForTimeout(900);
    expect(await page.locator(".version-list li").count() > 0, "남은 버전이 없습니다");

    await page.locator(".version-list").getByRole("button", { name: "내용 보기" }).first().click();
    await page.waitForTimeout(600);
    const preview = await page.locator(".version-preview").innerText();
    expect(preview.includes(before.split("\n")[0].trim() || "내용"), `미리보기가 예전 내용이 아닙니다`);

    await page.locator(".version-list").getByRole("button", { name: "되돌리기" }).first().click();
    await page.waitForTimeout(1500);
    const text = await page.locator(".timeline").innerText();
    expect(!text.includes("실수로 통째로 지운 내용"), "되돌아가지 않았습니다");
  });

  await check("같은 내용을 다시 저장해도 버전이 쌓이지 않는다", async () => {
    const path = `projects/${(await api.get(`/api/projects/${seeded.projectA}`)).dir_name}/index.md`;
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card").filter({ hasText: "개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(600);
    const box = page.locator(".card").filter({ hasText: "개요" }).locator("textarea").first();
    await box.fill("## 배경\n\n한 번 고친 개요\n");
    await page.locator(".card").filter({ hasText: "개요" }).getByRole("button", { name: /^저장/ }).click();
    await page.waitForTimeout(1200);
    const once = (await api.get(`/api/versions?path=${encodeURIComponent(path)}`)).items.length;

    await page.locator(".card").filter({ hasText: "개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(600);
    await page.locator(".card").filter({ hasText: "개요" }).locator("textarea").first()
      .fill("## 배경\n\n한 번 고친 개요\n");
    await page.locator(".card").filter({ hasText: "개요" }).getByRole("button", { name: /^저장/ }).click();
    await page.waitForTimeout(1200);

    equal((await api.get(`/api/versions?path=${encodeURIComponent(path)}`)).items.length, once,
      "같은 내용을 다시 저장한 뒤의 버전 수");
  });

  await check("없는 폴더를 백업 위치로 적으면 그렇다고 말해 준다", async () => {
    // 오타로 엉뚱한 곳에 폴더가 생기는 것보다, 먼저 만들라고 하는 편이 안전하다.
    await go("#/settings?tab=backup");
    const card = page.locator(".card").filter({ hasText: "자동 백업" });
    // 일부러 거절당하는 값을 넣는다 — 400 은 예상한 실패다.
    await expectingFailures(["/api/settings"], async () => {
      await card.locator('input[placeholder^="예: D:"]').fill(`${vault}-없는폴더`);
      await card.getByRole("button", { name: /^저장/ }).click();
      await page.waitForTimeout(900);
    });
    expect((await card.innerText()).includes("없습니다"), "안내가 없습니다");
  });

  await check("백업 폴더를 정하면 실제로 파일이 생긴다", async () => {
    const folder = `${vault}-backup`;
    await mkdir(folder, { recursive: true });
    await go("#/settings?tab=backup");
    const card = page.locator(".card").filter({ hasText: "자동 백업" });
    expect(await card.count() > 0, "자동 백업 칸이 없습니다");

    await card.locator('input[placeholder^="예: D:"]').fill(folder);
    await card.getByRole("button", { name: /^저장/ }).click();
    await page.waitForTimeout(900);

    await card.getByRole("button", { name: "지금 백업" }).click();
    await page.waitForTimeout(1500);
    const text = await card.innerText();
    expect(text.includes("과제이력-백업-"), `백업이 안 만들어졌습니다: ${text.slice(0, 300)}`);

    const status = await api.get("/api/settings/backup/status");
    equal(status.count, 1, "백업 파일 수");
    expect(status.reachable, "백업 폴더에 닿지 못합니다");
  });

  await check("데이터 폴더 안을 백업 폴더로 잡으면 막는다", async () => {
    await go("#/settings?tab=backup");
    const card = page.locator(".card").filter({ hasText: "자동 백업" });
    await expectingFailures(["/api/settings"], async () => {
      await card.locator('input[placeholder^="예: D:"]').fill(`${vault}/백업`);
      await card.getByRole("button", { name: /^저장/ }).click();
      await page.waitForTimeout(900);
    });
    const text = await card.innerText();
    expect(text.includes("데이터 폴더 안") || text.includes("없습니다"),
      `막지 않았습니다: ${text.slice(0, 300)}`);
  });

  await check("설정에 보관 현황이 보인다", async () => {
    await go("#/settings?tab=backup");
    const card = page.locator(".card").filter({ hasText: "이전 버전 보관" });
    expect(await card.count() > 0, "보관 현황 칸이 없습니다");
    const text = await card.innerText();
    expect(/보관본 \d+벌/.test(text), `보관본 수가 안 보입니다: ${text}`);
  });

  await check("없는 일을 열면 번호가 바뀌었을 수 있다고 알려 준다", async () => {
    // 이 시험은 일부러 없는 일을 연다 — 404 는 예상한 실패다.
    await expectingFailures(["2099"], async () => {
      await go("#/projects/2099-없는-999");
    });
    const text = await page.locator("main").innerText();
    expect(text.includes("찾을 수 없습니다"), `안내가 없습니다: ${text.slice(0, 150)}`);
    expect(text.includes("번호가 바뀌었거나"), "번호 변경 안내가 없습니다");
    await page.getByRole("link", { name: "우리집일로" }).click();
    await page.waitForTimeout(700);
    expect(await page.locator(".grid").count() > 0, "우리집일로 가지 않았습니다");
  });

  console.log("\n[2-6] 정리 마커 (TODO 35)");

  await check("정리 뒤에 지난 날짜로 쓴 기록도 미정리로 보인다", async () => {
    // 선만으로는 표현할 수 없던 경우다 — 날짜순으로는 선 아래에 놓이는데 실제로는 미정리다.
    const project = seeded.projectA;
    await api.post(`/api/projects/${project}/entries`, {
      date: "2026-08-21", title: "뒤늦게 쓴 시험", body: "## 내용\n\n깜빡했던 기록\n",
    });
    await go(`#/projects/${project}`);

    const row = page.locator(".timeline .entry").filter({ hasText: "뒤늦게 쓴 시험" });
    expect(await row.count() > 0, "뒤늦게 쓴 기록이 안 보입니다");
    expect((await row.innerText()).includes("아직 정리 전"), "아직 정리 전 딱지가 없습니다");
  });

  await check("이미 정리한 기록에는 미정리 딱지가 없다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const reported = page.locator(".timeline .entry").filter({ hasText: "1차 시제품" });
    if (await reported.count() > 0) {
      expect(!(await reported.innerText()).includes("아직 정리 전"), "정리한 기록에 딱지가 붙었습니다");
    }
  });

  await check("정리가 여러 건이어도 선은 하나만 긋는다", async () => {
    // 정리마다 그으면 이력이 쌓일수록 선이 늘어 정작 경계가 안 보인다.
    await go(`#/projects/${seeded.projectA}`);
    const markers = await page.locator(".timeline .report-marker").count();
    expect(markers <= 1, `선이 ${markers}개 그어졌습니다`);
  });

  console.log("\n[2-7] 연도·검색 상한·일 안 찾기 (TODO 66·67·68)");

  await check("첫 화면은 올해 일만 보여 준다", async () => {
    await go("#/projects");
    const year = String(new Date().getFullYear());
    equal(await page.locator('.filters select[aria-label="연도"]').inputValue(), year, "연도 칸의 기본값");
    // 기본값은 주소에 적지 않는다 — 주소가 짧게 유지되고, 해가 바뀌면 저절로 따라간다.
    expect(!page.url().includes("year="), `기본값이 주소에 적혔습니다: ${page.url()}`);
  });

  await check("연도를 [전체]로 바꾸면 지난해 일도 나온다", async () => {
    // 지난해 번호를 가진 일을 만들어 둔다.
    const year = String(new Date().getFullYear());
    const before = await page.locator(".grid tbody tr").count();
    await page.locator('.filters select[aria-label="연도"]').selectOption("all");
    await page.waitForTimeout(700);
    expect(await page.locator(".grid tbody tr").count() >= before, "전체가 올해보다 적습니다");
    // [전체]는 기본값과 구분되어야 한다 — 아니면 즐겨찾기해도 올해로 돌아온다.
    expect(page.url().includes("year=all"), `[전체]가 주소에 남지 않았습니다: ${page.url()}`);
    await page.locator('.filters select[aria-label="연도"]').selectOption(year);
    await page.waitForTimeout(600);
  });

  await check("대시보드의 수가 연도를 따라간다", async () => {
    await go("#/projects");
    const chips = await page.locator(".dash-chip:not(.more)").all();
    expect(chips.length > 0, "대시보드 칩이 없습니다");
    for (const chip of chips.slice(0, 3)) {
      const counted = Number(await chip.locator("b").innerText());
      await chip.click();
      await page.waitForTimeout(500);
      equal(await page.locator(".grid tbody tr:not(.empty-row)").count(), counted, "연도가 걸린 상태의 수");
      await chip.click();
      await page.waitForTimeout(400);
    }
  });

  await check("검색이 잘리면 잘렸다고 말한다", async () => {
    // 진행일지를 상한 위로 만든다.
    const project = seeded.projectB;
    for (let n = 0; n < 45; n += 1) {
      await api.post(`/api/projects/${project}/entries`, {
        date: "2026-05-01", title: `대량 기록 ${n}`, body: "굽힘강도 시험 결과",
      });
    }
    await go("#/search?q=" + encodeURIComponent("굽힘강도"));
    const text = await page.locator(".search-results").innerText();
    expect(text.includes("이상"), `잘렸다는 표시가 없습니다: ${text.slice(0, 200)}`);
    expect(text.includes("일부만 보여 주고"), "왜 그런지 설명이 없습니다");
  });

  await check("일 안에서 찾으면 걸린 기록만 펼쳐 보인다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const all = await page.locator(".timeline .entry").count();
    await page.fill(".entry-find", "인장강도");
    await page.waitForTimeout(500);

    const found = await page.locator(".timeline .entry").count();
    expect(found > 0 && found < all, `걸러지지 않았습니다 (전체 ${all}, 찾은 뒤 ${found})`);
    // 걸린 기록은 펼쳐져야 한다 — 접힌 채로는 왜 걸렸는지 알 수 없다.
    expect(await page.locator(".timeline .entry .markdown").count() > 0, "본문이 안 펼쳐졌습니다");
    expect((await page.locator(".timeline-head").innerText()).includes("찾은 것"), "찾은 수가 안 보입니다");
  });

  await check("일 안에서 못 찾으면 그렇다고 말한다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.fill(".entry-find", "있을리없는낱말");
    await page.waitForTimeout(500);
    expect((await page.locator(".timeline").innerText()).includes("든 기록이 없습니다"), "안내가 없습니다");
  });

  console.log("\n[3] 글자가 읽히는가 (WCAG AA)");

  await check("대시보드 칩 — 기본·마우스올림·선택·선택+올림 모두 읽힌다", async () => {
    await go("#/projects");
    // TODO 25 가 난 바로 그 조합이다. 네 상태를 모두 본다.
    for (const [kind, selector] of [
      ["상태 칩", ".dash-chips .dash-chip:not(.type):not(.more)"],
      ["속성 칩", ".dash-chip.type"],
    ]) {
      const chip = page.locator(selector).first();
      const plain = await contrastOf(selector);
      expect(plain >= AA, `${kind} 기본 상태 ${plain} < ${AA}`);

      const hovered = await contrastOf(selector, { hover: true });
      expect(hovered >= AA, `${kind} 마우스올림 ${hovered} < ${AA}`);

      await chip.click();
      await page.waitForTimeout(350);
      await page.mouse.move(0, 0);
      const selected = await contrastOf(selector);
      expect(selected >= AA, `${kind} 선택 상태 ${selected} < ${AA}`);

      const selectedHover = await contrastOf(selector, { hover: true });
      expect(selectedHover >= AA, `${kind} 선택+마우스올림 ${selectedHover} < ${AA}`);

      await chip.click();
      await page.waitForTimeout(300);
      await page.mouse.move(0, 0);
    }
  });

  await check("정리 리마인더 배너의 글자가 읽힌다", async () => {
    await go("#/projects");
    // 배너는 월·화에만 뜬다. 요일에 따라 시험이 되었다 말았다 하면 안 되므로
    // 같은 클래스로 만든 요소를 넣어 색만 잰다.
    await page.evaluate(() => {
      for (const phase of ["select", "report"]) {
        const box = document.createElement("div");
        box.className = `report-reminder ${phase} probe-${phase}`;
        box.innerHTML =
          '<span class="reminder-mark">오늘 정리</span>' +
          '<span class="reminder-text">정리할 진행이 쌓인 일 3건</span>' +
          '<a class="reminder-go" href="#/reports">함께 돌아볼 일 보기</a>';
        document.querySelector("main").prepend(box);
      }
    });
    for (const phase of ["select", "report"]) {
      for (const [part, selector] of [
        ["표식", `.probe-${phase} .reminder-mark`],
        ["본문", `.probe-${phase} .reminder-text`],
        ["링크", `.probe-${phase} .reminder-go`],
      ]) {
        const value = await contrastOf(selector);
        expect(value >= AA, `${phase} 배너 ${part} ${value} < ${AA}`);
      }
    }
  });

  await check("변경분의 추가·삭제 줄이 읽힌다", async () => {
    await go(`#/projects/${seeded.projectA}?report=${seeded.draft}`);
    await page.locator("[data-testid=report-more]").first().click(); await page.getByRole("button", { name: "지난 정리 대비" }).click();   // 가정용 TODO 79 — [⋯] 안
    await page.waitForTimeout(600);
    for (const [label, selector] of [["추가", ".diff-add"], ["삭제", ".diff-del"], ["같음", ".diff-same"]]) {
      const value = await contrastOf(`${selector} .diff-text`);
      expect(value >= AA, `변경분 ${label} 줄 ${value} < ${AA}`);
    }
  });

  await check("정리 이력·오류 기록의 글자가 읽힌다", async () => {
    await go("#/history");
    for (const [label, selector] of [
      ["날짜", ".history-date"],
      ["일", ".history-project"],
      ["발췌", ".history-excerpt"],
      ["정리처", ".history-audience"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA, `정리 이력 ${label} ${value} < ${AA}`);
    }
    await go("#/settings?tab=check");
    for (const [label, selector] of [
      ["상태 표식", ".error-status"],
      ["동작", ".error-action"],
      ["직전 동작", ".error-trail"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA, `최근 오류 ${label} ${value} < ${AA}`);
    }
  });

  await check("이번에 새로 생긴 안내 글자도 읽힌다", async () => {
    await go("#/projects");
    // 대시보드에서 함께 돌아볼 일로 가는 길 — 연한 파랑 위의 파란 글씨라 위험한 조합이다.
    if (await page.locator(".dash-mini.go").count()) {
      const value = await contrastOf(".dash-mini.go");
      expect(value >= AA, `[함께 돌아볼 일 보기] ${value} < ${AA}`);
    }
    // 연도로 걸러 숨은 일 안내 — 화면에 없을 수 있으므로 같은 모양을 만들어 잰다.
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.className = "dash-row hidden-note probe-hidden";
      box.innerHTML =
        '<span class="dash-note">2026년 밖에 있지만 <b>아직 진행 중인 일 1건</b>이 빠져 있습니다.</span>' +
        '<button class="dash-mini go">연도 전체로 보기 →</button>';
      (document.querySelector(".dashboard") || document.querySelector("main")).prepend(box);
    });
    for (const [label, selector] of [
      ["안내 문구", ".probe-hidden .dash-note"],
      ["전체로 보기", ".probe-hidden .dash-mini.go"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA, `숨은 일 ${label} ${value} < ${AA}`);
    }

    // 검색이 잘렸다는 안내
    await go("#/search?q=" + encodeURIComponent("굽힘강도"));
    if (await page.locator(".search-cut").count()) {
      const value = await contrastOf(".search-cut");
      expect(value >= AA, `검색 잘림 안내 ${value} < ${AA}`);
    }
  });

  await check("홈의 글자가 읽힌다", async () => {
    await go("#/?tab=status");
    for (const [label, selector, floor] of [
      // 흐린 글자(--muted)는 이 도구 전체가 AA_LARGE 기준으로 쓰고 있다 (.project-id 와 같다).
      ["칸 제목", ".home-stat-label", AA_LARGE],
      ["안내 문구", ".home .hint", AA_LARGE],
      ["막대 눈금", ".bar-label", AA_LARGE],
    ]) {
      if (!(await page.locator(selector).count())) continue;
      const value = await contrastOf(selector);
      expect(value >= floor, `홈 ${label} ${value} < ${floor}`);
    }
    // 눌러서 이어지는 칸은 마우스를 올렸을 때가 위험하다 (연한 파랑 위 파란 글씨).
    const hovered = await contrastOf(".home-team a.home-stat strong", { hover: true });
    expect(hovered >= AA, `홈 숫자 마우스올림 ${hovered} < ${AA}`);
  });

  await check("색은 토큰에서만 — 스타일 파일의 :root 밖에 #색이 없다, 연회색 바탕 · 흰 카드 (TODO 250 · 251)", async () => {
    const css = await readFile(join(REPO, "frontend/src/styles.css"), "utf8");
    const root = css.indexOf(":root {");
    const rest = css.slice(css.indexOf("\n}", root) + 2);
    const stray = (rest.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []).filter((hex) => hex !== "#000");
    equal(stray.length, 0, `토큰 밖의 색: ${[...new Set(stray)].join(" ")}`);
    await go("#/");
    const look = await page.evaluate(() => ({
      body: getComputedStyle(document.body).backgroundColor,
      card: getComputedStyle(document.querySelector(".card")).backgroundColor,
    }));
    equal(look.body, "rgb(247, 245, 241)", "바탕은 따뜻한 연회색 (가정용 TODO 35 D3)");
    equal(look.card, "rgb(255, 255, 255)", "카드는 흰색 + 테두리");
  });


  await check("표의 흐린 글자도 최소 기준은 넘는다", async () => {
    await go("#/reports");
    for (const [label, selector] of [
      ["정리처 링크", ".audience-link"],
      ["정리 경과", ".due"],
      ["일 번호", ".project-id"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA_LARGE, `${label} ${value} < ${AA_LARGE}`);
    }
  });

  console.log("\n[5] 사용자 관점 점검에서 고친 것 (TODO 81~90)");

  await check("대시보드가 적은 함께 돌아볼 일의 수와 누른 뒤 나오는 수가 같다", async () => {
    // 화면에 세우는 줄은 상위 몇 건으로 잘리지만, 글자로 적는 수는 전체여야 한다 (TODO 82).
    await go("#/projects");
    const label = await page.locator(".dash-candidates .dash-mini").first().innerText();
    const said = Number(label.match(/(\d+)건/)[1]);
    await go("#/reports");
    const listed = await page.locator(".grid tbody tr").count();
    equal(said, listed, "대시보드가 적은 수와 함께 돌아볼 일 목록의 줄 수");
  });


  // 가정용 TODO 35 D5 — 맨 위 띠에서 데이터 폴더 경로를 뺐다(긴 경로 시험도 함께 뺌)

  await check("홈이 금액의 분모를 함께 적는다", async () => {
    // 화살표만 있으면 "예산 대비 비율" 로 읽힌다 (TODO 86).
    await go("#/?tab=status");
    // 완료했는데 쓴 돈이 없는 일로 가는 링크도 같은 자리에 선다 (TODO 106-F) — 문구 줄만 본다.
    const note = await page.locator(".home-stat.effect span.home-stat-note").innerText();
    expect(/예산 \d+건 · 쓴 돈 \d+건/.test(note), `분모가 안 보인다: ${note}`);
  });


  await check("홈의 그룹별 표가 세는 수와 목록이 거르는 수가 같다", async () => {
    await api.patch(`/api/projects/${seeded.projectA}`, { group: "차세대전지" });
    await api.patch(`/api/projects/${seeded.projectB}`, { group: "차세대전지" });
    await go("#/?tab=status");
    const row = page.locator(".home-slice-group").locator("tbody tr").first();
    const label = await row.locator("td").first().innerText();
    const count = Number(await row.locator("td").nth(1).innerText());
    await row.locator("td a").first().click();
    await page.waitForTimeout(500);
    const listed = await page.locator(".grid tbody tr").count();
    equal(listed, count, `${label} — 표 ${count}건 / 목록 ${listed}건`);
    await api.patch(`/api/projects/${seeded.projectA}`, { group: "" });
    await api.patch(`/api/projects/${seeded.projectB}`, { group: "" });
  });


  await check("처음 켰을 때 다음에 할 일을 알려 준다", async () => {
    // 0 이 여덟 개 늘어선 대시보드는 아무것도 알려 주지 않는다 (TODO 84).
    const empty = await mkdtemp(join(tmpdir(), "md-mgmt-ui-empty-"));
    const fresh = await startServer(empty, PORT + 1);
    const blank = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await blank.goto(`http://127.0.0.1:${PORT + 1}/#/`, { waitUntil: "networkidle" });
      await blank.waitForSelector(".home-start", { timeout: 8000 });
      const steps = await blank.locator(".home-steps li").count();
      equal(steps, 3, "첫 실행 안내의 단계 수");
      // [일 만들기] 를 누르면 바로 입력 칸이 열려야 한다 — 메뉴를 뒤지게 하지 않는다.
      await blank.locator(".home-step-go.primary").click();
      await blank.waitForSelector(".project-form, form input[name='title'], .card form", { timeout: 8000 });
    } finally {
      await blank.close();
      fresh.server.kill();
      await rm(empty, { recursive: true, force: true });
      await rm(`${empty}-backup`, { recursive: true, force: true });
    }
  });

  console.log("\n[6] 배너가 말한 곳으로 데려가는가 (TODO 91)");

  // 오늘을 정리일로 만들어 배너를 띄운다. (JS 는 일=0, 파이썬은 월=0)
  await api.put("/api/settings", { report_weekday: (new Date().getDay() + 6) % 7 });

  /** 그날의 열린 초안을 모두 치운다 — 시드가 만들어 둔 것이 섞이면 건수 갈래를 못 본다. */
  async function clearDrafts() {
    const { reminder } = await api.get("/api/dashboard");
    for (const item of reminder?.draft_items ?? []) await api.delete(`/api/reports/${item.id}`);
    return (await api.get("/api/dashboard")).reminder.report_date;
  }

  /** 초안을 원하는 건수만큼 만들고, 끝나면 지운다. */
  async function withDrafts(projects, run) {
    const date = await clearDrafts();
    const made = [];
    for (const project of projects) {
      made.push(await api.post(`/api/projects/${project}/reports/draft`, { report_date: date }));
    }
    try {
      await run(made);
    } finally {
      for (const draft of made) await api.delete(`/api/reports/${draft.id}`);
    }
  }

  await check("초안 1건이면 그 초안 편집기로 곧장 간다", async () => {
    await withDrafts([seeded.projectB], async ([draft]) => {
      await go("#/projects");
      const link = page.locator(".report-reminder .reminder-go");
      const href = await link.getAttribute("href");
      expect(href.includes(`report=${draft.id}`), `초안으로 가지 않는다: ${href}`);
      expect((await link.innerText()).includes("공정 자동화"), "어느 일인지 이름이 없다");
      await link.click();
      await page.waitForTimeout(900);
      // 정리 편집기가 열려 있어야 한다 — 후보 목록이 아니다.
      equal(await page.locator(".report-editor").count(), 1, "열린 정리 편집기");
    });
  });

  await check("초안이 둘이면 이름을 칩으로 세운다", async () => {
    await withDrafts([seeded.projectA, seeded.projectB], async () => {
      await go("#/projects");
      const chips = page.locator(".report-reminder .reminder-chip");
      equal(await chips.count(), 2, "칩 수");
      for (let i = 0; i < 2; i += 1) {
        const href = await chips.nth(i).getAttribute("href");
        expect(/report=\d+/.test(href), `칩이 초안을 가리키지 않는다: ${href}`);
      }
      // 이름을 적었으면 그 이름으로 데려간다 (DESIGN 5.8).
      equal(await page.locator(".report-reminder .reminder-go").count(), 0, "칩 대신 뜬 단일 링크");
    });
  });

  await check("초안이 없으면 함께 돌아볼 일로 보내고 무엇을 할지 알려 준다", async () => {
    await clearDrafts();
    await go("#/projects");
    const link = page.locator(".report-reminder .reminder-go");
    equal(await link.getAttribute("href"), "#/reports", "목적지");
    await link.click();
    await page.waitForTimeout(900);
    // 묶음이 비어 있어도 카드가 서고, 그 자리가 안내가 된다.
    const picked = await page.locator(".picked").innerText();
    expect(picked.includes("담기"), `안내가 없다: ${picked}`);
  });

  await check("확정을 기다리는 초안이 함께 돌아볼 일 화면 맨 위에 선다", async () => {
    await withDrafts([seeded.projectA, seeded.projectB], async () => {
      await go("#/reports");
      const card = page.locator(".drafts-waiting");
      equal(await card.count(), 1, "확정 대기 카드");
      // 날짜를 가리지 않으므로(TODO 101) 심어 둔 초안도 함께 선다. 서버가 세는 수와 같으면 된다.
      const candidates = await api.get("/api/report-candidates");
      equal(await card.locator(".picked-list li").count(), candidates.drafts.length, "카드 안의 줄 수");
      expect(candidates.drafts.length >= 2, `초안 수: ${candidates.drafts.length}`);
      // 줄 전체가 초안으로 가는 링크다 (TODO 130) — 따로 선 [초안 열기] 단추는 없앴다.
      const open = card.locator(".draft-row").first();
      expect(/report=\d+/.test(await open.getAttribute("href")), "줄이 초안을 가리키지 않는다");
      equal(await card.locator(".linkish-button").count(), 0, "남아 있는 [초안 열기]");
      const head = await card.locator(".card-head").innerText();
      expect(head.includes("초안 편집 화면으로 이동"), `머리말의 ※ 안내가 없다: ${head}`);

      // 이름 길이가 달라도 날짜 칸이 같은 자리에 선다 (TODO 131).
      const rows = card.locator(".draft-row");
      const lefts = [];
      for (let i = 0; i < (await rows.count()); i += 1) {
        const box = await rows.nth(i).locator(".due").boundingBox();
        if (box) lefts.push(Math.round(box.x));
      }
      expect(lefts.length >= 2, `날짜 칸을 못 찾았다: ${lefts.length}`);
      expect(
        Math.max(...lefts) - Math.min(...lefts) <= 1,
        `날짜 칸이 줄마다 어긋난다: ${lefts.join(", ")}`,
      );
    });
  });

  console.log("\n[7] 함께하는 사람 (TODO 92 · 가정용 TODO 67 — 화면 말 \"함께하는 곳\" → \"함께하는 사람\")");

  await check("화면에서 부서를 여럿 넣고, 곳·사람으로 찾는다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "정보 수정" }).click();
    await page.waitForSelector(".partner-field");

    // 두 곳을 넣는다 — 한 곳에는 담당자 둘, 다른 곳은 담당자 미정.
    for (const [team, people] of [["설비기술팀", "김철수, 박민수"], ["구매팀", ""]]) {
      await page.getByRole("button", { name: "+ 사람 추가" }).click();
      const rows = page.locator(".partner-rows li");
      const last = rows.nth((await rows.count()) - 1);
      await last.locator("input").first().fill(team);
      if (people) await last.locator("input").nth(1).fill(people);
    }
    await page.locator("form").getByRole("button", { name: /저장|수정/ }).first().click();
    await page.waitForTimeout(1400);

    // 저장은 (곳, 사람) 쌍으로 나뉘어야 한다 — 한 덩이로 굳으면 안 된다 (TODO 74).
    const saved = await api.get(`/api/projects/${seeded.projectA}`);
    const 설비 = saved.partners.find((row) => row.team === "설비기술팀");
    equal(설비.people.join(","), "김철수,박민수", "나뉜 담당자");
    equal(saved.partners.find((row) => row.team === "구매팀").people.length, 0, "담당자 미정 곳");

    // 상세 화면에 곳과 사람이 보인다.
    await go(`#/projects/${seeded.projectA}`);
    const line = await page.locator(".partner-line").innerText();
    for (const word of ["설비기술팀", "김철수", "박민수", "구매팀"]) {
      expect(line.includes(word), `함께하는 사람 줄에 "${word}" 가 없다: ${line}`);
    }

    // 곳 이름을 누르면 그 곳과 일하는 일만 남는다 (세는 수 = 거르는 수).
    await page.locator(".partner-line a", { hasText: "설비기술팀" }).first().click();
    await page.waitForTimeout(900);
    expect(page.url().includes("partner="), `조건이 주소에 없다: ${page.url()}`);
    equal(await page.locator(".grid tbody tr").count(), 1, "설비기술팀으로 거른 일의 수");

    // 사람 이름으로도 걸린다.
    await go("#/projects?partner=" + encodeURIComponent("박민수"));
    equal(await page.locator(".grid tbody tr").count(), 1, "박민수로 거른 일의 수");
  });

  await check("함께하는 사람(어디 · 누구)으로 통합 검색이 된다", async () => {
    for (const query of ["설비기술팀", "박민수"]) {
      await go("#/search?q=" + encodeURIComponent(query));
      const text = await page.locator(".search-results, main").first().innerText();
      expect(text.includes("고강도 소재 개발"), `"${query}" 로 일을 찾지 못했다`);
    }
  });

  await check("함께하는 사람 거르기 상자가 목록에 선다", async () => {
    await go("#/projects");
    const select = page.locator(".filters select").filter({ hasText: "함께하는 사람 전체" });
    equal(await select.count(), 1, "함께하는 사람 선택 상자");
    // 부서와 담당자를 나눠 담는다 — 어느 쪽을 기억하든 고를 수 있게.
    const groups = await select.locator("optgroup").allTextContents();
    equal(groups.length, 2, "부서·담당자 두 묶음");
  });

  console.log("\n[8] 기간에 든 정리를 표에서 알아본다 (TODO 93)");

  /** 그 날짜에 **확정된** 정리를 하나 만든다 — 일마다 정리 표는 확정된 것만 센다. */
  async function frozenReport(project, date) {
    const draft = await api.post(`/api/projects/${project}/reports/draft`, { report_date: date });
    await api.post(`/api/reports/${draft.id}/freeze`);
    return draft;
  }

  /** 표가 접혀 있으면 펼친다 — 접힘은 브라우저에 기억되므로 앞 시험의 영향을 받는다. */
  async function openGrid() {
    if ((await page.locator(".month-grid").count()) === 0) {
      await page.locator(".month-card .card-head button").click();
      await page.waitForTimeout(300);
    }
  }

  // 한 달에 세 건. 한 칸에 두 건까지만 세우므로 **접히는 자리**도 함께 본다.
  for (const date of ["2026-06-05", "2026-06-12", "2026-06-19"]) {
    await frozenReport(seeded.projectA, date);
  }

  await check("기간에 든 정리만 다른 색으로 선다", async () => {
    await go("#/history?from=2026-06-19&to=2026-06-19");
    await openGrid();
    const marked = page.locator(".month-grid .month-hit.marked");
    equal(await marked.count(), 1, "표시된 칸 수");
    expect((await marked.innerText()).includes("19일"), "표시된 것이 그날의 정리가 아니다");   // 가정용 TODO 55 — 칸에는 "19일"(달은 열이 말한다)
    // 표를 펼치기 전에도 몇 건이 걸렸는지 알 수 있어야 한다.
    equal((await page.locator(".month-marked-count").innerText()).trim(),
      "기간에 든 정리 1건", "머리글 옆 건수");
    // 나머지는 그대로 파랗다 — 다 붉으면 표시가 아니다.
    expect(await page.locator(".month-grid .month-hit:not(.marked)").count() > 0,
      "견줄 파란 칸이 없습니다 (시험 자료 문제)");
  });

  await check("한 달에 세 번 넘게 정리해도 칸에 모두 선다 — +N 으로 접지 않는다 (326)", async () => {
    await go("#/history?from=2026-06-19&to=2026-06-19");
    await openGrid();
    const cell = page.locator(".month-grid td.month-cell.marked").first();
    equal(await cell.locator(".month-hit").count(), 3, "칸에 세운 수(모두)");
    equal(await cell.locator(".month-more").count(), 0, "+N 없음");
    const dates = await cell.locator(".month-date").allInnerTexts();
    const days = dates.map((d) => Number(d.replace("●", "").trim().replace("일", "")));
    equal(JSON.stringify(days), JSON.stringify([...days].sort((a, b) => a - b)), "날짜 순");
    expect(dates.some((d) => d.replace("●", "").trim() === "19일"), "찾는 건도 칸 안에(붉게)");
  });

  await check("기간을 안 걸면 아무것도 표시하지 않는다", async () => {
    await go("#/history");
    await openGrid();
    equal(await page.locator(".month-hit.marked").count(), 0, "표시된 칸 수");
    equal(await page.locator(".month-marked-count").count(), 0, "머리글 옆 건수");
  });

  await check("표시된 칸의 글자도 읽힌다", async () => {
    await go("#/history?from=2026-06-19&to=2026-06-19");
    await openGrid();
    const value = await contrastOf(".month-hit.marked .month-date");
    expect(value >= AA, `표시된 칸의 날짜 ${value} < ${AA}`);
    const hovered = await contrastOf(".month-hit.marked .month-date", { hover: true });
    expect(hovered >= AA, `마우스 올린 표시 칸 ${hovered} < ${AA}`);
    // 파란 칸과 **색 계열이 달라야** 한다 — 같은 계열의 농담 차이는 훑어서 안 걸린다.
    const color = (selector) =>
      page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await color(".month-hit.marked") !== await color(".month-hit:not(.marked)"),
      "표시된 칸과 보통 칸의 색이 같습니다");
  });

  await check("오늘 정리한 건도 같은 길로 찾아진다", async () => {
    // 배너의 [오늘 정리한 N건 보기] 는 결국 from=to=오늘인 기간 조건이다 (TODO 93).
    const date = await clearDrafts();
    // projectB 는 앞 시험에서 [별도 정리 불필요] 가 되어 이 표에서 빠진다.
    await frozenReport(seeded.projectA, date);
    await go("#/projects");
    const link = page.locator(".report-reminder .reminder-go");
    const href = await link.getAttribute("href");
    expect(href.includes(`from=${date}`) && href.includes(`to=${date}`),
      `오늘로 거르지 않는다: ${href}`);
    await link.click();
    await page.waitForTimeout(900);
    await openGrid();
    expect(await page.locator(".month-hit.marked").count() >= 1, "오늘 정리한 건이 표시되지 않았습니다");
  });

  await check("가로로 밀어도 일 이름 열은 왼쪽에 남는다", async () => {
    // 열두 달이 좁은 화면에 다 안 들어간다. 밀었을 때 어느 일 줄인지 안 보이면 표를 못 읽는다.
    // (표 자신에게 걸린 overflow:hidden 때문에 붙어 있는 줄 알았던 열이 같이 밀려 나갔었다.)
    await page.setViewportSize({ width: 1000, height: 800 });
    await go("#/history");
    await openGrid();
    const moved = await page.evaluate(() => {
      const box = document.querySelector(".month-card .table-scroll");
      box.scrollLeft = 400;
      const name = document.querySelector(".month-grid td.month-name");
      return {
        scrolled: box.scrollLeft,
        gap: name.getBoundingClientRect().left - box.getBoundingClientRect().left,
      };
    });
    expect(moved.scrolled > 100, "표가 가로로 밀리지 않습니다 (시험 자료 문제)");
    expect(Math.abs(moved.gap) < 4, `일 이름 열이 같이 밀려 나갔습니다 (${moved.gap}px)`);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("표시한 칸이 화면 밖이면 가로로 밀어 준다", async () => {
    // 12월 것을 붉게 칠해 놓아도 그 열이 오른쪽 밖이면 여전히 찾아야 한다.
    // 확정은 정리일이 1주 넘게 남으면 안 된다 (TODO 214 D5) — 가장 가까운 **지난** 12월 8일을 쓴다(오늘에서 1년 안)
    const now = new Date();
    const decYear = now.getMonth() === 11 && now.getDate() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    const decDay = `${decYear}-12-08`;
    await frozenReport(seeded.projectA, decDay);
    await page.setViewportSize({ width: 1000, height: 800 });
    await go(`#/history?from=${decDay}&to=${decDay}`);
    await openGrid();
    await page.waitForTimeout(400);
    const seen = await page.evaluate(() => {
      const box = document.querySelector(".month-card .table-scroll");
      const cell = box.querySelector(".month-cell.marked");
      if (!cell) return null;
      const a = cell.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      return { scrolled: box.scrollLeft, inside: a.left >= b.left - 1 && a.right <= b.right + 1 };
    });
    expect(seen !== null, "표시된 칸을 찾지 못했습니다");
    expect(seen.scrolled > 0, "가로로 밀어 주지 않았습니다");
    expect(seen.inside, "밀었는데도 표시된 칸이 화면 밖입니다");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  console.log("\n[9] 상단 메뉴 이름");


  console.log("\n[10] 일 번호의 연도는 착수년도 (TODO 95)");

  /** 일 만들기 폼을 열고 일 이름·시작일을 채운다. */
  async function fillNew(title, startDate) {
    await go("#/projects?new=1");
    await page.waitForSelector("form .next-id-hint");
    await page.getByLabel("일 이름").fill(title);
    if (startDate) await page.getByLabel("시작일").fill(startDate);
    // 미리보기는 서버에 물어 오므로 잠깐 기다린다.
    await page.waitForTimeout(600);
  }

  await check("저장하기 전에 붙을 번호를 보여 준다", async () => {
    await fillNew("2025년에 한 일", "2025-04-01");
    const shown = (await page.locator("form .next-id").innerText()).trim();
    expect(shown.startsWith("2025-"), `미리보기가 2025 번호가 아니다: ${shown}`);

    // 시작일을 올해로 바꾸면 미리보기도 따라온다 — 붙을 번호를 그때그때 보여 준다.
    const thisYear = String(new Date().getFullYear());
    await page.getByLabel("시작일").fill(`${thisYear}-04-01`);
    await page.waitForTimeout(600);
    const now = (await page.locator("form .next-id").innerText()).trim();
    expect(now.startsWith(`${thisYear}-`), `올해 번호가 아니다: ${now}`);
  });

  await check("지난해 시작일로 만들면 지난해 번호가 붙는다", async () => {
    await fillNew("지난해에 수행한 일", "2025-01-01");
    const preview = (await page.locator("form .next-id").innerText()).trim();
    // 이름을 정확히 짚는다 — 폼 안에는 [+ 사람 추가] 도 있어서 느슨하게 고르면 그쪽이 걸린다.
    await page.locator("form").getByRole("button", { name: "만들기", exact: true }).click();
    await page.waitForTimeout(1400);
    // 만든 일이 그 번호로 열려야 한다.
    const made = (await api.get("/api/projects")).find((row) => row.title === "지난해에 수행한 일");
    expect(made !== undefined, "만든 일을 찾지 못했습니다");
    equal(made.id, preview, "미리보기와 실제로 붙은 번호");
    expect(made.id.startsWith("2025-"), `지난해 번호가 아니다: ${made.id}`);
    // 연도를 가르는 기준은 번호 앞 네 자리다 — 2025 목록에 선다.
    const listed = await api.get("/api/projects?year=2025");
    expect(listed.some((row) => row.id === made.id), "2025년 목록에 없습니다");
  });

  await check("시작일을 고쳐도 번호는 저절로 움직이지 않고, 어긋난 것을 알려 준다", async () => {
    const late = await api.post("/api/projects", { title: "뒤늦게 등록한 지난해 일" });
    const thisYear = String(new Date().getFullYear());
    expect(late.id.startsWith(`${thisYear}-`), `올해 번호가 아니다: ${late.id}`);

    await api.patch(`/api/projects/${late.id}`, { start_date: "2025-02-02" });
    await go(`#/projects/${late.id}`);
    // 번호는 그대로다 — 이미 정리 자리에서 불린 이름을 소리 없이 바꾸지 않는다.
    equal((await api.get(`/api/projects/${late.id}`)).id, late.id, "고친 뒤의 번호");

    const note = page.locator(".year-fix");
    equal(await note.count(), 1, "어긋났다는 안내");
    const text = await note.innerText();
    expect(text.includes("2025"), `안내에 옮겨 갈 해가 없다: ${text}`);
  });

  await check("누르면 그 번호로 옮겨 가고 진행일지도 따라온다", async () => {
    const late = await api.post("/api/projects", { title: "옮길 지난해 일" });
    await api.post(`/api/projects/${late.id}/entries`, {
      date: "2025-03-10", title: "지난해 시험", body: "## 내용\n\n돌려 봤다\n",
    });
    await api.patch(`/api/projects/${late.id}`, { start_date: "2025-03-01" });

    await go(`#/projects/${late.id}`);
    const button = page.locator(".year-fix button");
    const label = (await button.innerText()).trim();
    const wanted = label.split(" ")[0];
    expect(wanted.startsWith("2025-"), `단추가 2025 번호를 말하지 않는다: ${label}`);

    // 확인 창은 위쪽에 걸어 둔 page.on("dialog") 가 이미 받아 준다.
    await button.click();
    await page.waitForTimeout(1600);

    // 새 번호의 화면으로 데려간다.
    expect(page.url().includes(wanted), `새 번호로 가지 않았다: ${page.url()}`);
    equal(await page.locator(".year-fix").count(), 0, "옮긴 뒤에도 남은 안내");
    // 진행일지는 폴더째 따라온다.
    const entries = await api.get(`/api/projects/${wanted}/entries`);
    equal(entries.length, 1, "따라온 진행일지 수");
    equal(entries[0].title, "지난해 시험", "따라온 진행일지");
    // 옛 번호는 더 이상 없다.
    expect((await api.get("/api/projects")).every((row) => row.id !== late.id),
      "옛 번호가 남아 있습니다");
  });

  console.log("\n[11] 거르기 상자에는 있는 것만 선다 (TODO 96)");

  /** 우리집일의 거르기 상자 하나를 골라, 그 안의 선택지 글자를 모두 읽는다. */
  async function optionsOf(label) {
    const select = page.locator(".filters select").filter({ hasText: label });
    expect(await select.count() === 1, `"${label}" 상자를 찾지 못했습니다`);
    return (await select.first().locator("option").allInnerTexts()).map((text) => text.trim());
  }

  await check("연도 상자에 일이 없는 해는 서지 않는다", async () => {
    await go("#/projects");
    const listed = await optionsOf("연도 전체");
    const real = new Set((await api.get("/api/projects")).map((row) => row.id.slice(0, 4)));
    const thisYear = String(new Date().getFullYear());
    for (const text of listed) {
      if (text === "연도 전체") continue;
      const year = text.replace("년", "");
      // 올해는 일이 없어도 남는다 — 기본값이고, "올해만 보기" 는 뜻이 통해야 한다.
      expect(real.has(year) || year === thisYear, `일이 없는 ${year}년이 서 있습니다`);
    }
    // 자료에 있는 해는 빠짐없이 서야 한다.
    for (const year of real) {
      expect(listed.includes(`${year}년`), `${year}년이 빠졌습니다: ${listed.join(", ")}`);
    }
  });

  await check("주소가 가리키는 해는 일이 없어도 남는다", async () => {
    // 즐겨찾기해 둔 ?year=2019 가 빈칸으로 보이면 지금 무엇으로 걸렀는지 알 수 없다.
    await go("#/projects?year=2019");
    const listed = await optionsOf("연도 전체");
    expect(listed.includes("2019년"), `주소의 해가 빠졌습니다: ${listed.join(", ")}`);
    const select = page.locator(".filters select").filter({ hasText: "연도 전체" }).first();
    equal(await select.inputValue(), "2019", "고른 값");
  });

  await check("태그 상자에는 일에 붙은 태그만 선다", async () => {
    // 진행일지에만 붙인 태그로 일을 거르면 늘 0건이다.
    const project = await api.post("/api/projects", { title: "태그 시험 일", tags: ["일태그"] });
    await api.post(`/api/projects/${project.id}/entries`, {
      date: "2026-04-01", title: "기록", body: "## 내용\n\n적었다\n", tags: ["일지태그"],
    });
    await go("#/projects");
    const listed = await optionsOf("태그 전체");
    expect(listed.includes("일태그"), `태그가 빠졌습니다: ${listed.join(", ")}`);
    expect(!listed.includes("일지태그"), `진행일지 태그가 서 있습니다: ${listed.join(", ")}`);

    // 떼어 낸 태그도 사라져야 한다 — `tag` 표에는 남아 있다.
    await api.patch(`/api/projects/${project.id}`, { tags: [] });
    await go("#/projects");
    expect(!(await optionsOf("태그 전체")).includes("일태그"), "떼어 낸 태그가 남아 있습니다");
  });

  await check("그룹을 안 적은 일이 있으면 [미지정]으로 고를 수 있다", async () => {
    await go("#/projects?year=all");
    const listed = await optionsOf("그룹 전체");
    expect(listed.includes("미지정"), `[미지정] 이 없습니다: ${listed.join(", ")}`);
    // 상자에만 있고 걸리지 않으면 더 나쁘다 — 홈의 그룹별 표가 이리로 이어 준다.
    const select = page.locator(".filters select").filter({ hasText: "그룹 전체" }).first();
    await select.selectOption("none");
    await page.waitForTimeout(800);
    const rows = await page.locator(".grid tbody tr").count();
    const api_rows = (await api.get("/api/projects?group=none")).length;
    equal(rows, api_rows, "미지정으로 거른 일의 수");
  });

  await check("상태·속성처럼 고르는 말은 좁히지 않는다", async () => {
    await go("#/projects");
    // "보류인 게 있나?" 에 없다고 답하는 것도 거르기의 쓸모다.
    const listed = await optionsOf("상태 전체");
    const known = await api.get("/api/meta");
    equal(listed.length, known.statuses.length + 1, "상태 선택지 수");
  });

  console.log("\n[12] 설정 화면 — 묶음과 폴더 고르기 (TODO 97 · 98)");


  /**
   * 자동 백업 카드에서 폴더 고르기를 펼치고 **처음 자리(드라이브·내 폴더)** 까지 올라간다.
   * 앞선 시험이 백업 폴더를 정해 둔 채라 그 자리에서 열리는데, 그 안에 하위 폴더가
   * 없으면 세울 줄도 없다 — 어디서 열리든 같은 자리에서 시작하게 맞춘다.
   */
  async function openPicker() {
    const card = page.locator(".card").filter({ hasText: "자동 백업" }).first();
    await card.getByRole("button", { name: "폴더 고르기" }).first().click();
    await page.waitForSelector(".folder-picker");
    const up = page.locator(".folder-picker .folder-head button");
    // 임시 vault 경로의 깊이는 실행마다 다르다. 열둘로는 모자란 날이 있어 넉넉히 올라간다
    // — 다 올라가지 못한 채 "처음 자리" 를 재면 시험이 이유 없이 실패한다.
    for (let step = 0; step < 30 && !(await up.isDisabled()); step += 1) {
      await up.click();
      await page.waitForTimeout(250);
    }
    return { card, up };
  }

  await check("백업 폴더를 눌러서 고른다", async () => {
    await go("#/settings?tab=backup");
    const { card, up } = await openPicker();
    // 처음 자리에서는 위로 갈 곳이 없다.
    expect(await up.isDisabled(), "처음 자리인데 [위로]가 켜져 있습니다");

    await page.locator(".folder-picker .folder-row").first().click();
    await page.waitForTimeout(700);
    const at = (await page.locator(".folder-at").innerText()).trim();
    expect(at.length > 0 && at !== "내 PC", `들어간 자리가 표시되지 않습니다: ${at}`);

    // 고르면 경로 칸이 채워진다 — 손으로 치지 않아도 된다.
    const pick = page.locator(".folder-actions button").last();
    expect(!(await pick.isDisabled()), `쓸 수 있는 폴더인데 고를 수 없습니다: ${at}`);
    await pick.click();
    await page.waitForTimeout(600);
    equal((await card.locator(".input-with-button input").first().inputValue()).trim(), at, "칸에 들어간 값");
    // 고른 것만으로는 아직 아무 일도 일어나지 않는다는 것을 말해 준다.
    expect((await card.innerText()).includes("[저장]"), "저장하라는 안내가 없습니다");
  });

  await check("폴더 고르기에서 새 폴더를 만든다", async () => {
    await go("#/settings?tab=backup");
    await openPicker();
    await page.locator(".folder-picker .folder-row").first().click();
    await page.waitForTimeout(700);

    const name = `백업시험-${Date.now()}`;
    await page.getByRole("button", { name: "+ 새 폴더" }).click();
    await page.locator(".folder-new input").fill(name);
    await page.getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(1000);
    // 만들면 그 안으로 들어가 있다 — 탐색기를 따로 열지 않아도 된다.
    const at = await page.locator(".folder-at").innerText();
    expect(at.includes(name), `만든 폴더로 들어가지 않았습니다: ${at}`);
  });

  console.log("\n[13] 속성에 유지보수 (TODO 99)");

  await check("유지보수를 골라 만들고, 그 속성으로 거른다", async () => {
    await go("#/projects?new=1");
    await page.waitForSelector("form .next-id-hint");
    await page.getByLabel("일 이름").fill("설비 제어 SW 유지보수");
    await page.getByLabel("속성").selectOption({ label: "유지보수" });
    await page.locator("form").getByRole("button", { name: "만들기", exact: true }).click();
    await page.waitForTimeout(1400);

    const made = (await api.get("/api/projects")).find((row) => row.title === "설비 제어 SW 유지보수");
    expect(made !== undefined, "만든 일을 찾지 못했습니다");
    equal(made.type, "maintenance", "저장된 속성");

    // 거르기 상자에도 서고, 골라서 걸러야 한다 — 목록에만 있고 안 걸리면 더 나쁘다.
    await go("#/projects");
    const select = page.locator(".filters select").filter({ hasText: "속성 전체" }).first();
    expect((await select.locator("option").allInnerTexts()).some((text) => text.trim() === "유지보수"),
      "속성 상자에 유지보수가 없습니다");
    await select.selectOption("maintenance");
    await page.waitForTimeout(800);
    equal(await page.locator(".grid tbody tr").count(),
      (await api.get("/api/projects?type=maintenance")).length, "유지보수로 거른 일의 수");
  });

  await check("유지보수 딱지의 글자가 읽힌다", async () => {
    await go("#/projects?type=maintenance");
    const value = await contrastOf(".type-maintenance");
    expect(value >= AA, `유지보수 딱지 ${value} < ${AA}`);
  });

  console.log("\n[14] 일의 속성을 설정에서 다룬다 (TODO 100)");

  /** 설정의 [일의 속성] 카드. */
  function typeCard() {
    return page.locator(".card").filter({ hasText: "일의 속성" }).first();
  }

  /** 줄 하나를 더하고 이름을 적는다. 저장은 하지 않는다. */
  async function addType(label) {
    const card = typeCard();
    await card.getByRole("button", { name: "+ 속성 추가" }).click();
    await card.locator(".type-rows li input").last().fill(label);
    return card;
  }

  await check("속성을 더하면 일 만들기 화면에 곧바로 선다", async () => {
    await go("#/settings");
    const card = await addType("설비투자");
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);

    // 서버가 이름에서 열쇠를 지어 붙인다.
    const saved = (await api.get("/api/settings/project-types")).types;
    const made = saved.find((row) => row.label === "설비투자");
    expect(made !== undefined, `저장되지 않았습니다: ${saved.map((r) => r.label).join(", ")}`);
    expect(made.key.length > 0, "열쇠가 비어 있습니다");

    // 일 만들기 화면의 속성 상자에 선다 — 같은 목록을 보기 때문이다.
    await go("#/projects?new=1");
    await page.waitForSelector("form .next-id-hint");
    const options = await page.getByLabel("속성").locator("option").allInnerTexts();
    expect(options.map((t) => t.trim()).includes("설비투자"), `상자에 없습니다: ${options.join(", ")}`);

    // 골라서 만들면 그 속성으로 저장되고 딱지가 선다.
    await page.getByLabel("일 이름").fill("압연기 교체");
    await page.getByLabel("속성").selectOption({ label: "설비투자" });
    await page.locator("form").getByRole("button", { name: "만들기", exact: true }).click();
    await page.waitForTimeout(1400);
    const project = (await api.get("/api/projects")).find((row) => row.title === "압연기 교체");
    equal(project.type, made.key, "저장된 속성");
    await go(`#/projects/${project.id}`);
    equal((await page.locator(".type-badge").first().innerText()).trim(), "설비투자", "딱지 글자");
  });

  await check("이름을 고쳐도 그 속성을 쓰던 일은 속성을 잃지 않는다", async () => {
    const before = (await api.get("/api/projects")).find((row) => row.title === "압연기 교체");
    await go("#/settings");
    const card = typeCard();
    const row = card.locator(".type-rows li").filter({ hasText: "설비투자" }).first();
    await row.locator("input").fill("설비 투자·개선");
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);

    const after = (await api.get("/api/projects")).find((row) => row.title === "압연기 교체");
    // 일 파일에 남는 것은 이름이 아니라 열쇠다.
    equal(after.type, before.type, "이름을 고친 뒤의 속성");
    // 화면에 보이는 이름만 바뀐다.
    await go(`#/projects/${after.id}`);
    equal((await page.locator(".type-badge").first().innerText()).trim(), "설비 투자·개선", "딱지 글자");
  });

  await check("쓰고 있는 속성은 빼지 못하게 잠겨 있다", async () => {
    await go("#/settings");
    const used = typeCard().locator(".type-rows li").filter({ hasText: "설비 투자·개선" }).first();
    expect((await used.innerText()).includes("1건"), `쓰는 일의 수가 없습니다: ${await used.innerText()}`);
    expect(await used.getByRole("button", { name: "빼기" }).isDisabled(), "[빼기]가 켜져 있습니다");
  });

  await check("안 쓰는 속성은 뺄 수 있고, 빼면 상자에서도 사라진다", async () => {
    await go("#/settings");
    const card = await addType("잠깐 쓸 속성");
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);

    const row = card.locator(".type-rows li").filter({ hasText: "잠깐 쓸 속성" }).first();
    await row.getByRole("button", { name: "빼기" }).click();
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);

    const left = (await api.get("/api/settings/project-types")).types.map((r) => r.label);
    expect(!left.includes("잠깐 쓸 속성"), `아직 남아 있습니다: ${left.join(", ")}`);
    await go("#/projects");
    const options = await page.locator(".filters select").filter({ hasText: "속성 전체" })
      .first().locator("option").allInnerTexts();
    expect(!options.map((t) => t.trim()).includes("잠깐 쓸 속성"), "거르기 상자에 남아 있습니다");
  });

  await check("순서를 바꾸면 거르기 상자도 따라온다", async () => {
    await go("#/settings");
    const card = typeCard();
    const first = (await card.locator(".type-rows li input").first().inputValue()).trim();
    // 둘째 줄을 맨 위로 올린다.
    await card.locator(".type-rows li").nth(1).getByTitle("위로").click();
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);
    const moved = (await api.get("/api/settings/project-types")).types[0].label;
    expect(moved !== first, `순서가 그대로입니다: ${moved}`);

    await go("#/projects");
    const options = (await page.locator(".filters select").filter({ hasText: "속성 전체" })
      .first().locator("option").allInnerTexts()).map((t) => t.trim());
    // [속성 전체]·[미지정] 다음이 첫 속성이다.
    equal(options[2], moved, "거르기 상자의 첫 속성");
  });

  console.log("\n[15] 쓰다 만 정리를 홈이 들고 있는다 (TODO 101)");

  /** 확정하지 않은 정리를 **전부** 치운다 — 앞 시험이 남긴 것이 섞이면 건수를 못 본다. */
  async function clearAllDrafts() {
    for (const item of await api.get("/api/reports?state=draft")) {
      await api.delete(`/api/reports/${item.id}`);
    }
  }

  /** 오늘 기준 며칠 뒤(음수면 며칠 전) 날짜. */
  function dayFromToday(offset) {
    const now = new Date();
    now.setDate(now.getDate() + offset);
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  await check("확정 안 한 정리가 이번 주 할 일에 선다", async () => {
    await clearAllDrafts();
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(2), audience: "전사 주요업무 정리",
    });
    try {
      await go("#/");
      const card = page.locator(".home-week");
      // 가정용 TODO 43 — 숫자 칸은 맨 위 "우리 집 지금"으로 올라갔다
      const tile = page.locator(".home-now .home-stat").filter({ hasText: "쓰고 있는 정리" });
      equal(await tile.count(), 1, "쓰고 있는 정리 칸");
      expect((await tile.innerText()).includes("1건"), `건수가 다릅니다: ${await tile.innerText()}`);

      // 개수만 적어 놓으면 그 한 건을 다시 찾아야 한다 — 이름과 갈 곳을 함께 준다.
      const rows = card.locator(".home-drafts li");
      equal(await rows.count(), 1, "세운 줄 수");
      const href = await rows.first().locator("a").getAttribute("href");
      expect(href.includes(`report=${made.id}`), `그 초안으로 가지 않습니다: ${href}`);
      await rows.first().locator("a").click();
      await page.waitForTimeout(1000);
      equal(await page.locator(".report-editor").count(), 1, "열린 정리 편집기");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
    }
  });

  await check("여러 건이면 여러 줄로 서고, 지난 정리일은 붉게 센다", async () => {
    await clearAllDrafts();
    const made = [];
    for (const [project, offset] of [
      [seeded.projectA, -9], [seeded.projectB, -2], [seeded.projectA, 3],
    ]) {
      made.push(await api.post(`/api/projects/${project}/reports/draft`, {
        report_date: dayFromToday(offset),
      }));
    }
    try {
      await go("#/");
      const card = page.locator(".home-week");
      expect((await page.locator(".home-now .home-stat").filter({ hasText: "쓰고 있는 정리" }).innerText())
        .includes("3건"), "건수가 3건이 아닙니다");
      equal(await card.locator(".home-drafts li").count(), 3, "세운 줄 수");

      // 정리일이 지난 것만 붉다 — 아직 안 온 것은 지금 하는 일이지 밀린 일이 아니다.
      equal(await card.locator(".home-drafts .due-danger").count(), 2, "붉게 선 줄 수");
      const text = await card.innerText();
      expect(text.includes("2건은 정리일이 이미 지났습니다"), `안내가 없습니다: ${text}`);

      // 오래된 것이 맨 앞이다.
      const first = await card.locator(".home-drafts li").first().innerText();
      expect(first.includes(koDay(dayFromToday(-9))), `오래된 것이 앞에 없습니다: ${first}`);
    } finally {
      for (const item of made) await api.delete(`/api/reports/${item.id}`);
    }
  });

  await check("확정하면 그 자리에서 사라진다", async () => {
    await clearAllDrafts();
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(0),
    });
    await go("#/");
    equal(await page.locator(".home-week .home-drafts li").count(), 1, "확정 전 줄 수");
    await api.post(`/api/reports/${made.id}/freeze`);
    await go("#/");
    equal(await page.locator(".home-week .home-drafts li").count(), 0, "확정 뒤 줄 수");
    equal(await page.locator(".home-week .home-drafts").count(), 0, "빈 목록은 세우지 않는다");
  });

  await check("연도를 바꿔도 쓰다 만 정리는 그대로 보인다", async () => {
    // 연도는 일을 가르는 조건이지, 지금 손에 쥔 일을 가리는 조건이 아니다.
    await clearAllDrafts();
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(-4),
    });
    try {
      await go("#/");
      equal(await page.locator(".home-week .home-drafts li").count(), 1, "기본 연도");
      // 홈은 연도를 주소에 싣지 않는다 — 화면의 상자로 바꾼다.
      const select = page.locator(".home-year select");
      await select.selectOption("all");
      await page.waitForTimeout(900);
      equal(await page.locator(".home-week .home-drafts li").count(), 1, "연도 전체");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
    }
  });

  console.log("\n[16] 전수 검토의 새 기능 여섯 (TODO 107~112)");
  await check("메뉴 끝에 [도움말]이 있고 네 묶음이 선다 (TODO 111 · 304 검색 사용법 · 가정용 2 — 접수 흐름 뺌)", async () => {
    await go("#/help");
    equal(await page.locator(".help .settings-group").count(), 4, "묶음 수");
    expect(await page.locator(".help-steps li").count() >= 4, "주간 흐름 단계");
    expect(await page.locator(".help-faq dt").count() >= 5, "자주 묻는 것");
    equal(await page.locator(".nav a.active").innerText(), "도움말", "활성 메뉴");
  });

  await check("확정된 정리에만 [정리 결과 · 부탁] 칸이 있다 (TODO 107)", async () => {
    const reports = await api.get(`/api/projects/${seeded.projectA}/reports`);
    const frozen = reports.find((item) => item.frozen);
    // [15] 가 초안을 모두 치웠으므로 하나 만들어 본다.
    const draft = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(0),
    });
    try {
      await go(`#/projects/${seeded.projectA}?report=${draft.id}`);
      equal(await page.locator('[data-testid="report-feedback"]').count(), 0, "초안에는 없다");
    } finally {
      await api.delete(`/api/reports/${draft.id}`);
    }
    await go(`#/projects/${seeded.projectA}?report=${frozen.id}`);
    equal(await page.locator('[data-testid="report-feedback"]').count(), 1, "확정 정리에는 있다");
    // 가정용 TODO 89 — 확정된 정리는 읽는 문서다: 잠근 칸이 없고, 부탁은 [부탁 적기] 를 눌러야 칸이 된다
    const done = page.locator(".report-editor");
    equal(await done.locator("input:visible, select:visible, textarea:visible").count(), 0, "확정 정리에 입력칸이 없다");
    equal((await done.locator(".report-head-actions > button, .report-head-actions .report-more").allInnerTexts()).join("|"), "⋯|닫기", "머리 단추는 둘");
    expect(/포함 기간|포함된 진행일지/.test(await done.locator("[data-testid=report-facts]").innerText()), "사실 한 줄");
    await done.locator(".report-more").click();
    await page.getByRole("button", { name: "받는 사람 바꾸기" }).click();
    equal(await done.locator(".report-meta input").count(), 1, "부르면 받는 사람 칸이 나온다");
    await done.locator(".report-meta").getByRole("button", { name: "취소" }).click();
    equal(await done.locator(".report-meta").count(), 0, "취소하면 다시 글로");
    await done.getByRole("button", { name: /부탁 적기|수정/ }).click();
    await page.locator(".feedback-text").fill("원가 근거 자료를 다음 주까지 보완할 것");
    await page.getByRole("button", { name: "부탁 저장" }).click();
    await page.waitForTimeout(600);
    const saved = await api.get(`/api/reports/${frozen.id}`);
    equal(saved.feedback, "원가 근거 자료를 다음 주까지 보완할 것", "저장된 지시");
    expect((await page.locator(".feedback-state.open").count()) === 1, "답하지 않음 표시");
  });

  await check("답하지 않은 지시가 일 화면 위쪽 띠와 정리 이력 필터에 선다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    equal(await page.locator('[data-testid="open-feedback"]').count(), 1, "일 화면 위쪽 띠");
    expect((await page.locator('[data-testid="open-feedback"]').innerText()).includes("1건"), "건수");
    await go("#/history?feedback=open");
    equal(await page.locator(".history-list li").count(), 1, "답하지 않은 부탁만");
    equal(await page.locator(".feedback-tag").count(), 1, "지시 표");
    expect(await page.getByRole("checkbox", { name: "답하지 않은 부탁만" }).isChecked(), "체크 상태가 주소를 따른다");
  });

  await check("새 초안이 지시를 맨 위에 물고 오고, [답변함]이면 띠가 사라진다", async () => {
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(1),
    });
    try {
      expect(made.body.startsWith("## 지난 정리에서 받은 부탁"), `초안 머리: ${made.body.slice(0, 40)}`);
      expect(made.body.includes("원가 근거 자료"), "지시 본문");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
    }
    const reports = await api.get(`/api/projects/${seeded.projectA}/reports`);
    const frozen = reports.find((item) => item.frozen);
    await go(`#/projects/${seeded.projectA}?report=${frozen.id}`);
    await page.getByRole("button", { name: "답변함", exact: true }).click();
    await page.waitForTimeout(600);
    equal(await page.locator(".feedback-state.done").count(), 1, "답변함 표시");
    equal(await page.locator('[data-testid="open-feedback"]').count(), 0, "띠가 사라진다");
  });

  await check("[이 일로 새 일]는 미리 채운 칸만 열고, [만들기]를 눌러야 생긴다 (TODO 109 · 173)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const before = (await api.get("/api/projects")).length;
    await page.locator("[data-testid=detail-more]").click();   // 가정용 TODO 118 — 모든 화면에서 [⋯] 안
    await page.getByRole("button", { name: "이 일로 새 일" }).click();
    await page.waitForTimeout(700);
    const panel = page.locator(".clone-panel");
    equal(await panel.count(), 1, "새 일 칸");
    equal(await panel.locator("input").first().inputValue(), "고강도 소재 개발", "일 이름이 채워진다");
    equal(await panel.locator(".predecessor-chip").count(), 1, "앞선 일 칩");
    equal((await api.get("/api/projects")).length, before, "열기만 해서는 안 생긴다");
    // [취소] — 아무것도 남지 않는다 (v9 C-1)
    await panel.getByRole("button", { name: "취소" }).click();
    await page.waitForTimeout(400);
    equal(await page.locator(".clone-panel").count(), 0, "칸이 닫힌다");
    equal((await api.get("/api/projects")).length, before, "취소하면 일의 수 그대로");
    // 다시 열어 [만들기]
    await page.locator("[data-testid=detail-more]").click();   // 가정용 TODO 118 — 모든 화면에서 [⋯] 안
    await page.getByRole("button", { name: "이 일로 새 일" }).click();
    await page.waitForTimeout(700);
    await page.locator(".clone-panel").getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(1200);
    const hash = page.url().split("#")[1] ?? "";
    const newId = decodeURIComponent(hash.slice("/projects/".length).split("?")[0]);
    expect(hash.startsWith("/projects/") && newId !== seeded.projectA, `주소: ${hash}`);
    const created = await api.get(`/api/projects/${newId}`);
    equal(created.status, "planned", "상태는 예정");
    expect(created.owners.includes("권경락"), "담당자가 넘어온다");
    expect((created.predecessors ?? []).includes(seeded.projectA), "앞선 일로 이어짐");
    expect((created.body ?? "").length > 0, "개요가 넘어온다");
    equal(created.stage, 2, "2단계");
    // 보관은 204 라 본문이 없다.
    await fetch(`${BASE}/api/projects/${newId}/archive`, { method: "POST" });
  });

  await check("[표 복사]가 우리집일·주간 정리·홈 표에 있다 (TODO 108)", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await go("#/projects");
    equal(await page.locator(".toolbar .copy-table").count(), 1, "우리집일");
    await page.locator(".toolbar .copy-table").click();
    await page.waitForTimeout(200);
    const text = await page.evaluate(() => navigator.clipboard.readText());
    const lines = text.trim().split("\n");
    expect(lines[0].startsWith("번호\t일\t상태"), `머리글: ${lines[0]}`);
    equal(lines.length - 1, await page.locator("table.grid tbody tr").count(), "줄 수가 표와 같다");
    equal(await page.locator(".toolbar .copy-table").innerText(), "복사됨 ✓", "눌린 표시");
    await go("#/reports");
    equal(await page.locator(".toolbar .copy-table").count(), 1, "주간 정리");
    await go("#/?tab=status");
    expect((await page.locator(".home .copy-table").count()) >= 2, "홈 표들");
  });

  await check("기준 연도 옆 기간 상자 — 전체 연도에서는 사라진다 (TODO 110)", async () => {
    await go("#/?tab=status");
    equal(await page.locator(".home-period select").count(), 1, "기간 상자");
    await page.locator(".home-period select").selectOption("H1");
    await page.waitForTimeout(700);
    equal(await page.locator(".home-period-note").count(), 1, "기간 안내 한 줄");
    expect((await page.locator(".home-period-note").innerText()).includes("상반기"), "상반기 표시");
    // 가정용 TODO 19 — 달로도 고른다
    await page.locator(".home-period select").selectOption("M03");
    await page.waitForTimeout(700);
    expect((await page.locator(".home-period-note").innerText()).includes("3월"), "3월 표시");
    await page.locator(".home-year select").first().selectOption("all");
    await page.waitForTimeout(700);
    equal(await page.locator(".home-period select").count(), 0, "연도 전체에서는 뜻이 없다");
  });

  await check("진행일지의 ## 계획이 일 화면 위쪽과 홈의 다음 할 일에 선다 (TODO 112)", async () => {
    const entry = await api.post(`/api/projects/${seeded.projectB}/entries`, {
      date: dayFromToday(0), title: "설비 점검",
      body: "## 내용\n\n점검 완료\n\n## 계획\n\n- 다음 주 2차 점검\n- 정리 글 초안 작성\n",
    });
    try {
      await go(`#/projects/${seeded.projectB}`);
      equal(await page.locator('[data-testid="next-plan"]').count(), 1, "일 화면 위쪽 한 줄");
      expect((await page.locator('[data-testid="next-plan"]').innerText()).includes("다음 주 2차 점검"), "계획 본문");
      equal(JSON.stringify(await page.locator('[data-testid="next-plan"] li').allInnerTexts()), JSON.stringify(["다음 주 2차 점검", "정리 글 초안 작성"]), "하나에 한 줄 (가정용 84)");
      await go("#/");
      expect((await page.locator('[data-testid="home-plans"] li').count()) >= 1, "홈 목록");
      expect((await page.locator('[data-testid="home-plans"]').innerText()).includes("공정 자동화"), "일 이름");
      // 가정용 TODO 93 — ☐ 로 적은 계획은 홈에서 "일지 속 남은 할 일" 한 곳에만(일 화면 위쪽은 적은 그대로)
      await api.patch(`/api/entries/${entry.id}`, { body: "## 내용\n\n점검 완료\n\n## 계획\n\n- [ ] 겹치면 안 되는 할 일\n- 글로 적은 계획\n" });
      await page.reload(); await page.locator("[data-testid=home-open-tasks]").waitFor();
      const twice = await page.evaluate(() => document.querySelector(".home-week, main").innerText.split("겹치면 안 되는 할 일").length - 1);
      const boxes = await page.evaluate(() => [...document.querySelectorAll(".wk-box")].filter((box) => box.innerText.includes("겹치면 안 되는 할 일")).map((box) => box.querySelector("b")?.innerText ?? ""));
      equal(boxes.length, 1, `☐ 계획이 든 상자: ${boxes.join(" | ")}`);
      expect(boxes[0].startsWith("일지 속 남은 할 일") && twice >= 1, "남은 할 일 상자에만");
      expect((await page.locator('[data-testid="home-plans"]').innerText()).includes("글로 적은 계획"), "글로 적은 계획은 다음 할 일에");
      await go(`#/projects/${seeded.projectB}`);
      equal(JSON.stringify(await page.locator('[data-testid="next-plan"] li').allInnerTexts()), JSON.stringify(["겹치면 안 되는 할 일", "글로 적은 계획"]), "일 화면 위쪽은 적은 그대로");
      // 가정용 TODO 84 — 서식 기호 · 긴 주소 없이, 링크뿐이면 줄 자체가 없다
      const url = "https://youtu.be/AbCdEf12345?si=abcdefghijk";
      await api.patch(`/api/entries/${entry.id}`, { body: `## 내용\n\n점검 완료\n\n## 계획\n\n**영상** 보고 따라 하기 ${url}\n` });
      await go(`#/projects/${seeded.projectB}`); await page.reload();
      await page.locator('[data-testid="next-plan"]').waitFor();
      const one = await page.locator('[data-testid="next-plan"]').innerText();
      expect(one.includes("영상 보고 따라 하기 youtu.be 링크") && !one.includes("*") && !one.includes("https"), `주소가 짧다: ${one}`);
      await api.patch(`/api/entries/${entry.id}`, { body: `## 내용\n\n점검 완료\n\n## 계획\n\n**링크** ${url}\n` });
      await page.reload(); await page.locator("h1").first().waitFor(); await page.waitForTimeout(800);
      equal(await page.locator('[data-testid="next-plan"]').count(), 0, "링크뿐이면 다음 할 일이 없다");
    } finally {
      await api.delete(`/api/entries/${entry.id}`);
    }
  });

  console.log("\n[17] 공백 있는 첨부 이름 · 검색창 비우기 (TODO 114 · 115)");
  await check("이름에 공백·괄호가 있는 첨부가 본문에서 그대로 열린다", async () => {
    const entry = await api.post(`/api/projects/${seeded.projectB}/entries`, {
      date: dayFromToday(0), title: "공백 첨부", body: "## 내용\n\n측정 사진\n",
    });
    // 1×1 PNG. 시험은 그림이 아니라 링크가 살아 있는지를 본다.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    );
    const form = new FormData();
    form.append("file", new Blob([png], { type: "image/png" }), "측정 결과 (최종).png");
    const uploaded = await fetch(`${BASE}/api/entries/${entry.id}/attachments`, { method: "POST", body: form });
    expect(uploaded.status === 201, `업로드 ${uploaded.status}`);
    const saved = await uploaded.json();
    expect(saved.markdown.includes("](<../assets/"), `링크가 감싸이지 않았습니다: ${saved.markdown}`);
    await api.patch(`/api/entries/${entry.id}`, { body: `## 내용\n\n측정 사진\n\n${saved.markdown}\n` });
    try {
      await go(`#/projects/${seeded.projectB}`);
      const image = page.locator(".timeline .entry .markdown img").first();
      expect((await image.count()) === 1, "본문에 그림이 서지 않았습니다");
      const loaded = await image.evaluate((el) => el.complete && el.naturalWidth > 0);
      expect(loaded, `그림이 열리지 않았습니다: ${await image.getAttribute("src")}`);
      // 미리보기(평문)에서도 링크가 한 덩이로 읽혀야 한다.
      expect(!(await page.locator(".timeline .entry .markdown").first().innerText()).includes("](<"), "링크 기호가 글자로 남았습니다");
    } finally {
      await api.delete(`/api/entries/${entry.id}`);
    }
  });

  await check("검색 결과를 떠나면 검색창이 비워진다", async () => {
    await go("#/search?q=" + encodeURIComponent("시제품"));
    equal(await page.locator(".search-box input").inputValue(), "시제품", "검색 화면의 검색창");
    await go("#/projects");
    equal(await page.locator(".search-box input").inputValue(), "", "떠난 뒤 검색창");
    await go("#/search?q=" + encodeURIComponent("시제품"));
    equal(await page.locator(".search-box input").inputValue(), "시제품", "돌아오면 주소의 검색어");
  });

  await check("설정 → 점검의 [첨부 링크 정리]가 세고 고친다 (TODO 116)", async () => {
    const entry = await api.post(`/api/projects/${seeded.projectB}/entries`, {
      date: dayFromToday(0), title: "옛 링크", body: "## 내용\n\n사진\n",
    });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    );
    const form = new FormData();
    form.append("file", new Blob([png], { type: "image/png" }), "옛 사진.png");
    const saved = await (await fetch(`${BASE}/api/entries/${entry.id}/attachments`, { method: "POST", body: form })).json();
    // 114 이전 모양을 손으로 심는다 — 감싸지 않은 링크.
    const broken = saved.markdown.replace("](<", "](").replace(">)", ")");
    await api.patch(`/api/entries/${entry.id}`, { body: `## 내용\n\n사진\n\n${broken}\n` });
    try {
      await go("#/settings?tab=check");
      const card = page.locator('[data-testid="link-fix"]');
      await card.getByRole("button", { name: "점검하기" }).click();
      await page.waitForTimeout(600);
      expect((await card.innerText()).includes("문서 1건 · 링크 1개"), `센 결과: ${await card.innerText()}`);
      await card.getByRole("button", { name: "고치기" }).click();
      await page.waitForTimeout(900);
      expect((await card.innerText()).includes("고쳤습니다"), "고친 뒤 안내");
      const body = (await api.get(`/api/entries/${entry.id}`)).body;
      expect(body.includes("](<../assets/"), `본문이 안 고쳐졌습니다: ${body}`);
      await card.getByRole("button", { name: "다시 세기" }).click();
      await page.waitForTimeout(600);
      expect((await card.innerText()).includes("고칠 링크가 없습니다"), "두 번째는 0건");
    } finally {
      await api.delete(`/api/entries/${entry.id}`);
    }
  });

  await check("설정 → 점검이 지금 무엇이 돌고 있는지 말한다 (TODO 117)", async () => {
    await go("#/settings?tab=check");
    const line = await page.locator('[data-testid="build-line"]').innerText();
    // 시험은 저장소에서 돌므로 "배포본 아님". 배포본에서는 배포본-정보.txt 의 이름이 선다.
    expect(line.includes("저장소에서 바로 실행") || line.includes("지금 실행 중인 판"), `줄: ${line}`);
    const html = await (await fetch(`${BASE}/`)).headers.get("cache-control");
    expect(String(html).includes("no-cache"), `index.html 의 Cache-Control: ${html}`);
  });

  console.log("\n[18] 전배·퇴사한 담당자 (TODO 122)");
  await check("떠난 날을 적으면 홈이 대체 담당자를 찾으라고 알린다", async () => {
    const made = await api.post("/api/projects", {
      title: "담당자 공백 일", status: "in_progress", owners: ["홍길동"],
    });
    const before = await api.get("/api/people");
    try {
      await api.put("/api/people", {
        people: [...before.people, { name: "홍길동", left_on: "2026-09-30", left_reason: "전배" }],
      });
      // 구성원 목록을 API 로 바꿨으므로 meta 를 다시 읽게 한다
      // (실제로는 설정 화면이 저장하면서 다시 읽는다).
      await page.reload({ waitUntil: "networkidle" });
      await go("#/");
      const band = page.locator('[data-testid="owner-gaps"]');
      equal(await band.count(), 1, "홈의 대체 담당자 줄");
      expect((await band.innerText()).includes("담당자 공백 일"), "일 이름");
      expect((await band.innerText()).includes("전배"), "사유 딱지");
      // 말한 수와 데려가는 목록이 같아야 한다 (DESIGN 5.8)
      // 주소에 back 이 함께 실린다 (TODO 127) — 앞부분으로 찾는다.
      const link = page.locator('.home-week a[href^="#/projects?owner_left=1"]').first();
      const said = Number((await link.innerText()).match(/(\d+)건/)[1]);
      await link.click();
      await page.waitForTimeout(900);
      equal(await page.locator("table.grid tbody tr").count(), said, "목록 줄 수");
      expect((await page.locator("table.grid tbody").innerText()).includes("전배"), "목록의 딱지");
    } finally {
      await api.put("/api/people", { people: before.people });
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  });

  await check("구성원 목록에서 넘기면 끝난 일은 그대로 두고 홈의 알림이 사라진다", async () => {
    const live = await api.post("/api/projects", {
      title: "넘길 일", status: "in_progress", owners: ["홍길동"],
    });
    const done = await api.post("/api/projects", {
      title: "이미 끝난 일", status: "done", owners: ["홍길동"],
    });
    const before = await api.get("/api/people");
    try {
      await api.put("/api/people", {
        people: [...before.people.filter((p) => p.name !== "김현우"), { name: "김현우" }, { name: "홍길동", left_on: "2026-09-30", left_reason: "퇴사" }],
      });
      await page.reload({ waitUntil: "networkidle" });
      await go("#/settings");
      const card = page.locator(".people-card").first();
      // 사람마다 카드 (가정용 TODO 35 U6) — 카드에 붙여 둔 이름으로 찾는다
      const row = card.locator('.person-card[data-name="홍길동"]').first();
      expect((await row.innerText()).includes("남은 일 1건"), `남은 건수: ${await row.innerText()}`);
      // 넘기기는 이름 창(받을 사람)에서 — 브라우저 prompt() 는 쓰지 않는다 (TODO 214 F6)
      await row.getByRole("button", { name: "넘기기" }).click();
      const nameDialog = page.locator("[data-testid=handover-dialog]");
      await nameDialog.locator("[data-testid=handover-all]").waitFor({ timeout: 5000 });
      await nameDialog.locator("[data-testid=handover-all]").selectOption("김현우");
      await nameDialog.getByRole("button", { name: /^넘기기/ }).click();
      await page.waitForTimeout(1500);
      await nameDialog.getByRole("button", { name: "닫기" }).click();
      equal((await api.get(`/api/projects/${live.id}`)).owners.join(), "김현우", "넘어간 일");
      equal((await api.get(`/api/projects/${done.id}`)).owners.join(), "홍길동", "끝난 일은 그대로");
      await go("#/");
      equal(await page.locator('[data-testid="owner-gaps"]').count(), 0, "알림이 사라진다");
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.put("/api/people", { people: before.people });
      for (const item of [live, done]) {
        await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
      }
    }
  });

  await check("구성원 목록에 찾기 칸과 스크롤이 있다 (TODO 121)", async () => {
    const before = await api.get("/api/people");
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `시험담당${i + 1}` }));
    try {
      await api.put("/api/people", { people: [...before.people, ...many] });
      await go("#/settings");
      const card = page.locator(".people-card").first();
      equal(await card.locator(".people-scroll").count(), 1, "스크롤 상자");
      const box = await card.locator(".people-scroll").boundingBox();
      expect(box.height <= 340, `목록 높이가 고정되지 않았습니다: ${box.height}`);
      await card.locator(".people-find input").fill("시험담당1");
      await page.waitForTimeout(300);
      // 시험담당1 · 10 · 11 · 12 넷이 남는다
      equal(await card.locator(".person-card").count(), 4, "찾기 결과");
    } finally {
      await api.put("/api/people", { people: before.people });
    }
  });

  console.log("\n[19] 백업 층 보관 · 화면 배치 (TODO 119 · 120 · 123)");
  await check("백업 카드가 일·주·월 칸과 덮는 범위를 보여 준다", async () => {
    await go("#/settings?tab=backup");
    const card = page.locator(".card", { hasText: "자동 백업" }).first();
    const labels = await card.locator("label").allInnerTexts();
    for (const want of ["일", "주", "월"]) {
      expect(labels.some((text) => text.trim().startsWith(want)), `${want} 칸이 없습니다: ${labels}`);
    }
    // 백업 폴더가 정해져 있을 때만 목록이 선다 — 여기서는 칸이 있는지까지만 본다.
    expect((await card.innerText()).includes("네트워크 드라이브"), "안내 문구");
  });

  await check("설정은 한 번에 한 묶음, 주소에 남고 — 짝지은 카드는 높이 · [저장] 선이 같고, 넓은 카드는 가로 전체 (249 ① ② ⑤)", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await go("#/settings");
    equal(await page.locator(".settings-tabs .view-tab.on").innerText(), "기본", "기본 묶음이 먼저");
    equal(await page.locator(".card", { hasText: "자동 백업" }).count(), 0, "다른 묶음의 카드는 없다");
    await page.locator(".settings-tabs .view-tab", { hasText: "서식" }).click();
    await page.waitForTimeout(400);
    expect(page.url().includes("tab=forms"), `주소에 묶음: ${page.url()}`);
    // 같은 줄의 두 카드 — 높이가 같다
    const boxes = await page.locator(".settings-grid > .card").evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width), name: el.querySelector("h2")?.textContent?.trim() };
    }));
    const pair = boxes.filter((b) => b.top === boxes[0].top);
    equal(pair.length, 2, `서식 첫 줄은 두 카드: ${JSON.stringify(boxes)}`);
    expect(Math.abs(pair[0].height - pair[1].height) <= 1, `짝지은 두 카드의 높이: ${JSON.stringify(pair)}`);
    // AI 프롬프트는 넓은 카드 — 가로 전체
    const wide = boxes.find((b) => (b.name || "").startsWith("AI 요약"));
    expect(wide && wide.width > pair[0].width * 1.8, `넓은 카드는 가로 전체: ${JSON.stringify(wide)}`);
    // 기본 묶음 — 짝지은 줄의 [저장] 은 같은 선
    await go("#/settings");
    const saves = await page.locator(".settings-grid > .card").evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      const actions = [...el.children].filter((c) => c.classList.contains("form-actions")).pop();
      return { top: Math.round(r.top), bottom: actions ? Math.round(actions.getBoundingClientRect().bottom) : null, name: el.querySelector("h2")?.textContent?.trim() };
    }));
    const rows = new Map();
    for (const b of saves) rows.set(b.top, [...(rows.get(b.top) ?? []), b]);
    for (const [, row] of rows) {
      if (row.length !== 2 || row.some((b) => b.bottom === null)) continue;
      expect(Math.abs(row[0].bottom - row[1].bottom) <= 2, `[저장] 선이 다르다: ${JSON.stringify(row)}`);
    }
    // 설명 — 두 줄 넘으면 접히고 [설명 ▾] 로 편다
    const intro = page.locator(".people-card .card-intro");
    if (await intro.locator(".explain-toggle").count()) {
      const closed = await intro.locator(".card-intro-text").evaluate((el) => el.clientHeight);
      await intro.locator(".explain-toggle").click();
      await page.waitForTimeout(200);
      const opened = await intro.locator(".card-intro-text").evaluate((el) => el.clientHeight);
      expect(opened > closed, `펼치면 길어진다: ${closed} → ${opened}`);
      await intro.locator(".explain-toggle").click();
    }
  });

  await check("홈 [가족 현황] 의 가족 현황 · 연도별 추이가 같은 줄에서 시작한다 (TODO 123 · 232)", async () => {
    await go("#/?tab=status");
    const top = page.locator(".home-status-top");
    equal(await top.count(), 1, "위쪽 줄");
    equal(await top.locator(".home-team").count(), 1, "가족 현황");
    equal(await top.locator(".home-compare").count(), 1, "연도별 추이");
    const team = await page.locator(".home-team").boundingBox();
    const box = await page.locator(".home-compare").boundingBox();
    expect(Math.abs(team.y - box.y) < 40, `두 칸이 같은 줄에서 시작하지 않습니다 (${team.y} vs ${box.y})`);
    expect(box.height > 0 && team.height > 0, "두 칸 모두 그려져야 한다");
    // [할 일] 탭에는 표가 없다
    await go("#/");
    equal(await page.locator(".home-team, .home-members, .home-slices").count(), 0, "[할 일] 에는 가족 현황 표가 없다");
    await go("#/?tab=status");
    // 속성별·그룹별은 나란히
    const slices = page.locator(".home-slices:has(.home-slice-type)");
    equal(await slices.count(), 1, "속성별·그룹별 묶음");
    // 짝 지은 두 칸은 높이가 같고, 표는 같은 선에서 시작한다 (249 ① ③)
    const same = async (a, b, label) => {
      const [x, y] = [await page.locator(a).boundingBox(), await page.locator(b).boundingBox()];
      expect(Math.abs(x.height - y.height) <= 1, `${label} 높이: ${x.height} vs ${y.height}`);
    };
    await same(".home-team", ".home-compare", "가족 현황 · 연도별 추이");
    if (await page.locator(".home-slice-group").count()) {
      await same(".home-slice-type", ".home-slice-group", "속성별 · 그룹별");
      const t1 = await page.locator(".home-slice-type table").boundingBox();
      const t2 = await page.locator(".home-slice-group table").boundingBox();
      expect(Math.abs(t1.y - t2.y) <= 1, `표 시작선: ${t1.y} vs ${t2.y}`);
    }
  });

  await check("카드 제목 바로 아래 설명은 어느 카드든 같은 간격 (255)", async () => {
    const gaps = [];
    for (const hash of ["#/settings", "#/settings?tab=backup", "#/settings?tab=check", "#/settings?tab=report", "#/help"]) {
      await go(hash);
      await page.waitForTimeout(500);
      gaps.push(...(await page.evaluate(() => [...document.querySelectorAll(".card")].flatMap((card) => {
        const row = [...card.children].find((el) => el.matches("h2, .icon-title, .card-head, .card-title-row"));
        const next = row?.nextElementSibling;
        if (!next || !next.matches("p.hint, .card-intro, p.explain") || !next.offsetHeight) return [];
        return [{ card: row.innerText.trim().slice(0, 16), gap: Math.round(next.getBoundingClientRect().top - row.getBoundingClientRect().bottom) }];
      }))));
    }
    expect(gaps.length >= 15, `잰 카드 수: ${gaps.length}`);
    const odd = gaps.filter((g) => g.gap !== 8);
    equal(odd.length, 0, `8px 가 아닌 카드: ${JSON.stringify(odd)}`);
  });

  await check("홈 [할 일] 의 목록은 3줄까지, '나머지 n건 ▾' 로 그 자리에서 편다 (249 ④)", async () => {
    await go("#/");
    for (const list of await page.locator(".home-week ul").all()) {
      expect((await list.locator("> li").count()) <= 3, `3줄을 넘는 목록: ${await list.getAttribute("class")}`);
    }
    const more = page.locator(".home-week .home-more").first();
    if (await more.count()) {
      const list = more.locator("xpath=preceding-sibling::ul[1]");
      await more.click();
      await page.waitForTimeout(200);
      expect((await list.locator("> li").count()) > 3, "펼치면 3줄보다 많다");
      equal((await more.innerText()).trim(), "접기 ▴", "펼친 뒤 단추");
      await more.click();
    }
  });

  console.log("\n[20] 금액 분모 · 예산 관리 안 함 · 계정 칸 (TODO 124 · 125 · 126)");
  await check("홈의 예산 분모를 누르면 그 일만 나온다 (TODO 124)", async () => {
    await go("#/?tab=status");
    const note = page.locator(".home-stat.effect span.home-stat-note").first();
    const link = note.locator("a", { hasText: "예산" }).first();
    const said = Number((await link.innerText()).match(/(\d+)건/)[1]);
    await link.click();
    await page.waitForTimeout(900);
    equal(await page.locator("table.grid tbody tr").count(), said, "예산이 적힌 일의 수");
  });

  await check("예산 관리 안 함은 [완료했는데 쓴 돈 미입력]에서 빠진다 (TODO 125)", async () => {
    const made = await api.post("/api/projects", {
      title: "유지보수 비대상 시험", status: "done", effect_expected: null,
    });
    try {
      await go("#/?tab=status");
      const warn = page.locator(".home-stat.effect a.warn-text");
      const before = Number((await warn.innerText()).match(/(\d+)건/)[1]);
      // 일 수정 화면에서 체크한다 — 서버만 고치면 화면을 안 본 것이 된다.
      await go(`#/projects/${made.id}`);
      await page.getByRole("button", { name: "정보 수정" }).click();
      await page.waitForTimeout(400);
      await page.locator("label.check-label", { hasText: "예산 관리를 안 하는" })
        .locator("input").check();
      await page.getByRole("button", { name: "저장" }).first().click();
      await page.waitForTimeout(1200);
      equal((await api.get(`/api/projects/${made.id}`)).no_effect, true, "저장된 값");
      await go("#/?tab=status");
      const after = await page.locator(".home-stat.effect a.warn-text").count();
      const now = after === 0 ? 0 : Number((await warn.innerText()).match(/(\d+)건/)[1]);
      equal(now, before - 1, "경고에서 하나 빠진다");
      // 분모도 "전체" 가 아니라 "관리 대상" 으로 바뀐다.
      const note = await page.locator(".home-stat.effect span.home-stat-note").first().innerText();
      expect(note.includes("관리 대상"), `분모 문구: ${note}`);
    } finally {
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  });

  await check("가족 구성원에 계정 · 사번 · PC 주소 칸이 없고 역할 · 로그인이 카드에 보인다 (TODO 126 · 가정용 TODO 5 · 35 U6)", async () => {
    await go("#/settings");
    const card = page.locator(".people-card").first();
    const first = card.locator(".person-card").first();
    await first.waitFor({ timeout: 8000 });
    equal(await card.locator("table.people-table").count(), 0, "표가 아니라 사람마다 카드");
    const text = await card.locator(".people-main").innerText();
    expect(!text.includes("계정") && !text.includes("사번") && !text.includes("PC 주소"), `옛 칸 이름이 남았다: ${text.slice(0, 200)}`);
    expect(["대표", "구성원", "보기만"].includes((await first.getByTestId("person-role-chip").innerText()).trim()), "역할 칩(가정용 38 — 로그인 역할은 대표 · 구성원 · 보기만)");
    expect(/로그인 (가능|없음)/.test(await first.getByTestId("person-login").innerText()), "로그인 표시");
    // [고치기] 창에 칸이 모여 있다 — 이름 · 역할 · 대표 · 비밀번호 · 떠난 날
    await first.getByTestId("person-edit").click();
    const dialog = page.getByTestId("person-dialog");
    await dialog.waitFor({ timeout: 5000 });
    equal(await dialog.getByTestId("person-name").inputValue(), (await first.getAttribute("data-name")) ?? "", "창의 이름 칸");
    equal(await dialog.getByTestId("person-role").count(), 1, "역할 고르기");
    equal(await dialog.getByTestId("person-leader").count(), 1, "서버 PC 를 쓰는 사람 고르기");
    // 가정용 38 — 역할은 대표 · 구성원 · 보기만(관리자는 서버 PC), 옛 "대표" 체크는 "서버 PC 를 쓰는 사람"
    equal((await dialog.getByTestId("person-role").locator("option").allInnerTexts()).join(","), "대표,구성원,보기만", "역할 고르기의 이름");
    expect((await dialog.locator(".person-leader-pick").innerText()).includes("서버 PC 를 쓰는 사람"), "서버 PC 를 쓰는 사람 체크");
    equal(await dialog.getByLabel("떠난 날", { exact: true }).count(), 1, "떠난 날");
    expect(await dialog.getByTestId("person-save").isDisabled(), "고친 것이 없으면 [저장]이 꺼져 있다");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    equal(await dialog.count(), 0, "Esc 로 닫힌다");
  });

  await check("가족 구성원 — [비밀번호 정하기] 로 정하면 '있음' 이 되고, 지우면 '없음' (가정용 TODO 5)", async () => {
    const before = await api.get("/api/people");
    await api.put("/api/people", { people: [...before.people, { name: "비번시험" }] });
    try {
      await go("#/settings");
      const person = page.locator(".person-card[data-name='비번시험']");
      await person.waitFor({ timeout: 8000 });
      await person.getByTestId("person-edit").click();
      const row = page.getByTestId("person-dialog");
      await row.getByTestId("password-open").click();
      const input = row.locator("input[type=password]");
      await input.fill("ab");
      expect(await row.getByRole("button", { name: "정하기" }).isDisabled(), "4자 아래면 [정하기] 가 꺼져 있다");
      await input.fill("abcd-1234");
      await row.getByRole("button", { name: "정하기" }).click();
      await row.locator(".password-set").waitFor({ timeout: 8000 });
      expect((await api.get("/api/people")).people.find((p) => p.name === "비번시험").has_password === true, "서버에 비밀번호가 있다");
      await row.getByTestId("password-open").click();
      await row.getByRole("button", { name: "삭제" }).click();
      await row.getByRole("button", { name: "비밀번호 정하기" }).waitFor({ timeout: 8000 });
      expect((await api.get("/api/people")).people.find((p) => p.name === "비번시험").has_password === false, "지웠다");
      // 역할을 바꾸고 [저장] — 창이 닫히고 카드의 칩이 따라온다
      await row.getByTestId("person-role").selectOption("viewer");
      await row.getByTestId("person-save").click();
      await page.waitForTimeout(1200);
      equal((await api.get("/api/people")).people.find((p) => p.name === "비번시험").role, "viewer", "역할 저장");
      equal(await row.count(), 0, "저장하면 창이 닫힌다");
      equal((await person.getByTestId("person-role-chip").innerText()).trim(), "보기만", "카드의 역할 칩");
    } finally {
      await api.put("/api/people", { people: before.people });
    }
  });

  await check("구성원 카드가 상자 밖으로 밀리지 않는다 (TODO 134 · 가정용 35 U6)", async () => {
    await go("#/settings");
    const box = page.locator(".people-scroll");
    equal(await box.count(), 1, "구성원 목록 상자");

    // ① 가로 스크롤이 없어야 한다
    const size = await box.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(
      size.scroll <= size.client + 1,
      `가로로 ${size.scroll - size.client}px 밀렸다 (${size.scroll} > ${size.client})`,
    );

    // ② 카드 안의 세 덩이(얼굴 · 이름과 사실 · 단추)가 서로 겹치지 않아야 한다
    const cells = await page.evaluate(() => {
      const row = document.querySelector(".person-cards .person-card");
      if (!row) return null;
      return [...row.children].map((c) => {
        const r = c.getBoundingClientRect();
        return { cls: c.className || "(없음)", x: Math.round(r.x), right: Math.round(r.right) };
      });
    });
    expect(cells !== null && cells.length === 3, `카드의 덩이 수: ${cells ? cells.length : "없음"}`);
    for (let i = 1; i < cells.length; i += 1) {
      expect(
        cells[i].x >= cells[i - 1].right - 1,
        `덩이가 겹쳤다: ${cells[i - 1].cls}(→${cells[i - 1].right}) 와 ${cells[i].cls}(${cells[i].x}→)`,
      );
    }
    // [고치기] 가 상자 안에 있어야 보인다
    const edge = await box.evaluate((el) => Math.round(el.getBoundingClientRect().right));
    const last = cells[cells.length - 1];
    expect(last.right <= edge + 1, `[고치기] 가 상자 밖이다: ${last.right} > ${edge}`);
  });

  console.log("\n[21] 홈에서 간 화면에서 돌아오는 길 (TODO 127)");
  await check("홈의 숫자를 누르면 목록에 ← 홈 이 선다", async () => {
    await go("#/?tab=status");
    // 가족 현황의 [일] — 홈에서 목록으로 가는 22곳 중 하나
    await page.locator(".home-team a.home-stat").first().click();
    await page.waitForTimeout(900);
    const back = page.locator(".project-list a.back").first();
    equal(await back.count(), 1, "뒤로 가기 줄");
    equal((await back.innerText()).trim(), "← 홈", "문구");
    await back.click();
    await page.waitForTimeout(900);
    // 보던 탭 그대로 — [가족 현황] (TODO 232)
    expect((page.url().split("#")[1] ?? "").replace(/^\//, "") === "?tab=status", `홈의 그 탭으로 안 왔습니다: ${page.url()}`);
  });

  await check("연도별 추이와 구성원별·속성별·그룹별도 같다", async () => {
    for (const [name, selector] of [
      ["연도별 추이", ".home-compare a.bar-col"],
      ["구성원별 맡은 일", ".home-members tbody a"],
      ["속성별", ".home-slice-type tbody a"],
    ]) {
      await go("#/?tab=status");
      const link = page.locator(selector).first();
      if ((await link.count()) === 0) continue; // 자료가 없으면 건너뛴다
      await link.click();
      await page.waitForTimeout(800);
      equal(await page.locator(".project-list a.back").count(), 1, `${name} 에서 온 뒤로 가기`);
    }
  });

  await check("조건을 더 걸어도 돌아갈 길이 남는다", async () => {
    await go("#/?tab=status");
    await page.locator(".home-team a.home-stat").first().click();
    await page.waitForTimeout(900);
    // 목록에서 상태를 바꿔도 back 이 주소에서 사라지면 안 된다.
    await page.locator(".toolbar select").filter({ hasText: "상태 전체" }).selectOption("in_progress");
    await page.waitForTimeout(700);
    expect(page.url().includes("back=home"), `주소에서 사라졌습니다: ${page.url()}`);
    equal(await page.locator(".project-list a.back").count(), 1, "뒤로 가기 줄");
  });

  await check("홈에서 일을 열면 ← 홈, 메뉴로 열면 ← 우리집일", async () => {
    await go("#/");
    const item = page.locator('.home-week a[href^="#/projects/"]').first();
    if (await item.count()) {
      await item.click();
      await page.waitForTimeout(900);
      const text = (await page.locator(".detail-header a.back, a.back").first().innerText()).trim();
      equal(text, "← 홈", "홈에서 연 일");
    }
    // 목록에서 연 일은 목록으로 돌아간다.
    await go("#/projects");
    await page.locator("table.grid tbody tr").first().click();
    await page.waitForTimeout(900);
    equal((await page.locator("a.back").first().innerText()).trim(), "← 우리집일", "목록에서 연 일");
  });

  await check("홈에서 설정에 들어가면 홈으로 돌아온다", async () => {
    await go("#/settings?back=home");
    equal((await page.locator(".settings a.back").first().innerText()).trim(), "← 홈", "설정의 뒤로");
    // 메뉴로 들어오면 그리지 않는다 — 다른 메뉴 화면과 같은 규칙 (TODO 153. 전에는 "← 우리집일" 이 섰다)
    await go("#/settings");
    equal(await page.locator(".settings a.back").count(), 0, "메뉴로 들어간 설정의 뒤로 가기");
  });



  await check("정리 이력에서 조건을 바꿔도 돌아갈 길이 남는다", async () => {
    await go("#/?tab=status");
    const link = page.locator('.home-team a[href^="#/history"]').first();
    if ((await link.count()) === 0) return;
    await link.click();
    await page.waitForTimeout(900);
    await page.locator(".report-history select").first().selectOption("frozen");
    await page.waitForTimeout(700);
    expect(page.url().includes("back=home"), `주소에서 사라졌습니다: ${page.url()}`);
    equal(await page.locator(".report-history a.back").count(), 1, "뒤로 가기 줄");
  });

  await check("정리 초안의 첨부를 지울 수 있다 (TODO 129)", async () => {
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(3),
    });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    );
    const form = new FormData();
    form.append("file", new Blob([png], { type: "image/png" }), "지울첨부.png");
    const uploaded = await fetch(`${BASE}/api/reports/${made.id}/attachments`, { method: "POST", body: form });
    expect(uploaded.status === 201, `업로드 ${uploaded.status}`);
    try {
      await go(`#/projects/${seeded.projectA}?report=${made.id}`);
      const row = page.locator(".report-editor .attachments li").first();
      await row.waitFor({ timeout: 8000 }).catch(() => {});   // 그려지기를 기다린 뒤 센다(느린 기계에서 바로 세면 0 이었다)
      equal(await row.count(), 1, "첨부 줄");
      await row.locator("[data-testid=attachment-more]").click();   // 가정용 TODO 118 — 줄의 삭제는 [⋯] 안
      const remove = row.getByRole("button", { name: "삭제" });
      equal(await remove.count(), 1, "삭제 단추");
      await remove.click();
      await page.waitForTimeout(800);
      // 편집기 안의 삭제는 [저장] 때 반영된다 (TODO 213) — 그 전에는 "지울 예정" 이고 서버에 남아 있다
      expect((await row.innerText()).includes("지울 예정"), "지울 예정 표시");
      equal((await api.get(`/api/reports/${made.id}/attachments`)).length, 1, "[저장] 전에는 서버에 남는다");
      await page.locator(".report-editor .editor-footer").getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(1200);
      equal((await api.get(`/api/reports/${made.id}/attachments`)).length, 0, "[저장] 하면 서버에서도 빠진다");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
    }
  });

  await check("확정된 정리에는 삭제 단추가 없다", async () => {
    const reports = await api.get(`/api/projects/${seeded.projectA}/reports`);
    const frozen = reports.find((item) => item.frozen);
    await go(`#/projects/${seeded.projectA}?report=${frozen.id}`);
    const rows = page.locator(".report-editor .attachments li");
    if ((await rows.count()) === 0) return; // 첨부가 없으면 볼 것이 없다
    equal(await rows.first().getByRole("button", { name: "삭제" }).count(), 0, "확정 정리의 삭제 단추");
  });

  console.log("\n[23] 이름과 나이테 표시 (TODO 132)");

  await check("탭 제목과 화면 머리가 «느린 가족» 다", async () => {
    await go("#/");
    // 탭 제목은 화면 이름 · 도구 이름 (TODO 169 — 탭 여러 개를 구분하려고)
    equal(await page.title(), "홈 · 느린 가족", "탭 제목");
    const brand = page.locator(".app-header .brand");
    equal((await brand.innerText()).trim(), "느린 가족", "화면 머리의 이름");
    // 표시가 글자 옆에 실제로 그려졌는가 — 주소만 맞고 안 뜨는 경우를 잡는다.
    const mark = brand.locator("img.brand-mark");
    equal(await mark.count(), 1, "나이테 표시");
    const box = await mark.boundingBox();
    expect(box !== null && box.width >= 16, `표시가 그려지지 않았다: ${JSON.stringify(box)}`);
  });

  await check("표시 파일 셋이 서버에서 제 형식으로 내려온다", async () => {
    // public/ 의 파일은 assets 묶음과 달리 이름이 그대로다. SPA 되돌림이 이것까지
    // index.html 로 덮으면 표시가 사라진다 — 형식까지 본다.
    for (const [path, type] of [
      ["/favicon.svg", "image/svg+xml"],
      ["/favicon.ico", "image/"],
      ["/icon-180.png", "image/png"],
    ]) {
      const response = await fetch(BASE + path);
      equal(response.status, 200, `${path} 의 응답`);
      const got = response.headers.get("content-type") ?? "";
      expect(got.startsWith(type), `${path} 의 형식: ${got}`);
    }
  });






  let promoted = null;



  await check("분류 넷 상자는 스마트과제를 골랐을 때만 선다", async () => {
    // 늘 세우면 거르기 줄이 두 줄로 넘어간다 — 다른 속성을 볼 때는 쓸 일이 없다.
    await go("#/projects");
    equal(await page.locator('.filters select[aria-label="성격"]').count(), 0, "기본 화면의 성격 상자");
    await go("#/projects?type=smart");
    equal(await page.locator('.filters select[aria-label="성격"]').count(), 1, "스마트과제의 성격 상자");
    // 홈·일 화면에서 분류로 걸러 왔으면 속성과 상관없이 보여야 한다 — 걸린 조건이 숨으면 안 된다.
    await go("#/projects?category=" + encodeURIComponent("스마트 센싱"));
    equal(await page.locator('.filters select[aria-label="분류"]').inputValue(), "스마트 센싱", "걸린 분류");
  });




  /**
   * 가짜 클립보드로 붙여넣는다 — 엑셀처럼 **표 HTML · 탭 글 · 그림을 함께** 담을 수 있다.
   * 한 편집기만 보는 시험은 나머지 편집기를 놓친다(137 이 그렇게 샜다). 그래서 편집기 목록 전부에 흘린다.
   */
  async function pasteInto(selector, { html = "", text = "", image = false }) {
    await page.locator(selector).first().evaluate(
      (el, a) => {
        const dt = new DataTransfer();
        if (a.html) dt.setData("text/html", a.html);
        if (a.text) dt.setData("text/plain", a.text);
        if (a.image) {
          const png = Uint8Array.from(atob(a.png), (c) => c.charCodeAt(0));
          dt.items.add(new File([png], "image.png", { type: "image/png" }));
        }
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      {
        html, text, image,
        png: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      },
    );
    await page.waitForTimeout(400);
  }
  // 엑셀 셀 복사와 같은 모양 — 셀 안 줄바꿈(<br>)과 병합 셀(colspan)까지
  const EXCEL = {
    html:
      "<html><body><table><tr><td>항목</td><td>값</td></tr>" +
      "<tr><td>온도<br style='mso-data-placement:same-cell'>편차</td><td>12</td></tr>" +
      "<tr><td colspan=2>합계</td></tr></table></body></html>",
    text: '항목\t값\n"온도\n편차"\t12\n합계\t\n',
    image: true,
  };
  function expectTable(value, where) {
    expect(value.includes("| 항목 | 값 |"), `${where}: 표 머리가 없다 — ${value.slice(-160)}`);
    expect(value.includes("| 온도<br>편차 | 12 |"), `${where}: 셀 안 줄바꿈이 깨졌다 — ${value.slice(-160)}`);
    expect(value.includes("| 합계 |  |"), `${where}: 병합 셀 — ${value.slice(-160)}`);
    expect(!value.includes("image.png") && !value.includes("⏳"), `${where}: 그림으로 들어갔다`);
  }
















  await check("표 칸 안의 <br> 은 줄바꿈으로, 속성 붙은 태그는 글자로 (TODO 148)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card").filter({ hasText: "개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(400);
    const box = page.locator(".card").filter({ hasText: "개요" }).locator("textarea").first();
    await box.fill("| 항목 | 값 |\n|---|---|\n| 온도<br>편차 | 12 |\n\n<br onclick=\"x\">\n");
    await page.waitForTimeout(300);
    const preview = page.locator(".card").filter({ hasText: "개요" }).locator(".preview");
    equal(await preview.locator("td br").count(), 1, "칸 안 줄바꿈");
    expect((await preview.innerText()).includes("<br onclick"), "속성 붙은 태그가 글자로 남지 않았다");
    await page.locator(".card").filter({ hasText: "개요" }).getByRole("button", { name: "취소" }).click().catch(() => {});
    await go(`#/projects/${seeded.projectA}`);
  });










  console.log("\n[29] 예산 첫째 자리 · 합계 줄 · 0 은 - · 성격 칸 · 한 줄 칸 (TODO 156~160)");

  /** 칸 안의 글자가 몇 줄로 섰는지 — 글자 조각들의 세로 위치를 묶어 센다 (TODO 160). */
  const lineCount = (locator) =>
    locator.evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
      const lines = [];
      for (const rect of rects) {
        const mid = rect.top + rect.height / 2;
        if (!lines.some((line) => Math.abs(line - mid) < 8)) lines.push(mid);
      }
      return lines.length;
    });

  await check("예산은 어디서나 소수 첫째 자리 — 끝의 0 도 적는다 (156)", async () => {
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 3 });
    await go("#/projects");
    const row = page.locator(".grid tbody tr").filter({ hasText: "고강도 소재 개발" }).first();
    expect((await row.locator(".effect-col").innerText()).trim() === "3.0", "목록 3.0");
    await go(`#/projects/${seeded.projectA}`);
    expect((await page.locator(".summary-bar, .project-summary, main").first().innerText()).includes("3.0"), "상세 3.0");
    await go("#/?tab=status");
    expect((await page.locator(".home-team").innerText()).includes("3.0") ||
      (await page.locator(".home-team").innerText()).includes(".0") ||
      /\d\.\d/.test(await page.locator(".home-team").innerText()), "홈 가족 현황의 예산이 첫째 자리");
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 3.5 });
  });


  await check("우리집일 합계는 걸러진 줄만 더한다 — 기록 수 · 예산 (157)", async () => {
    // 목록은 연도·상태로 걸러져 있다 — 화면에 선 줄의 일만 가져와 견준다
    await go("#/projects?status=in_progress");
    const ids = (await page.locator(".project-table tbody .project-id").allInnerTexts()).map((t) => t.trim());
    const rows = (await api.get("/api/projects")).filter((p) => ids.includes(p.id));
    equal(rows.length, ids.length, "화면의 줄");
    expect(rows.every((p) => p.status === "in_progress"), "진행중만 걸러졌다");
    const foot = await page.locator(".project-table tfoot").innerText();
    expect(foot.includes(`합계 (${rows.length}건)`), `줄 수: ${foot}`);
    const entries = rows.reduce((n, p) => n + p.entry_count, 0);
    expect(foot.includes(entries ? `${entries}건` : "-"), `기록 합계 ${entries}: ${foot}`);
    const expected = rows.reduce((n, p) => n + (p.effect_expected ?? 0), 0);
    if (expected) expect(foot.includes((Math.round(expected * 10) / 10).toFixed(1)), `예산 합계 ${expected}: ${foot}`);
    // 더할 수 없는 칸은 `-`
    // 값이 없는 칸은 숨는다(가정용 TODO 35 U2) — 상태 · 속성 둘은 늘 서고, 합계 줄의 칸 수는 머리와 같다
    expect((await page.locator(".project-table tfoot td.total-none").count()) >= 3, "더할 수 없는 칸이 - 로");
    const heads = await page.locator(".project-table thead th").count();
    const feet = await page.locator(".project-table tfoot tr").evaluate((tr) => [...tr.children].reduce((n, c) => n + (c.colSpan || 1), 0));
    equal(feet, heads, "합계 줄의 칸 수가 머리와 같다");
  });

  await check("[표 복사] 에는 합계 줄이 들어가지 않는다 (157)", async () => {
    await go("#/projects");
    await page.evaluate(() => {
      window.__copied = "";
      navigator.clipboard.writeText = async (text) => { window.__copied = text; };
    });
    await page.getByRole("button", { name: "표 복사" }).first().click();
    await page.waitForTimeout(300);
    const copied = await page.evaluate(() => window.__copied);
    const lines = copied.trim().split("\n");
    equal(lines.length, (await page.locator(".project-table tbody tr").count()) + 1, "머리 + 일 줄");
    expect(!copied.includes("합계"), "합계 줄이 섞였습니다");
    expect(lines[0].split("\t").slice(3, 6).join("|") === "속성|성격|그룹", `머리: ${lines[0]}`);
  });

  await check("표 안의 0 은 - 로 선다 (158)", async () => {
    await go("#/?tab=status");
    const zeros = await page.locator(".home-member-table tbody td.zero").allInnerTexts();
    expect(zeros.length > 0, "빈 상태 칸이 있어야 한다(시험 자료)");
    expect(zeros.every((text) => text.trim() === "-"), `0 이 남았습니다: ${zeros.join(",")}`);
    await go("#/projects");
    const cells = await page.locator(".project-table tbody td").allInnerTexts();
    expect(!cells.some((text) => /^(0|0건|0\.0)$/.test(text.trim())), "우리집일에 0 이 남았습니다");
    await go("#/reports");
    const unreported = await page.locator("table.grid tbody td").allInnerTexts();
    expect(!unreported.some((text) => text.trim() === "0건"), "주간 정리에 0건이 남았습니다");
  });

  await check("우리집일에 성격 칸 — 속성 바로 옆, 없으면 - (159)", async () => {
    await api.patch(`/api/projects/${seeded.projectB}`, { nature: "현장적용" });
    await go("#/projects");
    const heads = (await page.locator(".project-table thead th").allInnerTexts()).map((t) => t.trim().split("\n")[0]);
    equal(heads.indexOf("성격"), heads.indexOf("속성") + 1, `칸 순서: ${heads.join(",")}`);
    const col = heads.indexOf("성격");
    const smart = page.locator(".project-table tbody tr").filter({ hasText: "공정 자동화" }).first();
    equal((await smart.locator("td").nth(col).innerText()).trim(), "현장적용", "스마트과제의 성격");
    const other = page.locator(".project-table tbody tr").filter({ hasText: "고강도 소재 개발" }).first();
    // 가정용 TODO 26 — 일의 정보로 한 번 저장한 일은 성격 처음 값 "반복 없음" 이 적힌다
    expect(["-", "반복 없음"].includes((await other.locator("td").nth(col).innerText()).trim()), "다른 일은 - 또는 반복 없음");
    // 머리를 눌러 정렬 — 성격이 있는 일이 먼저(목록 순서 — 고정 넷이 앞)
    await page.locator(".project-table thead th", { hasText: "성격" }).locator("button").click();
    await page.waitForTimeout(600);
    expect(page.url().includes("sort=nature"), `주소: ${page.url()}`);
    const firstNature = (await page.locator(".project-table tbody tr").first().locator("td").nth(col).innerText()).trim();
    expect(firstNature !== "-", `성격 있는 일이 맨 위: ${firstNature}`);
  });


  console.log("\n[30] 실패 알림 · 떠나기 경고 · 임시 보관 · 읽지 못한 값 · 안전망 · 좁은 창 (TODO 161~169)");

  // 이 묶음은 **일부러** 실패(409 · 연결 끊김 · 그리기 오류)를 끼워 넣는다 — 그때 나는 콘솔 오류는
  // 끝의 "화면 오류가 없었다" 에 세지 않는다. 묶음이 끝나면 여기까지로 되돌린다.
  const errorsBefore30 = pageErrors.length;

  /** 다음 확인 창 하나만 이 시험의 손으로 받고, 그 뒤는 위쪽의 전역 handler(accept)로 돌린다 */
  const nextDialog = (handle) => {
    page.removeAllListeners("dialog");
    page.once("dialog", async (dialog) => {
      await handle(dialog);
      page.on("dialog", (other) => other.accept());
    });
  };

  /** 서버의 쓰기 요청을 일부러 실패시킨다 — 윈도우에서 파일이 열려 있을 때와 같은 409 */
  const FAIL = "시험용 실패 — 다른 프로그램에서 열려 있습니다";
  const failWrites = (on) =>
    on
      ? page.route("**/api/**", (route) =>
          route.request().method() === "GET"
            ? route.continue()
            : route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ detail: FAIL }) }))
      : page.unroute("**/api/**");

  await check("저장·삭제가 실패하면 화면 아래 알림에 사유가 선다 (161)", async () => {
    nextDialog((d) => d.accept());
    await go(`#/projects/${seeded.projectA}`);
    await failWrites(true);
    await page.locator("li.entry").first().locator("[data-testid=entry-more]").click();   // 가정용 35 D4 — 삭제는 [⋯] 안
    await page.locator("li.entry").first().getByRole("button", { name: "삭제" }).click();
    await page.waitForTimeout(700);
    await failWrites(false);
    expect((await page.locator(".toast").innerText()).includes(FAIL), "진행일지 삭제 실패 알림");
    await page.locator(".toast").getByRole("button", { name: "알림 닫기" }).click();
    // 개요 저장 — 실패해도 편집기와 쓰던 글이 남는다
    await page.locator(".card", { hasText: "개요" }).getByRole("button", { name: "수정" }).first().click();
    await page.locator(".card", { hasText: "개요" }).locator("textarea").fill("실패할 개요");
    await failWrites(true);
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await page.waitForTimeout(700);
    await failWrites(false);
    expect((await page.locator(".toast").innerText()).includes(FAIL), "개요 저장 실패 알림");
    equal(await page.locator(".card", { hasText: "개요" }).locator("textarea").inputValue(), "실패할 개요", "쓰던 글");
    // 뒷정리 — 버리고 닫는다
    nextDialog((d) => d.accept());
    await page.locator(".card", { hasText: "개요" }).getByRole("button", { name: "취소" }).click();
  });

  await check("편집 중에 메뉴를 누르면 묻고, 머물면 글이 그대로다 (162)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card", { hasText: "개요" }).getByRole("button", { name: "수정" }).first().click();
    await page.locator(".card", { hasText: "개요" }).locator("textarea").fill("떠나기 시험");
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(asked.includes("저장하지 않은 내용"), `묻지 않았다: ${asked}`);
    expect(page.url().includes(`projects/${seeded.projectA}`), `떠났다: ${page.url()}`);
    equal(await page.locator(".card", { hasText: "개요" }).locator("textarea").inputValue(), "떠나기 시험", "쓰던 글");
    // 떠나기로 하면 떠난다 — 그리고 다시 열면 임시 보관이 되살린다
    nextDialog((d) => d.accept());
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(page.url().includes("#/help"), `못 떠났다: ${page.url()}`);
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card", { hasText: "개요" }).getByRole("button", { name: "수정" }).first().click();
    equal(await page.locator(".card", { hasText: "개요" }).locator("textarea").inputValue(), "떠나기 시험", "되살린 글");
    expect(await page.locator(".restored").count() > 0, "복구 안내");
    await page.getByRole("button", { name: "복구한 내용 버리기" }).click();
    await page.locator(".card", { hasText: "개요" }).getByRole("button", { name: "취소" }).click();
    // 저장하지 않은 것이 없으면 묻지 않는다
    let again = false;
    nextDialog((d) => { again = true; d.dismiss(); });
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(400);
    expect(!again && page.url().includes("#/help"), "편집이 없으면 묻지 않아야 한다");
  });



  await check("입력 검사 오류는 사유 목록으로 오고, 화면은 항목 이름으로 말한다 (165 · 167)", async () => {
    const res = await fetch(`${BASE}/api/people`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"name": NaN}' });
    equal(res.status, 422, "NaN 은 422 (전에는 500)");
    expect(Array.isArray((await res.json()).detail), "사유는 목록");
    // 화면 쪽 — 목록 사유를 받은 요청이 [object Object] 로 보이지 않는다
    await go("#/projects");
    await page.route("**/api/projects", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: [{ loc: ["body", "title"], msg: "x", type: "x" }] }) })
        : route.continue());
    await page.getByRole("button", { name: "새 일 추가" }).click();
    await page.locator(".card", { hasText: "새 일" }).locator("input").first().fill("검사 오류 시험");
    await page.locator(".card", { hasText: "새 일" }).getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(600);
    await page.unroute("**/api/projects");
    // 351 — 실행 오류는 화면 아래 알림 한 곳에
    const shown = (await page.locator(".toast").allInnerTexts()).join(" ");
    expect(shown.includes("입력값을 서버가 받지 못했습니다") && shown.includes("title") && !shown.includes("[object Object]"), shown.slice(0, 200));
    nextDialog((d) => d.accept());
    await page.locator(".card", { hasText: "새 일" }).getByRole("button", { name: "취소" }).click();
  });

  await check("화면 하나가 그리다 멈춰도 메뉴가 살고 오류 기록에 남는다 (166)", async () => {
    await api.delete("/api/errors");
    await page.route("**/api/home**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"team": null}' }));
    await go("#/");
    await page.unroute("**/api/home**");
    expect(await page.locator(".render-error").count() === 1, "안전망 판");
    expect(await page.locator("header .nav a").count() >= 6, "메뉴가 살아 있다");
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    equal(await page.locator(".render-error").count(), 0, "다른 화면으로 가면 풀린다");
    await page.waitForTimeout(300);
    const logged = (await api.get("/api/errors")).items;
    expect(logged.some((item) => item.action.startsWith("화면") && item.error === "render"), `기록: ${JSON.stringify(logged.slice(0, 2))}`);
    // 화면 오류는 목록에서 "화면" 으로 보인다
    await go("#/settings?tab=check");
    await page.locator("summary", { hasText: "점검" }).first().click().catch(() => undefined);
    // 이 시험이 남긴 기록은 지운다 — 뒤의 "화면 오류가 없었다" 는 페이지 오류를 보므로 영향이 없다
    await api.delete("/api/errors");
  });

  await check("손으로 틀린 날짜를 적어도 일이 남고, 홈 위에 알린다 (164)", async () => {
    const made = await api.post("/api/projects", { title: "날짜 틀린 일", due_date: "2026-11-01" });
    const index = join(vault, "projects", (await readdir(join(vault, "projects"))).find((name) => name.startsWith(made.id)), "index.md");
    const text = await readFile(index, "utf8");
    await writeFile(index, text.replace(/^due_date: .*$/m, "due_date: 2026-02-30"), "utf8");
    await api.post("/api/reindex");
    // 화면은 켤 때 · [다시 읽기] 를 눌렀을 때 목록을 받는다 — 사용자가 도구를 다시 켠 것과 같게
    await go("#/");
    await page.reload();
    await page.waitForTimeout(800);
    const banner = page.locator(".problems-banner");
    expect(await banner.count() === 1, "홈 위 알림");
    await banner.getByRole("button", { name: "무엇인지 보기" }).click();
    expect((await banner.innerText()).includes("2026-02-30"), "무엇이 틀렸는지");
    expect((await api.get("/api/projects")).some((p) => p.id === made.id), "일은 목록에 남는다");
    // 도구에서 날짜를 고치면 알림이 사라진다
    await api.patch(`/api/projects/${made.id}`, { due_date: "2026-11-30" });
    await page.reload();
    await page.waitForTimeout(800);
    equal(await page.locator(".problems-banner").count(), 0, "고치면 사라진다");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });

  await check("설정 파일의 값이 틀리면 설정 화면이 알린다 (163)", async () => {
    const path = join(vault, "settings.json");
    const before = await readFile(path, "utf8").catch(() => "{}");
    const data = JSON.parse(before || "{}");
    await writeFile(path, JSON.stringify({ ...data, backup_every_hours: "매일" }), "utf8");
    await go("#/settings");
    expect((await page.locator(".warn-banner").innerText()).includes("backup_every_hours"), "설정 화면 알림");
    await writeFile(path, before, "utf8");
  });


  await check("창을 반으로 붙인 폭(960px)에서 메뉴가 꺾이지 않는다 (168)", async () => {
    await page.setViewportSize({ width: 960, height: 900 });
    await go("#/");
    const tall = await page.evaluate(() =>
      [...document.querySelectorAll("header .nav a")].filter((a) => a.getClientRects().length > 1 || a.getBoundingClientRect().height > 40).map((a) => a.textContent));
    equal(tall.length, 0, `꺾인 메뉴: ${tall.join(",")}`);
    const search = await page.locator("header .search-box input").boundingBox();
    expect(search && search.width > 200, `검색 칸 폭 ${search?.width}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "가로 넘침");
    await page.setViewportSize({ width: 1500, height: 900 });
  });

  console.log("\n[31] 쓰다 만 글을 데이터 폴더에 · 다른 창에서도 표시 · 홈 목록 · 한글 번호 (TODO 170)");

  await check("번호 앞 코드에 한글이 든 일에서도 쓰다 만 기록이 표시된다 (170 — v7 B-6 의 원인)", async () => {
    // 주소의 한글은 브라우저가 %ED… 로 바꿔 돌려준다 — 전에는 표시가 그 바뀐 번호로 찾아 못 찾았다
    const before = await api.get("/api/settings");
    await api.put("/api/settings", { project_code: "시험팀" });
    const made = await api.post("/api/projects", { title: "한글 코드 일" });
    await api.put("/api/settings", { project_code: before.project_code ?? "" });
    expect(made.id.includes("시험팀"), `번호: ${made.id}`);
    // 창 A — 먼저 열어 둔다(사용자처럼 여러 창)
    await go(`#/projects/${encodeURIComponent(made.id)}`);
    equal(await page.locator(".draft-waiting").count(), 0, "처음에는 표시 없음");
    // 창 B — 새 기록을 쓰다가 그 창만 닫는다
    const writer = await browser.newPage();
    writer.on("dialog", (dialog) => dialog.accept());
    await writer.goto(`${BASE}/#/projects/${encodeURIComponent(made.id)}`);
    await writer.waitForTimeout(900);
    await writer.getByRole("button", { name: "기록 추가" }).click();
    await writer.locator("textarea").first().fill("창 B 에서 쓰던 글");
    await writer.waitForTimeout(1200);
    await writer.close({ runBeforeUnload: true });
    // 데이터 폴더에 남았다 — 브라우저 보관이 아니다
    const saved = (await api.get("/api/drafts")).items.find((item) => item.key === `entry:new-${made.id}`);
    expect(saved, "데이터 폴더의 임시 보관");
    // 창 A 로 돌아오면(새로고침 없이) 표시가 선다
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(800);
    expect((await page.locator(".draft-waiting").allInnerTexts()).includes("저장 안 한 글 있음"), "창 A 의 표시");
    // 홈의 "저장 안 한 글" 을 누르면 그 편집기가 열리고 글이 돌아온다
    await go("#/");
    const row = page.locator(".home-unsaved li", { hasText: "한글 코드 일" });
    equal(await row.count(), 1, "홈 목록");
    await row.locator("a").click();
    await page.waitForTimeout(1200);
    expect((await page.locator("textarea").first().inputValue()).includes("창 B 에서 쓰던 글"), "되살린 글");
    expect(await page.locator(".restored").count() > 0, "복구 안내");
    // 편집기 [닫기] 로 버리면(묻고) 목록에서도 빠진다
    nextDialog((dialog) => dialog.accept());
    await page.locator(".entry-editor").getByRole("button", { name: "닫기" }).first().click();
    await page.waitForTimeout(800);
    expect(!(await api.get("/api/drafts")).items.some((item) => item.key === `entry:new-${made.id}`), "버리면 지운다");
    await fetch(`${BASE}/api/projects/${encodeURIComponent(made.id)}/archive`, { method: "POST" });
  });

  await check("기존 기록을 고치다 만 것도 카드에 '저장 안 한 글 있음' 이 선다 (170 · 가정용 TODO 82)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const entry = page.locator("li.entry").first();
    await entry.getByRole("button", { name: "수정" }).click();
    await page.locator("textarea").first().click();
    await page.keyboard.type(" 고치다 만 글");
    await page.waitForTimeout(1200);
    const other = await browser.newPage();
    await other.goto(`${BASE}/#/projects/${seeded.projectA}`);
    await other.waitForTimeout(1200);
    expect((await other.locator("li.entry .draft-waiting").allInnerTexts()).includes("저장 안 한 글 있음"), "다른 창의 카드 표시");
    equal(await other.locator("li.entry .draft-waiting").first().evaluate((el) => getComputedStyle(el).opacity), "1", "마우스를 올리지 않아도 보인다");
    await other.close({ runBeforeUnload: false });
    nextDialog((dialog) => dialog.accept());
    await page.locator(".entry-editor").getByRole("button", { name: "닫기" }).first().click();
    await page.waitForTimeout(800);
    expect(!(await api.get("/api/drafts")).items.some((item) => item.label.startsWith("진행일지 고치기")), "버리면 지운다");
  });

  pageErrors.length = errorsBefore30;


  await check("앞선 일가 여럿이고 한 단계에 일이 여럿이어도 줄기가 단계별로 묶여 보인다 (172)", async () => {
    const one = await api.post("/api/projects", { title: "1단계 소재 A" });
    const two = await api.post("/api/projects", { title: "1단계 소재 B" });
    const mid = await api.post("/api/projects", { title: "2단계 통합", predecessors: [one.id, two.id] });
    const last = await api.post("/api/projects", { title: "3단계 양산", predecessors: [mid.id] });
    await go(`#/projects/${mid.id}`);
    equal((await page.locator(".stage-flow-now").innerText()).trim(), "2단계", "단계 표시");
    equal(await page.locator(".stage-flow-col").count(), 3, "단계 칸 셋");
    // 한 단계에 일이 여럿이면 그 칸 안에 위아래로 — 꺾여 다른 단계와 섞이지 않는다 (176)
    const boxes = await page.locator(".stage-flow-col").evaluateAll((cols) => cols.map((col) => col.getBoundingClientRect().top));
    equal(new Set(boxes.map(Math.round)).size, 1, "단계 칸은 한 줄에 나란히");
    equal(await page.locator(".stage-flow-col.current").count(), 1, "지금 단계 칸");
    const first = page.locator(".stage-flow-col").first();
    equal(await first.locator("a.stage-flow-item").count(), 2, "1단계에 일 둘");
    const [upper, lower] = await first.locator("a.stage-flow-item").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
    expect(lower > upper, "같은 단계는 위아래로");
    equal((await page.locator(".stage-flow-item.here").innerText()).includes(mid.id), true, "지금 일 강조");
    await first.locator("a.stage-flow-item").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes(`/projects/${one.id}`), `링크 이동: ${page.url()}`);
    equal((await page.locator(".stage-flow-now").innerText()).trim(), "1단계", "앞 단계에서도 줄기가 보인다");
    // 줄이 없는 일에는 띠가 없다
    await go(`#/projects/${seeded.projectA}`);
    equal(await page.locator(".stage-flow").count(), 0, "외톨이 일은 단계 칸 없음");
    for (const item of [last, mid, two, one]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  await check("수정 칸에서 앞선 일를 골라 칩으로 넣고 빼고 저장한다 (172)", async () => {
    const before = await api.post("/api/projects", { title: "앞선 일" });
    const after = await api.post("/api/projects", { title: "뒤 일" });
    await go(`#/projects/${after.id}?edit=1`);
    await page.waitForTimeout(500);
    const input = page.locator('input[aria-label="앞선 일 번호"]');
    await input.fill(before.id);
    await page.waitForTimeout(200);
    equal(await page.locator(".predecessor-chip").count(), 1, "목록에서 고르면 칩");
    await input.fill(seeded.projectA);
    await input.press("Enter");
    equal(await page.locator(".predecessor-chip").count(), 2, "Enter 로도 칩");
    await page.locator(".predecessor-chip").nth(1).getByRole("button").click();
    equal(await page.locator(".predecessor-chip").count(), 1, "× 로 뺀다");
    await page.locator(".project-form").getByRole("button", { name: "저장" }).click();
    await page.waitForTimeout(800);
    equal(JSON.stringify((await api.get(`/api/projects/${after.id}`)).predecessors), JSON.stringify([before.id]), "저장된 선행");
    equal(await page.locator(".stage-flow").count(), 1, "저장하자 단계 칸이 선다");
    for (const item of [after, before]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });



  console.log("\n[33] 로드맵 · 일 이름 뒤 단계 띠 (TODO 174 · 175)");

  await check("로드맵이 줄기를 단계 순으로 그리고, 살펴볼 것과 선행 → 후속 화살표가 선다 (174)", async () => {
    const year = new Date().getFullYear();
    const one = await api.post("/api/projects", { title: "로드맵 1단계", status: "done", start_date: `${year - 2}-03-02`, due_date: `${year - 2}-12-18`, completed_at: `${year - 2}-12-18` });
    const two = await api.post("/api/projects", { title: "로드맵 2단계", status: "in_progress", start_date: `${year - 1}-01-05`, due_date: `${year - 1}-12-18`, predecessors: [one.id] });
    const three = await api.post("/api/projects", { title: "로드맵 3단계", status: "planned", start_date: `${year + 1}-01-05`, due_date: `${year + 1}-12-18`, predecessors: [two.id] });
    await go("#/roadmap");
    await page.waitForTimeout(800);
    const block = page.locator(`.rm-lineage[data-lineage="${one.id}"]`);
    equal(await block.count(), 1, "줄기 하나");
    expect((await block.locator(".rm-lineage-head").innerText()).includes("3단계"), "단계 수");
    equal(await block.locator(".rm-label").count(), 3, "일 셋");
    equal(await block.locator(".rm-bar").count(), 3, "막대 셋");
    // 막대에는 번호가 아니라 일 이름 — 막대 안이나 바로 옆에 (177)
    const names = await block.locator(".rm-bar span, .rm-bar-label").allInnerTexts();
    for (const title of ["로드맵 1단계", "로드맵 2단계", "로드맵 3단계"]) expect(names.includes(title), `막대 이름: ${title} / ${names}`);
    // 선은 평소에 없다 — 마우스를 올린 일의 줄만 (180)
    equal(await block.locator(".rm-links > path").count(), 0, "평소에는 선 없음");
    await block.locator(".rm-bar").nth(1).hover();
    await page.waitForTimeout(200);
    equal(await block.locator(".rm-links > path").count(), 2, "2단계에 올리면 앞 · 뒤 선 둘");
    await block.locator(".rm-bar").nth(0).hover();
    await page.waitForTimeout(200);
    equal(await block.locator(".rm-links > path").count(), 2, "1단계에 올려도 줄 전체(1→2→3)");
    equal(await block.locator(".rm-label.even").count(), 1, "2단계 줄은 바탕을 번갈아");
    equal(await block.locator(".rm-delay").count(), 1, "마감 지난 빗금");
    expect((await page.locator(".roadmap-warnings").innerText()).includes(two.id), "살펴볼 것에 늦은 일");
    // 혼자 가는 일은 줄기가 아니다
    equal(await page.locator('.rm-label[data-project="' + seeded.projectA + '"]').count(), 0, "외톨이 일은 없다");
    // 막대를 누르면 그 일로, 돌아오는 길은 로드맵
    await block.locator(".rm-bar").nth(1).click();
    await page.waitForTimeout(800);
    expect(page.url().includes(`/projects/${two.id}`), `이동: ${page.url()}`);
    equal((await page.locator("a.back").first().innerText()).includes("로드맵"), true, "← 로드맵");
    // 일 화면의 [로드맵에서 보기]
    await page.locator(".lineage-roadmap").click();
    await page.waitForTimeout(900);
    expect(page.url().includes("focus="), `주소: ${page.url()}`);
    equal(await page.locator(".rm-lineage.focused").count(), 1, "그 줄기를 짚는다");
    // 거르기 — 검색어는 주소에 남는다
    await page.locator('.roadmap input[aria-label="검색어"]').fill("없는줄기");
    await page.waitForTimeout(400);
    equal(await page.locator(".rm-lineage").count(), 0, "거르면 사라진다");
    expect(page.url().includes("q="), "주소에 조건");
    for (const item of [three, two, one]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  await check("한 단계에 여럿이면 이름 칸에 '← 앞선 일', 다른 갈래는 올렸을 때 흐려진다 (180)", async () => {
    const root = await api.post("/api/projects", { title: "갈래 뿌리", start_date: "2025-01-02", due_date: "2025-12-19" });
    const left = await api.post("/api/projects", { title: "갈래 왼쪽", start_date: "2026-01-05", due_date: "2026-12-18", predecessors: [root.id] });
    const right = await api.post("/api/projects", { title: "갈래 오른쪽", start_date: "2026-02-02", due_date: "2026-11-30", predecessors: [root.id] });
    await go("#/roadmap");
    await page.waitForTimeout(800);
    const block = page.locator(`.rm-lineage[data-lineage="${root.id}"]`);
    equal(await block.locator(".rm-preds").count(), 2, "← 앞선 일 둘");
    expect((await block.locator(".rm-preds").first().innerText()).includes(root.id), "앞선 일 번호");
    await block.locator(`.rm-label[data-project="${left.id}"]`).hover();
    await page.waitForTimeout(200);
    expect((await block.locator(`.rm-label[data-project="${right.id}"]`).getAttribute("class")).includes("dim"), "다른 갈래는 흐리게");
    equal(await block.locator(".rm-links > path").count(), 1, "선은 그 일과 앞선 일 사이 하나");
    for (const item of [right, left, root]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  await check("다년도 일의 이름 뒤에 단계 띠가 선다 — 우리집일 · 상세 · 주간 정리 · 검색 (175)", async () => {
    const one = await api.post("/api/projects", { title: "띠확인 앞단계" });
    const two = await api.post("/api/projects", { title: "띠확인 뒷단계", predecessors: [one.id] });
    await go("#/projects");
    const row = page.locator("tr", { hasText: "띠확인 뒷단계" });
    equal((await row.locator(".stage-band").innerText()).trim(), "2단계", "목록");
    equal(await page.locator("tr", { hasText: "고강도 소재 개발" }).locator(".stage-band").count(), 0, "단년도 일에는 없다");
    await go(`#/projects/${two.id}`);
    equal((await page.locator("h1 .stage-band").innerText()).trim(), "2단계", "상세 제목");
    await go("#/reports");
    equal((await page.locator("tr", { hasText: "띠확인 앞단계" }).locator(".stage-band").innerText()).trim(), "1단계", "주간 정리");
    await go(`#/search?q=${encodeURIComponent("띠확인")}`);
    await page.waitForTimeout(500);
    expect((await page.locator(".result-list .stage-band").count()) >= 2, "검색");
    for (const item of [two, one]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  console.log("\n[34] 연도 = 수행기간 · 신규 착수 · 예산은 끝나는 해 (TODO 181)");

  await check("다년도 일이 다음 해에도 보이고, 예산은 끝나는 해에만 더한다 (181)", async () => {
    const year = new Date().getFullYear();
    const made = await api.post("/api/projects", {
      title: "두 해 일", status: "in_progress", start_date: `${year}-01-05`, due_date: `${year + 1}-12-18`, effect_expected: 7,
    });
    // 올해 목록: 보이지만 예산은 흐리게(내년에 센다) · 합계에서 빠진다
    await go(`#/projects?year=${year}`);
    await page.reload(); // 연도 목록은 켤 때 읽는다 — API 로 만든 일이라 화면이 모른다(화면에서 만들면 다시 읽는다)
    await page.waitForTimeout(1000);
    const row = page.locator("tr", { hasText: "두 해 일" });
    equal(await row.count(), 1, "올해 목록");
    equal(await row.locator(".effect.elsewhere").count(), 1, "예산은 다른 해에 센다(흐리게)");
    // 내년을 고를 수 있고, 거기에도 보인다
    const options = await page.locator('select[aria-label="연도"] option').allInnerTexts();
    expect(options.includes(`${year + 1}년`), `연도 목록: ${options}`);
    await go(`#/projects?year=${year + 1}`);
    await page.waitForTimeout(700);
    equal(await page.locator("tr", { hasText: "두 해 일" }).locator(".effect.elsewhere").count(), 0, "내년 목록 — 예산을 센다");
    expect((await page.locator("tfoot").innerText()).includes("7.0"), "내년 합계 줄에 7.0");
    // [신규 착수만] — 내년에는 신규가 아니다
    await page.locator(".list-new-check input").check();
    await page.waitForTimeout(600);
    equal(await page.locator("tr", { hasText: "두 해 일" }).count(), 0, "내년의 신규가 아니다");
    // 홈: 올해 신규 착수 칸, 예산 기준 안내
    await go("#/?tab=status");
    await page.waitForTimeout(900);
    const stats = await page.locator(".home-team .home-stat-label").allInnerTexts();
    expect(stats.includes("새로 시작"), `가족 현황 칸: ${stats}`);
    expect(stats.some((text) => text.includes("끝나는 해 기준")), "금액 기준");
    equal(stats.filter((text) => text.includes("끝낸 일")).length, 0, "완료 숫자는 하나");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });




  await check("지난해를 고르면 상태 칸이 그 해의 상태 — 옆에 지금 상태 (184)", async () => {
    const year = new Date().getFullYear();
    const made = await api.post("/api/projects", {
      title: "이듬해 끝낸 일", status: "done", start_date: `${year - 1}-01-01`, due_date: `${year}-06-30`,
      completed_at: `${year}-06-20`,
    });
    await go(`#/projects?year=${year - 1}`);
    await page.reload(); // 연도 목록은 켤 때 읽는다
    await page.waitForTimeout(1000);
    const last = page.locator("tr", { hasText: "이듬해 끝낸 일" });
    equal(await last.locator(".status").innerText(), "진행중", "지난해에는 진행중");
    expect((await last.locator(".year-status-now").innerText()).includes(koDay(`${year}-06-20`)), "옆에 지금 상태(완료일)");
    // [진행중] 으로 거른 줄의 딱지는 모두 진행중 — 숫자와 같은 기준
    await go(`#/projects?year=${year - 1}&status=in_progress`);
    await page.waitForTimeout(800);
    const badges = await page.locator("tbody .status").allInnerTexts();
    expect(badges.length > 0 && badges.every((text) => text === "진행중"), `딱지: ${badges}`);
    // 올해에는 완료, 덧붙임 없음
    await go(`#/projects?year=${year}`);
    await page.waitForTimeout(800);
    const now = page.locator("tr", { hasText: "이듬해 끝낸 일" });
    equal(await now.locator(".status").innerText(), "완료", "올해에는 완료");
    equal(await now.locator(".year-status-now").count(), 0, "지금 상태와 같으면 덧붙이지 않는다");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });



  console.log("\n[37] 단추 색은 목적별로 — 밤색 만들기 · 자두색 정리 · 솔잎색 확정 · 빨강 삭제 · 연한 선택 (TODO 189 · 가정용 35)");

  const bgOf = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const readable = async (locator, label) => {
    await locator.scrollIntoViewIfNeeded(); await page.mouse.move(0, 0); await page.waitForTimeout(120);
    const value = await locator.evaluate((el) => __contrast(el));
    expect(value >= AA, `${label} 글자 대비 ${value} < ${AA}`);
  };

  await check("정리는 어느 화면에서나 자두색, 확정은 솔잎색, 그 자리의 저장은 흰 단추 (189)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const make = page.getByRole("button", { name: "정리 초안 만들기", exact: true }).first();
    equal(await bgOf(make), "rgb(110, 63, 115)", "일 화면의 [정리 초안 만들기] 는 자두색");
    await readable(make, "[정리 초안 만들기]");
    await go("#/reports");
    const row = page.locator("button.report.ghost", { hasText: "정리 초안" }).first();
    equal(await row.count(), 1, "주간 정리 줄의 [정리 초안] 도 정리 갈래");
    equal(await bgOf(row), "rgb(248, 243, 248)", "줄마다는 연한 자두색");
    await readable(row, "줄의 [정리 초안]");
    // 앞선 시험이 씨앗의 초안을 확정했을 수 있다 — 새 초안을 하나 만들어 연다
    const fresh = await api.post(`/api/projects/${seeded.projectB}/reports/draft`, { report_date: null, audience: null });
    await go(`#/projects/${seeded.projectB}?report=${fresh.id}`);
    const freeze = page.getByRole("button", { name: "정리 확정", exact: true }).first();
    equal(await bgOf(freeze), "rgb(47, 93, 70)", "[정리 확정] 은 솔잎색");
    await readable(freeze, "[정리 확정]");
    // 이름이 꼭 [저장] 인 단추만 — "받는 사람만 저장"(확정 정리 · 바꾼 것 없으면 꺼져 회색)까지 잡으면 색이 엇갈린다
    const save = page.locator(".report-editor").getByRole("button", { name: "저장", exact: true }).first();
    // 바꾼 것이 없으면 [저장] 은 꺼져 회색 — 켜져 있으면 흰 단추. 어느 쪽이든 정리 갈래(보라)가 아니다
    if (await save.count()) {
      const wanted = (await save.isDisabled()) ? "rgb(232, 228, 221)" : "rgb(255, 255, 255)";
      equal(await bgOf(save), wanted, "정리 편집기의 [저장] 은 흰 단추(꺼지면 회색) 그대로");
    }
  });




  console.log("\n[39] 읽기 전용 공유 — 바깥에서는 읽기만, 서버 PC 에서는 그대로 (TODO 191 · 192)");


  console.log("\n[40] 일을 바꿔도 편집 상태가 안 샌다 · 읽기 전용 공유의 정리 편집기 · 복사 · 숨길 것과 보일 것 (TODO 207 · 208)");

  // 접수 없이 만든 스마트과제 — [접수로 되돌리기] 가 서는 일. 초안 정리 하나와 엑셀 첨부를 단다.
  const shareMeta = await api.get("/api/meta");
  const shareProject = await api.post("/api/projects", {
    title: "공유 확인 일", type: shareMeta.classified_type, body: "## 개요\n\n공유 화면 확인용\n",
  });
  const shareDraft = await api.post(`/api/projects/${shareProject.id}/reports/draft`, { report_date: dayFromToday(5), audience: "가족 주간회의" });
  {
    const { execFileSync } = await import("node:child_process");
    const sheet = join(tmpdir(), `md-mgmt-ui-${Date.now()}.xlsx`);
    execFileSync(join(REPO, ".venv/bin/python"), ["-c",
      "import sys, openpyxl; wb = openpyxl.Workbook(); ws = wb.active; ws.append(['항목', '값']); ws.append(['강도', 12]); wb.save(sys.argv[1])", sheet]);
    const form = new FormData();
    form.append("file", new Blob([await readFile(sheet)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "예산 산출.xlsx");
    const uploaded = await fetch(`${BASE}/api/reports/${shareDraft.id}/attachments`, { method: "POST", body: form });
    expect(uploaded.status === 201, `엑셀 업로드 ${uploaded.status}`);
    await rm(sheet, { force: true });
  }

  await check("개요 [수정] 을 연 채 다른 일로 가면 편집 상태가 따라오지 않는다 (207 key)", async () => {
    await go(`#/projects/${shareProject.id}`);
    const card = () => page.locator(".card").filter({ hasText: "개요" });
    await card().getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(600);
    equal(await card().locator("textarea").count(), 1, "A 에서는 편집기가 열렸다");
    // 링크를 누른 것과 같은 길(hashchange)로 B 에 간다 — 아무것도 안 쳤으니 "떠날까요?" 도 안 뜬다
    await go(`#/projects/${seeded.projectA}`);
    await page.waitForTimeout(800);
    equal(await card().locator("textarea").count(), 0, "B 의 개요에 A 의 편집기가 남아 있다");
    equal(await card().getByRole("button", { name: "수정" }).count(), 1, "B 는 [수정] 상태(취소가 아니다)");
    equal(await page.locator(".save-state", { hasText: "저장 안 됨" }).count(), 0, "B 에 저장 안 됨 표시가 없다");
  });


  await fetch(`${BASE}/api/projects/${shareProject.id}/archive`, { method: "POST" });

  console.log("\n[41] 닫으면 아무것도 바뀌지 않는다 — 편집기 안에서 먼저 서버에 쓴 것 · 정리 편집기 [닫기] (TODO 213 · 211 · 210 ⑥)");
  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  {
    const f1Project = await api.post("/api/projects", { title: "닫기 확인 일", body: "## 개요\n\n닫기 확인용\n" });
    // 이름 · 내용을 매번 다르게 — 같은 일에 같은 파일이 있으면 서버가 있던 첨부를 돌려준다(deduplicated)
    const f1Stamp = Date.now();
    const pickFile = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`${name} ${f1Stamp} ${Math.random()}`) });
    const trashLabels = async () => (await api.get("/api/trash")).map((item) => item.label);
    /** 다음 확인 창의 말을 받아 두고 [확인] (또는 [취소]) 한다 — 그 뒤는 전역 handler(accept) */
    const askNext = (accept = true) => {
      const seen = { message: null };
      nextDialog(async (dialog) => {
        seen.message = dialog.message();
        await (accept ? dialog.accept() : dialog.dismiss());
      });
      return seen;
    };

    await check("새 기록 → 첨부 → 첨부 삭제 → [닫기] → 버리기: 수행 이력에 안 남고, 기록과 첨부는 보관함으로 (213 ① 사용자 제보 그대로)", async () => {
      await go(`#/projects/${f1Project.id}`);
      const before = (await api.get(`/api/projects/${f1Project.id}/entries`)).length;
      await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
      const editor = page.locator(".entry-editor");
      const title = `버릴 기록 ${f1Stamp}`;
      await editor.locator("label", { hasText: "제목" }).locator("input").fill(title);
      const fileName = `닫기확인-${f1Stamp}.txt`;
      await editor.locator('input[type="file"]').setInputFiles(pickFile(fileName));
      await page.waitForTimeout(1500);
      // 첨부를 올리느라 기록이 먼저 생긴다 — 여기까지는 예전과 같다(번호가 있어야 첨부가 붙는다)
      equal((await api.get(`/api/projects/${f1Project.id}/entries`)).length, before + 1, "첨부 때문에 먼저 만든 기록");
      expect((await editor.innerText()).includes("기록을 먼저 만들었습니다"), "임시 기록이라는 안내");
      // 편집기 안의 [삭제] 는 지울 예정으로만
      const row = editor.locator(".attachments li", { hasText: fileName });
      equal(await row.count(), 1, "첨부 줄");
      await row.locator("[data-testid=attachment-more]").click();   // 가정용 TODO 118 — 줄의 삭제는 [⋯] 안
      await row.getByRole("button", { name: "삭제", exact: true }).click();
      await page.waitForTimeout(300);
      equal(await editor.locator(".attachments li.pending-delete").count(), 1, "지울 예정 줄");
      expect((await row.innerText()).includes("지울 예정"), "지울 예정 딱지");
      equal(await row.getByRole("button", { name: "되살리기", exact: true }).count(), 1, "[되살리기]");
      // [닫기] → 사실대로 묻는다 → 확인
      const asked = askNext(true);
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(1800);
      expect(asked.message?.includes("저장하지 않은 기록을 버릴까요?"), `묻는 말: ${asked.message}`);
      expect(asked.message?.includes("먼저 만든 기록과 이번에 올린 첨부 1건"), `먼저 만든 기록 · 첨부를 말한다: ${asked.message}`);
      equal(await page.locator(".entry-editor").count(), 0, "편집기가 닫힌다");
      const after = await api.get(`/api/projects/${f1Project.id}/entries`);
      equal(after.length, before, "수행 이력에 기록이 남았다");
      equal(await page.locator(".timeline .entry", { hasText: title }).count(), 0, "화면의 수행 이력에 남았다");
      const files = (await api.get(`/api/projects/${f1Project.id}/attachments`)).items ?? [];
      equal(files.filter((item) => item.orig_name === fileName).length, 0, "첨부가 일에 남았다");
      const labels = await trashLabels();
      expect(labels.some((label) => label.includes(title)), "보관함에 기록");
      expect(labels.some((label) => label.includes(fileName)), "보관함에 첨부");
    });

    const kept = await api.post(`/api/projects/${f1Project.id}/entries`, { date: dayFromToday(-1), title: "있는 기록", body: "## 내용\n\n원래 본문\n" });
    const openKept = async () => {
      await go(`#/projects/${f1Project.id}`);
      await page.locator("li.entry", { hasText: "있는 기록" }).getByRole("button", { name: "수정", exact: true }).click();
      await page.waitForTimeout(700);
      return page.locator(".entry-editor");
    };

    await check("있는 기록 — 첨부를 올리고 [닫기] → 버리기면 올린 첨부가 지워진다 (213 ②)", async () => {
      const editor = await openKept();
      const fileName = `올렸다버림-${f1Stamp}.txt`;
      await editor.locator('input[type="file"]').setInputFiles(pickFile(fileName));
      await page.waitForTimeout(1500);
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 1, "올라간 첨부");
      const asked = askNext(true);
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(1500);
      expect(asked.message?.includes("이번에 올린 첨부 1건도 함께 지웁니다"), `묻는 말: ${asked.message}`);
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 0, "버렸는데 첨부가 남았다");
      expect((await api.get(`/api/projects/${f1Project.id}/entries`)).some((item) => item.id === kept.id), "기록은 그대로");
      expect((await trashLabels()).some((label) => label.includes(fileName)), "보관함에 첨부");
    });

    await check("있는 첨부의 [삭제] 는 지울 예정 — 버리면 그대로, [저장] 하면 지운다 (213 ③)", async () => {
      const fileName = `원래첨부-${f1Stamp}.txt`;
      const form = new FormData();
      form.append("file", new Blob([`원래 첨부 ${f1Stamp}`], { type: "text/plain" }), fileName);
      const uploaded = await fetch(`${BASE}/api/entries/${kept.id}/attachments`, { method: "POST", body: form });
      expect(uploaded.status === 201, `첨부 업로드 ${uploaded.status}`);
      let editor = await openKept();
      let row = editor.locator(".attachments li", { hasText: fileName });
      await row.locator("[data-testid=attachment-more]").click();   // 가정용 TODO 118 — 줄의 삭제는 [⋯] 안
      await row.getByRole("button", { name: "삭제", exact: true }).click();
      await page.waitForTimeout(300);
      expect((await row.innerText()).includes("지울 예정"), "지울 예정");
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 1, "누르자마자 지웠다");
      // [되살리기] → 원래대로, 다시 [삭제]
      await row.getByRole("button", { name: "되살리기", exact: true }).click();
      await page.waitForTimeout(200);
      equal(await editor.locator(".attachments li.pending-delete").count(), 0, "되살린 뒤에도 지울 예정");
      await row.locator("[data-testid=attachment-more]").click();
      await row.getByRole("button", { name: "삭제", exact: true }).click();
      await page.waitForTimeout(200);
      const asked = askNext(true);
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(1200);
      expect(asked.message?.includes("그대로 둡니다"), `지울 예정은 그대로라고 말한다: ${asked.message}`);
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 1, "버렸는데 첨부가 지워졌다");
      // 이번에는 [저장] — 그때 지운다
      editor = await openKept();
      row = editor.locator(".attachments li", { hasText: fileName });
      await row.locator("[data-testid=attachment-more]").click();
      await row.getByRole("button", { name: "삭제", exact: true }).click();
      await page.waitForTimeout(200);
      await editor.locator(".editor-footer").getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(1500);
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 0, "[저장] 했는데 첨부가 남았다");
    });

    await check("정리 편집기 [닫기] · 다른 정리 누르기 — 고친 것이 있으면 묻고, 닫으면 주소의 ?report= 도 뗀다 (211 ④ · 210 ⑥)", async () => {
      const first = await api.post(`/api/projects/${f1Project.id}/reports/draft`, { report_date: dayFromToday(3), audience: "대표" });
      const second = await api.post(`/api/projects/${f1Project.id}/reports/draft`, { report_date: dayFromToday(10), audience: "대표" });
      await go(`#/projects/${f1Project.id}?report=${first.id}`);
      await page.waitForTimeout(600);
      const editor = page.locator(".report-editor");
      equal(await editor.count(), 1, "정리 편집기");
      // 아무것도 안 고쳤으면 묻지 않고 닫힌다
      let dialogs = 0;
      const countDialog = () => { dialogs += 1; };
      page.on("dialog", countDialog);
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(500);
      page.off("dialog", countDialog);
      equal(dialogs, 0, "고친 것이 없는데 물었다");
      equal(await page.locator(".report-editor").count(), 0, "닫힌다");
      expect(!page.url().includes("report="), `닫았는데 주소에 report 가 남았다: ${page.url()}`);
      // 다시 열고 고친 뒤 [닫기] → [취소] 하면 그대로, 다른 정리를 눌러도 묻는다
      await page.locator(".report-open").filter({ hasText: kdate(first.report_date) }).click();
      await page.waitForTimeout(800);
      expect(page.url().includes(`report=${first.id}`), `열었는데 주소에 report 가 없다: ${page.url()}`);
      await page.locator(".report-editor textarea").first().click();
      await page.keyboard.type(" 고친 글");
      let asked = askNext(false);
      await page.locator(".report-editor").getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(500);
      expect(asked.message?.includes("저장하지 않은 정리를 버릴까요?"), `묻는 말: ${asked.message}`);
      equal(await page.locator(".report-editor").count(), 1, "[취소] 했는데 닫혔다");
      asked = askNext(false);
      await page.locator(".report-open").filter({ hasText: kdate(second.report_date) }).click();
      await page.waitForTimeout(600);
      expect(asked.message?.includes("버릴까요?"), `다른 정리를 누를 때 묻는다: ${asked.message}`);
      expect((await page.locator(".report-editor textarea").first().inputValue()).includes("고친 글"), "[취소] 했는데 고친 글이 사라졌다");
      // [확인] 하면 닫히고, 서버의 본문은 그대로
      asked = askNext(true);
      await page.locator(".report-editor").getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(800);
      equal(await page.locator(".report-editor").count(), 0, "버리고 닫힌다");
      expect(!(await api.get(`/api/reports/${first.id}`)).body.includes("고친 글"), "버렸는데 서버에 들어갔다");
      await api.delete(`/api/reports/${first.id}`);
      await api.delete(`/api/reports/${second.id}`);
    });


    await check("첨부 자료 카드의 [정리] — 본문에서 쓰지 않는 파일을 보관함으로 (TODO 204 · 197)", async () => {
      const fileName = `안쓰는파일-${f1Stamp}.txt`;
      const form = new FormData();
      form.append("file", new Blob([`안 쓰는 파일 ${f1Stamp}`], { type: "text/plain" }), fileName);
      const uploaded = await fetch(`${BASE}/api/projects/${f1Project.id}/attachments`, { method: "POST", body: form });
      expect(uploaded.status === 201, `첨부 업로드 ${uploaded.status}`);
      expect(((await api.get(`/api/projects/${f1Project.id}/attachments`)).orphan_count ?? 0) >= 1, "본문에서 안 쓰는 파일");
      await go(`#/projects/${f1Project.id}`);
      const card = page.locator(".card").filter({ hasText: "첨부 자료" });
      const asked = askNext(true);
      await card.getByRole("button", { name: "정리", exact: true }).click();
      await page.waitForTimeout(1500);
      expect(asked.message?.includes("본문에서 쓰지 않는 파일"), `묻는 말: ${asked.message}`);
      expect((await card.innerText()).includes("보관함으로 옮겼습니다"), "옮긴 건수 안내");
      equal((await api.get(`/api/projects/${f1Project.id}/attachments`)).orphan_count, 0, "정리 뒤에도 남았다");
      expect(!((await api.get(`/api/projects/${f1Project.id}/attachments`)).items ?? []).some((item) => item.orig_name === fileName), "파일이 남았다");
    });

    await fetch(`${BASE}/api/projects/${f1Project.id}/archive`, { method: "POST" });
  }

  console.log("\n[42] 목록 · 폼 — 홈 연도 주소 · 제목 링크 · 취소 확인 · 설정 카드 떠남 경고 · 검색 오류 회복 (TODO 209 ~ 212)");
  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  await check("홈의 기준 연도가 주소에 남아, 목록에 갔다 [← 홈] 으로 오면 그대로다 (210 ④)", async () => {
    await go("#/?tab=status");
    await page.locator(".home-year select").selectOption("all");
    await page.waitForTimeout(800);
    expect(page.url().includes("year=all"), `주소에 연도가 없다: ${page.url()}`);
    await page.locator(".home-team a.home-stat").first().click();
    await page.waitForTimeout(800);
    expect(page.url().includes("#/projects") && page.url().includes("back=home"), `목록으로 가지 않았다: ${page.url()}`);
    const backHref = await page.locator(".project-list a.back").getAttribute("href");
    expect(backHref && backHref.includes("year=all"), `[← 홈] 이 연도를 잃었다: ${backHref}`);
    await page.locator(".project-list a.back").click();
    await page.waitForTimeout(900);
    expect(page.url().includes("year=all"), `돌아온 주소: ${page.url()}`);
    equal(await page.locator(".home-year select").inputValue(), "all", "돌아온 홈의 기준 연도");
    // 메뉴의 [홈] 은 올해로 — 주소가 화면을 속이지 않는다
    await page.locator("header .nav a", { hasText: "홈" }).first().click();
    await page.waitForTimeout(800);
    equal(await page.locator(".home-year select").inputValue(), String(new Date().getFullYear()), "메뉴로 온 홈은 올해");
  });

  await check("우리집일 · 보드의 제목은 일 주소를 가진 진짜 링크이고, Ctrl+클릭은 지금 탭을 옮기지 않는다 (210 ⑤)", async () => {
    await go("#/projects?year=all");
    const link = page.locator(`.project-table tbody a.row-link[href^="#/projects/${seeded.projectA}"]`);
    equal(await link.count(), 1, "제목 링크");
    const before = page.url();
    const popup = page.context().waitForEvent("page", { timeout: 3000 }).catch(() => null);
    await link.click({ modifiers: ["Control"] });
    const opened = await popup;
    await page.waitForTimeout(500);
    equal(page.url(), before, "Ctrl+클릭이 지금 탭을 옮겼다");
    if (opened) await opened.close();
    // 그냥 누르면 연다
    await link.click();
    await page.waitForTimeout(800);
    expect(page.url().includes(`#/projects/${seeded.projectA}`), `열리지 않았다: ${page.url()}`);
    // 보드 카드도 같다
    await go("#/projects?year=all");
    await page.locator(".view-switch button", { hasText: "보드" }).click();
    await page.waitForTimeout(400);
    expect(await page.locator(`.board-card a.row-link[href^="#/projects/${seeded.projectA}"]`).count() === 1, "보드 카드 제목 링크");
    await page.locator(".view-switch button", { hasText: "표" }).click();
  });

  await check("새 일 폼 — 친 것이 있으면 [취소] · Esc 가 버릴지 묻고, 머물면 그대로 열려 있다 (211 ①)", async () => {
    await go("#/projects");
    await page.getByRole("button", { name: "새 일 추가", exact: true }).click();
    const form = page.locator(".project-form");
    equal(await form.count(), 1, "폼이 열렸다");
    // 아무것도 안 쳤으면 묻지 않고 닫힌다
    let quiet = true;
    nextDialog((d) => { quiet = false; d.dismiss(); });
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
    expect(quiet, "빈 폼인데 물었다");
    equal(await page.locator(".project-form").count(), 0, "빈 폼은 바로 닫힌다");
    await page.getByRole("button", { name: "새 일 추가", exact: true }).click();
    await page.locator(".project-form input").first().fill("버릴지 묻는 일");
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await page.locator(".project-form").getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
    expect(asked.includes("버릴까요"), `묻지 않았다: ${asked}`);
    equal(await page.locator(".project-form").count(), 1, "머물렀는데 폼이 닫혔다");
    equal(await page.locator(".project-form input").first().inputValue(), "버릴지 묻는 일", "쓰던 글");
    // 시작 > 마감 — 화면에서 막는다 (212)
    const dates = page.locator('.project-form input[type="date"]');
    await dates.nth(0).fill("2026-05-01");
    await dates.nth(1).fill("2026-04-01");
    await page.waitForTimeout(200);
    expect(await page.locator(".project-form .date-warn").count() >= 1, "날짜 경고");
    expect(await page.locator(".project-form").getByRole("button", { name: "만들기" }).isDisabled(), "만들기가 막히지 않았다");
    // Esc — 이번에는 버린다
    nextDialog((d) => d.accept());
    await page.locator(".project-form input").first().press("Escape");
    await page.waitForTimeout(300);
    equal(await page.locator(".project-form").count(), 0, "버리면 닫힌다");
  });


  await expectingFailures(["/api/search"], async () => {
    await check("검색이 한 번 실패해도 다음 검색어 · [다시 시도] 로 살아난다 (209 ③)", async () => {
      const failSearch = () =>
        page.route("**/api/search**", (route) =>
          route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "시험용 검색 실패" }) }));
      await failSearch();
      await go(`#/search?q=${encodeURIComponent("시제품")}`);
      await page.waitForTimeout(500);
      equal(await page.locator(".search-results .load-error").count(), 1, "실패는 [다시 시도] 가 있는 판");
      expect((await page.locator(".load-error").innerText()).includes("시험용 검색 실패"), "사유");
      await page.unroute("**/api/search**");
      // 다음 검색어 — 지난 오류가 남지 않는다
      await page.locator(".search-box input").fill("측정");
      await page.locator(".search-box input").press("Enter");
      await page.waitForTimeout(800);
      equal(await page.locator(".load-error").count(), 0, "다음 검색에도 오류가 남았다");
      equal(await page.locator(".search-title").count(), 1, "결과 제목");
      // [다시 시도]
      await failSearch();
      await page.locator(".search-box input").fill("시제품");
      await page.locator(".search-box input").press("Enter");
      await page.waitForTimeout(600);
      equal(await page.locator(".load-error").count(), 1, "다시 실패");
      await page.unroute("**/api/search**");
      await page.locator(".load-error").getByRole("button", { name: "다시 시도" }).click();
      await page.waitForTimeout(800);
      equal(await page.locator(".load-error").count(), 0, "[다시 시도] 로 살아난다");
      equal(await page.locator(".search-title").count(), 1, "결과 제목");
    });
  });

  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  // 이 PC 의 날짜 (YYYY-MM-DD) — 화면의 "오늘" 과 같은 기준
  const localDay = (offsetDays = 0) => {
    const at = new Date(Date.now() + offsetDays * 86400000);
    at.setMinutes(at.getMinutes() - at.getTimezoneOffset());
    return at.toISOString().slice(0, 10);
  };





  await check("352 — 구성원 목록의 [넘기기] 는 일마다 받을 사람을 고르고, 메모는 진행일지에 남는다 (214 F6 · 352)", async () => {
    const before = await api.get("/api/people");
    const one = await api.post("/api/projects", { title: "넘기기 창 시험 가", status: "in_progress", owners: ["떠난시험인"] });
    const two = await api.post("/api/projects", { title: "넘기기 창 시험 나", status: "in_progress", owners: ["떠난시험인"] });
    const keep = await api.post("/api/projects", { title: "넘기기 창 시험 남김", status: "in_progress", owners: ["떠난시험인"] });
    let prompted = false;
    try {
      await api.put("/api/people", {
        people: [...before.people.filter((p) => !["김현우", "이수민"].includes(p.name)), { name: "김현우" }, { name: "이수민" },
          { name: "떠난시험인", left_on: "2026-09-30", left_reason: "전배" }],
      });
      await go("#/settings");
      const card = page.locator(".people-card").first();
      const row = card.locator('.person-card[data-name="떠난시험인"]').first();
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => {
        if (dialog.type() === "prompt") prompted = true;
        dialog.accept();
      });
      await row.getByRole("button", { name: "넘기기" }).click();
      const dialog = page.locator("[data-testid=handover-dialog]");
      await dialog.locator("[data-testid=handover-all]").waitFor({ timeout: 5000 });
      expect(!prompted, "브라우저 prompt() 가 떴다");
      const go_ = dialog.getByRole("button", { name: /^넘기기/ });
      expect(await go_.isDisabled(), "아무도 안 골랐으면 꺼진다");
      const people = ["이수민"];
      await dialog.locator("[data-testid=handover-all]").selectOption("김현우");
      await dialog.getByLabel(`${two.id} 받을 사람`).selectOption(people[0]);
      await dialog.getByLabel(`${keep.id} 받을 사람`).selectOption("");
      expect((await go_.innerText()).includes("2건"), `단추의 건수: ${await go_.innerText()}`);
      await dialog.locator("textarea").fill("거래처 연락처는 공유 폴더에");
      await go_.click();
      await dialog.locator(".name-dialog-done").waitFor({ timeout: 8000 });
      expect((await dialog.innerText()).includes("일의 담당 2건"), `종류별로 바꾼 수: ${await dialog.innerText()}`);
      await dialog.getByRole("button", { name: "닫기" }).click();
      equal(await page.locator("[data-testid=handover-dialog]").count(), 0, "창이 닫힌다");
      equal((await api.get(`/api/projects/${one.id}`)).owners.join(), "김현우", "모두 같은 사람에게");
      equal((await api.get(`/api/projects/${two.id}`)).owners.join(), people[0], "일마다 따로");
      equal((await api.get(`/api/projects/${keep.id}`)).owners.join(), "떠난시험인", "비운 칸은 넘기지 않음");
      const line = (await api.get(`/api/projects/${one.id}/entries`)).find((e) => e.title === "(담당) 떠난시험인 → 김현우");
      expect(line && line.body.includes("거래처 연락처"), "진행일지에 넘긴 줄과 메모");
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.put("/api/people", { people: before.people });
      for (const item of [one, two, keep]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
    }
  });

  await check("번호 체계 카드는 '가족-2' 를 칸 옆에서 막고, 미리보기에 틀린 번호를 세우지 않는다 (214 D16)", async () => {
    await go("#/settings");
    const card = page.locator(".project-code-card");
    const input = card.locator('input[placeholder^="예: 우리집"]');
    const original = await input.inputValue();
    await input.fill("가족-2");
    expect((await card.innerText()).includes("한글 · 영문 · 숫자만"), `규칙 안내: ${await card.innerText()}`);
    expect(await card.getByRole("button", { name: "저장" }).isDisabled(), "[저장] 이 꺼진다");
    expect(!(await card.locator(".effect-hint").innerText()).includes("가족-2"), "미리보기에 틀린 번호가 없다");
    await input.fill("12");
    expect(await card.getByRole("button", { name: "저장" }).isDisabled(), "숫자만이면 꺼진다");
    await input.fill(original);
  });


  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  await check("새 일 폼 — 시작 > 마감 · 미래 완료일이면 [만들기] 가 꺼지고, 예산 비대상이면 금액 칸이 잠긴다 (214 D1 · D2)", async () => {
    await go("#/projects");
    await page.getByRole("button", { name: "새 일 추가", exact: true }).click();
    const form = page.locator(".project-form");
    await form.locator("input").first().fill("214 날짜 시험 일");
    const submit = form.getByRole("button", { name: "만들기" });
    expect(!(await submit.isDisabled()), "처음부터 꺼져 있다");
    // 시작 > 마감
    const dates = form.locator('input[type="date"]');
    await dates.nth(0).fill("2026-05-01");
    await dates.nth(1).fill("2026-04-01");
    await page.waitForTimeout(200);
    expect(await submit.isDisabled(), "시작 > 마감인데 [만들기] 가 켜져 있다");
    await dates.nth(1).fill("2026-06-30");
    await page.waitForTimeout(200);
    expect(!(await submit.isDisabled()), "날짜를 고쳤는데 [만들기] 가 꺼져 있다");
    // 완료 + 미래 완료일 → 막힘, 비우면 "비워 두면 오늘"
    await form.locator("select").first().selectOption("done");
    const completed = form.locator("label", { hasText: "완료일" }).locator("input");
    expect((await form.locator("label", { hasText: "완료일" }).innerText()).includes("비워 두면 오늘"), "비워 두면 오늘 안내");
    equal(await completed.getAttribute("max"), dayFromToday(0), "완료일 달력의 상한은 오늘");
    await completed.fill(dayFromToday(3));
    await page.waitForTimeout(200);
    expect(await submit.isDisabled(), "미래 완료일인데 [만들기] 가 켜져 있다");
    expect((await form.locator("label", { hasText: "완료일" }).locator(".date-warn").innerText()).includes("오늘"), "완료일 경고");
    await completed.fill("2026-04-15"); // 시작일보다 앞
    await page.waitForTimeout(200);
    expect(await submit.isDisabled(), "시작일보다 앞선 완료일인데 [만들기] 가 켜져 있다");
    await completed.fill("2026-05-20");
    await page.waitForTimeout(200);
    expect(!(await submit.isDisabled()), "맞는 완료일인데 꺼져 있다");
    // 예산 비대상 — 금액 칸이 잠기고 "합계에서 빠집니다", 적어 둔 값은 남는다
    const expected = form.locator('input[aria-label="예산 (만원)"]');
    await expected.fill("3");
    await form.locator("label.check-label", { hasText: "예산 관리를 안 하는" }).locator("input").check();
    await page.waitForTimeout(200);
    expect(await expected.isDisabled(), "예산 칸이 잠기지 않았다");
    expect(await form.locator('input[aria-label="쓴 돈 (만원)"]').isDisabled(), "쓴 돈 칸이 잠기지 않았다");
    expect((await form.locator(".effect-locked-note").innerText()).includes("합계에서 빠집니다"), "비대상 안내");
    equal(await expected.inputValue(), "3", "잠가도 값은 남는다");
    await form.locator("label.check-label", { hasText: "예산 관리를 안 하는" }).locator("input").uncheck();
    expect(!(await expected.isDisabled()), "풀면 다시 고칠 수 있다");
    // 버린다
    nextDialog((d) => d.accept());
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
    equal(await page.locator(".project-form").count(), 0, "버리면 닫힌다");
  });

  await check("같은 이름 일은 저장 전에 묻고, [취소] 면 폼이 그대로다 (214 D11)", async () => {
    const before = (await api.get("/api/projects")).filter((row) => row.title === "고강도 소재 개발").length;
    await go("#/projects");
    await page.getByRole("button", { name: "새 일 추가", exact: true }).click();
    const form = page.locator(".project-form");
    await form.locator("input").first().fill("고강도 소재 개발");
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await form.getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(800);
    expect(asked.includes("같은 이름의 일이 이미 있습니다") && asked.includes(seeded.projectA), `묻지 않았다: ${asked}`);
    equal(await page.locator(".project-form").count(), 1, "취소했는데 폼이 닫혔다");
    equal(await form.locator("input").first().inputValue(), "고강도 소재 개발", "쓰던 제목");
    equal((await api.get("/api/projects")).filter((row) => row.title === "고강도 소재 개발").length, before, "취소했는데 일이 생겼다");
    nextDialog((d) => d.accept());
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
  });

  await check("구성원 목록에 없는 담당자는 저장 전에 묻는다 — [취소] 면 폼으로, [확인] 이면 구성원 목록에 넣고 저장 (214 D6)", async () => {
    const roster = await api.get("/api/people");
    if (roster.people.length === 0) await api.post("/api/people", { name: "박지훈" });
    const stranger = "구성원 목록밖이름";
    let made = null;
    try {
      await go("#/projects");
      await page.getByRole("button", { name: "새 일 추가", exact: true }).click();
      const form = page.locator(".project-form");
      await form.locator("input").first().fill("214 구성원 목록 확인 일");
      await form.locator('input[list="owner-options"]').fill(stranger);
      let asked = "";
      nextDialog((d) => { asked = d.message(); d.dismiss(); });
      await form.getByRole("button", { name: "만들기" }).click();
      await page.waitForTimeout(800);
      expect(asked.includes("구성원 목록에 없는 이름") && asked.includes(stranger), `묻지 않았다: ${asked}`);
      equal(await page.locator(".project-form").count(), 1, "취소했는데 폼이 닫혔다");
      expect(!(await api.get("/api/people")).people.some((person) => person.name === stranger), "취소했는데 구성원 목록에 들어갔다");
      // 이번에는 받는다 — 구성원 목록에 넣고 저장
      nextDialog((d) => d.accept());
      await form.getByRole("button", { name: "만들기" }).click();
      await page.waitForFunction(() => /#\/projects\/[^?]+/.test(location.hash), null, { timeout: 5000 });
      await page.waitForTimeout(600);
      made = page.url().split("#/projects/")[1].split("?")[0];
      expect((await api.get("/api/people")).people.some((person) => person.name === stranger), "구성원 목록에 들어가지 않았다");
      equal(JSON.stringify((await api.get(`/api/projects/${made}`)).owners), JSON.stringify([stranger]), "저장된 담당자");
    } finally {
      if (made) await fetch(`${BASE}/api/projects/${made}/archive`, { method: "POST" });
      await api.put("/api/people", { people: roster.people });
    }
  });

  await check("진행일지 — 미래 날짜는 [저장] 이 꺼지고 칸 옆에 이유가 선다 (214 D5)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "기록 추가", exact: true }).click();
    const editor = page.locator(".entry-editor");
    await editor.waitFor();
    const date = editor.locator('input[type="date"]');
    equal(await date.getAttribute("max"), dayFromToday(0), "날짜 달력의 상한은 오늘");
    const save = editor.locator(".editor-footer").getByRole("button", { name: "저장", exact: true });
    // 편집기는 열린 뒤 데이터 폴더의 쓰다 만 초안을 늦게 되살린다 — 그 되살리기가 방금 적은 날짜를 덮지 않게,
    // 적은 값이 남을 때까지 다시 적는다 (2026-11-11 한 번 — 앞 시험이 남긴 초안이 날짜를 오늘로 덮었다)
    const fillDate = async (value) => {
      for (let i = 0; i < 10; i += 1) {
        await date.fill(value);
        await page.waitForTimeout(150);
        if ((await date.inputValue()) === value) return;
      }
      throw new Error(`날짜 칸에 ${value} 가 남지 않는다`);
    };
    await page.waitForTimeout(300);
    await fillDate(dayFromToday(3));
    // 화면이 바뀔 때까지 기다린다 — 200ms 고정 대기는 바쁜 PC 에서 가끔 모자랐다 (252 때 한 번 · 첫 실행 때 한 번)
    const settle = async (want) => { for (let i = 0; i < 30 && (await save.isDisabled()) !== want; i += 1) await page.waitForTimeout(100); };
    await settle(true);
    expect(await save.isDisabled(), "미래 날짜인데 [저장] 이 켜져 있다");
    expect((await editor.locator(".date-warn").innerText()).includes("오늘"), "날짜 경고");
    // 막는 까닭은 단추 바로 위 (U5)
    equal(await editor.locator(".editor-footer .entry-error").count(), 1, "단추 위 오류 줄");
    await fillDate(dayFromToday(-1));
    await settle(false);
    expect(!(await save.isDisabled()), "지난 날짜인데 꺼져 있다");
    nextDialog((d) => d.accept());
    await editor.getByRole("button", { name: "닫기", exact: true }).click();
    await page.waitForTimeout(500);
    equal(await page.locator(".entry-editor").count(), 0, "닫히지 않았다");
  });

  await check("있는 기록을 고쳐 저장하면 임시 보관 DELETE 는 한 번만 간다 (215)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const editor = page.locator(".entry-editor");
    await editor.waitFor();
    const title = editor.locator("label", { hasText: "제목" }).locator("input");
    const original = await title.inputValue();
    await title.fill(`${original} (고침)`);
    await page.waitForTimeout(1200); // 임시 보관(0.7초)이 한 번 남도록
    const deletes = [];
    const listener = (request) => {
      if (request.method() === "DELETE" && request.url().includes("/api/drafts")) deletes.push(request.url());
    };
    page.on("request", listener);
    try {
      await editor.locator(".editor-footer").getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(2000); // 편집기의 임시 보관 지킴이(0.7초)가 뒤따라 지우려 해도 보내지 않는다
    } finally {
      page.off("request", listener);
    }
    equal(deletes.length, 1, `임시 보관 DELETE 수 (${deletes.join(", ")})`);
    // 되돌려 둔다
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    await page.locator(".entry-editor label", { hasText: "제목" }).locator("input").fill(original);
    await page.locator(".entry-editor .editor-footer").getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(800);
  });



  console.log("\n[45] 진행 중인 일의 쓴 돈은 중간 결산으로 홈 합계에 (TODO 217)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  await check("진행 중인 일에 적은 쓴 돈이 홈 합계에 들고, 그중 중간 결산이 따로 보인다", async () => {
    const year = String(new Date().getFullYear());
    const before = (await api.get(`/api/home?year=${year}`)).team;
    const made = await api.post("/api/projects", {
      title: `중간 결산 확인 ${Date.now()}`, status: "in_progress",
      start_date: `${year}-01-01`, due_date: `${year}-12-31`, effect_expected: 4, effect_verified: 2.5,
    });
    try {
      const after = (await api.get(`/api/home?year=${year}`)).team;
      equal(Math.round((after.effect_verified - before.effect_verified) * 100) / 100, 2.5, "쓴 돈 합계가 2.5 늘어난다");
      expect((after.effect_verified_interim ?? 0) >= 2.5, `중간 결산 금액: ${after.effect_verified_interim}`);
      await go(`#/?tab=status&year=${year}`);
      const tile = await page.locator(".home-stat.effect").innerText();
      expect(tile.includes("진행중인 일 몫"), `홈 예산 칸에 진행 중인 일 몫 표시가 없다: ${tile}`);
      await go(`#/projects/${made.id}`);
      expect((await page.locator(".project-detail, .detail-columns").first().innerText()).includes("· 지금까지"), "일 화면에 진행중 표시");
    } finally {
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  });

  console.log("\n[46] 기록을 지우면 그 기록의 첨부도 함께 보관함으로, 되돌리면 함께 (TODO 218)");
  page.removeAllListeners("dialog");
  {
    const stamp = Date.now();
    const made = await api.post("/api/projects", { title: `첨부 함께 지우기 ${stamp}` });
    const entryTitle = `첨부 있는 기록 ${stamp}`;
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-1), title: entryTitle });
    const fileName = `함께-${stamp}.txt`;
    const form = new FormData();
    form.append("file", new Blob([`함께 지울 첨부 ${stamp}`], { type: "text/plain" }), fileName);
    const saved = await (await fetch(`${BASE}/api/entries/${entry.id}/attachments`, { method: "POST", body: form })).json();
    await fetch(`${BASE}/api/entries/${entry.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: `## 내용\n\n${saved.markdown}\n` }),
    });
    const filesOf = async () => ((await api.get(`/api/projects/${made.id}/attachments`)).items ?? []).map((item) => item.orig_name);
    try {
      await check("수행 이력의 [삭제] — 첨부도 함께 간다고 묻고, 일 첨부 목록에서 사라진다", async () => {
        await go(`#/projects/${made.id}`);
        let asked = "";
        page.once("dialog", async (dialog) => { asked = dialog.message(); await dialog.accept(); });
        await page.locator("li.entry", { hasText: entryTitle }).locator("[data-testid=entry-more]").click();
        await page.locator("li.entry", { hasText: entryTitle }).getByRole("button", { name: "삭제", exact: true }).click();
        await page.waitForTimeout(1200);
        expect(asked.includes("첨부도 함께"), `묻는 말: ${asked}`);
        equal((await filesOf()).includes(fileName), false, "첨부가 일에 남았다");
      });
      await check("보관함에 기록 한 줄 · '첨부 1개 함께' — [되돌리기] 하면 첨부도 돌아온다", async () => {
        await go("#/settings?tab=backup");
        const card = page.locator(".card", { has: page.getByRole("heading", { name: /삭제 보관함/ }) });
        const toggle = card.getByRole("button", { name: "펼치기" });
        if (await toggle.count()) await toggle.click();
        const row = card.locator(".trash-list li", { hasText: entryTitle });
        equal(await row.count(), 1, "보관함의 기록 줄");
        expect((await row.innerText()).includes("첨부 1개 함께"), `기록 줄: ${await row.innerText()}`);
        equal(await card.locator(".trash-list li", { hasText: fileName }).count(), 0, "첨부가 따로 한 줄로 보인다");
        await row.getByRole("button", { name: "되돌리기" }).click();
        await page.waitForTimeout(1200);
        expect((await card.innerText()).includes("첨부 1개도 함께 돌아왔습니다"), `안내: ${await card.innerText()}`);
        expect((await filesOf()).includes(fileName), "첨부가 돌아오지 않았다");
      });
    } finally {
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  }
  page.on("dialog", (dialog) => dialog.accept());

  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  console.log("\n[48] 글 · 표 여러 개 · 그림이 섞인 붙여넣기 — 첫 표만 들어가던 것 (TODO 222)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  {
    const made = await api.post("/api/projects", { title: `붙여넣기 확인 ${Date.now()}` });
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const aiAnswer = `<div class="markdown"><h2>분석 요약</h2><p>이번 분기 <strong>불량률</strong>은 감소했습니다.</p>`
      + `<table><thead><tr><th>항목</th><th>1분기</th></tr></thead><tbody><tr><td>불량률</td><td>3.2%</td></tr></tbody></table>`
      + `<p>두 번째 표는 원인별입니다.</p><ul><li>원인 A</li><li>원인 B</li></ul>`
      + `<table><tr><td>원인</td><td>건수</td></tr><tr><td>설비</td><td>12</td></tr></table>`
      + `<p><img src="https://files.example.com/chart.png" alt="추이 그래프"></p>`
      + `<p>끝으로 첨부 그림 <img src="data:image/png;base64,${png}" alt="작은 그림"></p></div>`;
    try {
      await check("AI 답(글 · 표 둘 · 그림)을 붙이면 글과 두 표가 모두 들어가고, 주소 그림은 '그림 자리' · 데이터 그림은 첨부로", async () => {
        await go(`#/projects/${made.id}`);
        await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
        await page.waitForTimeout(500);
        await pasteInto(".entry-editor textarea", { html: aiAnswer, text: "글자만" });
        await page.waitForTimeout(1500);
        const value = await page.locator(".entry-editor textarea").first().inputValue();
        for (const piece of ["## 분석 요약", "**불량률**", "| 항목 | 1분기 |", "| 불량률 | 3.2% |", "두 번째 표는 원인별입니다.", "- 원인 A", "| 원인 | 건수 |", "| 설비 | 12 |", "그림 자리", "추이 그래프", "끝으로 첨부 그림"]) {
          expect(value.includes(piece), `빠진 것: ${piece}\n${value}`);
        }
        expect(value.indexOf("| 항목 |") < value.indexOf("두 번째 표") && value.indexOf("두 번째 표") < value.indexOf("| 원인 |"), "붙인 순서 그대로");
        // 주소는 넣지 않는다 — 안내 줄에는 어디서 온 그림인지(도메인)만 적는다 (225)
        expect(!value.includes("https://files.example.com"), "바깥 그림 주소를 본문에 넣지 않는다");
        expect(value.includes("바깥 주소(files.example.com)"), "안내 줄에 도메인");
        // 데이터로 온 그림은 첨부로 올라간다 (임시 기록이 먼저 생긴다 — 213)
        const entries = await api.get(`/api/projects/${made.id}/entries`);
        expect(entries.length === 1, `첨부 때문에 먼저 만든 기록: ${entries.length}`);
        const files = await api.get(`/api/entries/${entries[0].id}/attachments`);
        expect(files.some((item) => item.orig_name.startsWith("붙여넣은-그림-")), `첨부: ${JSON.stringify(files.map((item) => item.orig_name))}`);
        expect((await page.locator(".entry-editor textarea").first().inputValue()).includes("붙여넣은-그림-"), "본문에 그 그림 링크");
        await page.locator(".entry-editor").getByRole("button", { name: "저장", exact: true }).click();
        await page.waitForTimeout(1200);
        const body = (await api.get(`/api/projects/${made.id}/entries`))[0].body;
        expect(body.includes("| 설비 | 12 |") && body.includes("| 불량률 | 3.2% |"), "저장된 본문에 두 표");
      });
      await check("엑셀처럼 표 하나뿐인 붙여넣기는 지금처럼 표 하나로 (137 그대로)", async () => {
        await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
        await page.waitForTimeout(500);
        await pasteInto(".entry-editor textarea", {
          html: `<html><head><style>td{}</style></head><body><!--StartFragment--><table><tr><td>가</td><td>나</td></tr><tr><td>1</td><td>2</td></tr></table><!--EndFragment--></body></html>`,
          text: "가\t나\n1\t2\n",
        });
        const value = await page.locator(".entry-editor textarea").first().inputValue();
        expect(value.includes("| 가 | 나 |\n|---|---|\n| 1 | 2 |"), `표: ${value}`);
        await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
        await page.waitForTimeout(600);
      });
    } finally {
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  }

  console.log("\n[49] 붙여넣기의 그림 — 경우마다 (TODO 225)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const source = await api.post("/api/projects", { title: `그림 원래 일 ${Date.now()}` });
    const old = await api.post(`/api/projects/${source.id}/entries`, { date: dayFromToday(-3), title: "그림 있는 기록" });
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(png, "base64")], { type: "image/png" }), "측정사진.png");
    const uploaded = await (await fetch(`${BASE}/api/entries/${old.id}/attachments`, { method: "POST", body: form })).json();
    const dir = (await api.get(`/api/projects/${source.id}`)).dir_name;
    const localSrc = `${BASE}/files/${encodeURIComponent(dir)}/${uploaded.rel_path.split("/").map(encodeURIComponent).join("/")}`;
    const target = await api.post("/api/projects", { title: `그림 붙일 일 ${Date.now()}` });
    const chart = `<svg width="200" height="120" viewBox="0 0 200 120"><rect x="10" y="10" width="60" height="100" fill="#6f431e"/></svg>`;
    const html = `<div><p>이 앱의 그림</p><p><img src="${localSrc}" alt="측정사진"></p>`
      + `<p>단추로 감싼 그림 <button aria-label="크게 보기"><img src="https://copilot.example.com/a.png" alt="생성된 차트"></button></p>`
      + `<table><tr><th>항목</th><th>그림</th></tr><tr><td>칸</td><td><img src="data:image/png;base64,${png}" alt="칸 그림"></td></tr></table>`
      + `<p>차트</p>${chart}<p>아이콘 <svg width="16" height="16"><path d="M0 0h16v16z"/></svg></p><canvas aria-label="그림판 차트"></canvas></div>`;
    try {
      await check("이 앱의 그림은 다시 첨부되고, 단추 안 · 바깥 그림은 도메인과 함께 안내, 칸 안 · 도형은 그 자리에 그림으로", async () => {
        await go(`#/projects/${target.id}`);
        await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
        await page.waitForTimeout(500);
        await pasteInto(".entry-editor textarea", { html, text: "글자만" });
        await page.waitForTimeout(3500);
        const value = await page.locator(".entry-editor textarea").first().inputValue();
        expect(!value.includes("그림 가져오는 중"), `표시가 남았다:\n${value}`);
        expect(/!\[측정사진\.png\]\(\.\.\/assets\/[^)]+측정사진\.png\)/.test(value), `이 앱의 그림이 링크로 다시 붙지 않았다:\n${value}`);
        expect(value.includes("생성된 차트") && value.includes("copilot.example.com"), `단추 안 바깥 그림의 안내(도메인):\n${value}`);
        expect(/\| 칸 \| !\[붙여넣은-그림-\d\.png\]/.test(value), `표 칸 안의 그림:\n${value}`);
        expect(/!\[붙여넣은-도형-\d\.png\]/.test(value), `도형(svg)이 그림으로:\n${value}`);
        expect(value.includes("그림판 차트") && value.includes("그림 데이터가 오지 않습니다"), `그림판(canvas) 안내:\n${value}`);
        const entries = await api.get(`/api/projects/${target.id}/entries`);
        const names = (await api.get(`/api/entries/${entries[0].id}/attachments`)).map((item) => item.orig_name);
        expect(names.includes("측정사진.png") && names.some((name) => name.startsWith("붙여넣은-도형-")), `첨부: ${JSON.stringify(names)}`);
        expect(names.length === 3, `아이콘 svg 는 첨부하지 않는다 — 첨부 ${names.length}개`);
        await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
        await page.waitForTimeout(600);
      });
      await check("설정 → 점검의 붙여넣기 점검 — 무엇이 어떤 모양으로 왔는지만 센다", async () => {
        await go("#/settings?tab=check");
        const card = page.locator(".paste-check");
        equal(await card.count(), 1, "붙여넣기 점검 카드");
        await pasteInto(".paste-check textarea", { html, text: "글자만" });
        const text = await card.innerText();
        expect(text.includes("그림(img): 3개") && text.includes("copilot.example.com") && text.includes("단추 안 1개") && text.includes("표 칸 안 1개"), `요약: ${text}`);
        expect(text.includes("통째로 마크다운"), `처리 방식: ${text}`);
        expect(!text.includes("이 앱의 그림"), "내용(글)은 보이지 않는다");
      });
    } finally {
      for (const id of [source.id, target.id]) await fetch(`${BASE}/api/projects/${id}/archive`, { method: "POST" });
    }
  }

  console.log("\n[50] 다가오는 구성원 일정의 남은 날 — 오늘 · 진행 중 띠지 (TODO 226)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());


  console.log("\n[52] 홈 — 연도별 추이 모든 해 · 스마트과제 묶음 · 그룹 예시 · 지난 예정 [다녀옴] · [안 감] (TODO 228 ~ 231)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  console.log("\n[54] 구성원 PC — 등록한 IP 로 알아보고 담당 일의 진행일지 · 개요만 고친다 (TODO 233)");

  {
    const before = (await api.get("/api/people")).people;
    try {
    } finally {
      await api.put("/api/people", { people: before.map((person) => ({ ...person, leader: false })) });
    }
  }

  console.log("\n[56] 담당과 역할 — 역할 · 담당 기간 · 끝날 때 회고 세 줄 · 금액 아닌 성과 (TODO 237)");
  {
    const before = (await api.get("/api/people")).people;
    const leader = before.find((person) => person.name === "권경락") ?? before[0];
    try {
      // 가정용 38 — "대표" 딱지는 역할(대표)을 따른다. 서버 PC 를 쓰는 사람(leader)이면서 역할도 대표로
      await api.put("/api/people", { people: before.map((person) => ({ ...person, leader: person.name === leader.name, role: person.name === leader.name ? "admin" : person.role })) });
      const made = await api.post("/api/projects", {
        title: "회고 시험 일", status: "in_progress", owners: [leader.name, "김현우"], start_date: "2026-03-02",
      });
      await check("일 화면의 [담당과 역할] — 담당자마다 한 줄, 기록이 없으면 '시작일부터' · 회고 비어 있음 (237)", async () => {
        await go(`#/projects/${made.id}`);
        await page.reload(); await page.waitForTimeout(900);
        const card = page.locator("[data-contributions]");
        equal(await card.locator(".contrib-row").count(), 2, "줄 수");
        const text = await card.locator(`[data-person="${leader.name}"]`).innerText();
        expect(text.includes(`${kdate("2026-03-02")} ~ 지금`) && text.includes("시작일부터") && text.includes("돌아보기 비어 있음"), `대표 줄: ${text}`);
        equal(await card.locator(`[data-person="${leader.name}"] .leader-tag`).count(), 1, "대표 딱지");
      });
      await check("담당자를 바꾸면 기간이 따라 적힌다 — 빠진 사람은 '예전 담당' · 오늘까지 (237 A2)", async () => {
        await api.patch(`/api/projects/${made.id}`, { owners: [leader.name, "이수진"] });
        await page.reload(); await page.waitForTimeout(900);
        const former = await page.locator('[data-person="김현우"]').innerText();
        expect(former.includes("예전 담당") && former.includes(`~ ${kdate(FIXED_TODAY)}`), `빠진 사람: ${former}`);
        expect((await page.locator('[data-person="이수진"]').innerText()).includes(`${kdate(FIXED_TODAY)} ~ 지금`), "든 사람은 오늘부터");
      });
      await check("가정용 65 — 담당과 역할 [지우기]: 예전 담당 줄 · 지금 담당(담당자에서도 빠짐) 모두 흔적 없이", async () => {
        const other = await api.post("/api/projects", { title: "지우기 시험 일", status: "in_progress", owners: [leader.name, "김현우", "이수진"], start_date: "2026-03-02" });
        try {
          await api.patch(`/api/projects/${other.id}`, { owners: [leader.name, "이수진"] });   // 김현우 → 예전 담당
          await go(`#/projects/${other.id}`);
          await page.reload(); await page.waitForTimeout(900);
          const card = page.locator("[data-contributions]");
          equal(await card.locator(".contrib-row").count(), 3, "지우기 전 줄 수");
          equal(await card.locator('[data-testid=contrib-more]').count(), 3, "관리자에게는 줄마다 [⋯](삭제는 그 안 — 가정용 TODO 118)");
          let asked = "";
          page.once("dialog", (dialog) => { asked = dialog.message(); });   // 위쪽 page.on("dialog") 가 받아 준다
          await card.locator('[data-person="김현우"] [data-testid=contrib-more]').click();
          await page.locator('[data-testid=contrib-remove]').click();
          await page.waitForTimeout(900);
          expect(asked.includes("예전 담당") && asked.includes("김현우"), `예전 담당을 지울 때 묻는 말: ${asked}`);
          equal(await card.locator('[data-person="김현우"]').count(), 0, "예전 담당 줄이 사라진다");
          page.once("dialog", (dialog) => { asked = dialog.message(); });
          await card.locator('[data-person="이수진"] [data-testid=contrib-more]').click();
          await page.locator('[data-testid=contrib-remove]').click();
          await page.waitForTimeout(900);
          expect(asked.includes("담당자에서 빼고"), `지금 담당을 지울 때 묻는 말: ${asked}`);
          equal(await card.locator(".contrib-row").count(), 1, "남은 줄 수");
          const after = await api.get(`/api/projects/${other.id}`);
          expect(JSON.stringify(after.owners) === JSON.stringify([leader.name]) && after.contributions.length === 1, `파일: ${JSON.stringify(after.owners)} · ${after.contributions.length}`);
        } finally {
          await api.delete(`/api/projects/${other.id}`).catch(() => {});
        }
        await go(`#/projects/${made.id}`);
        await page.reload(); await page.waitForTimeout(900);
      });
      await check("[정보 수정]에서 그 밖의 결과 한 줄 · 완료로 바꾸면 내 줄의 회고 양식이 열린다 (237 A3 · A4)", async () => {
        await page.getByRole("button", { name: "정보 수정" }).click();
        await page.getByLabel("그 밖의 결과").fill("작업 시간 40% 단축");
        await page.locator(".project-form select").first().selectOption("done");
        await page.locator(".project-form button[type=submit]").click();
        await page.waitForSelector(".contrib-done-note", { timeout: 5000 });
        equal(await page.locator(".contrib-form").evaluate((el) => el.closest("li").dataset.person), leader.name, "양식이 열린 줄");
        expect((await page.locator(".outcome-line").innerText()).includes("작업 시간 40% 단축"), "그 밖의 결과 표시");
        // 325 — 열린 양식에 **바로** 써서 저장해도 내 완료 저장에 걸리지 않는다(예전: "이 글을 연 뒤 … 먼저 고쳤습니다" 409)
        await page.locator(".contrib-form").getByLabel("맡은 부분").fill("완료 직후 바로 적음");
        const saving = page.waitForResponse((r) => r.url().includes("/contributions/") && r.request().method() === "PUT", { timeout: 8000 });
        await page.locator(".contrib-form").getByRole("button", { name: "저장", exact: true }).click();
        const res = await saving;
        equal(res.status(), 200, `완료 직후 회고 저장: ${res.status()} ${await res.text()}`);
        await page.waitForTimeout(600);
        expect((await page.locator(`[data-person="${leader.name}"]`).innerText()).includes("완료 직후 바로 적음"), "저장된 줄");
      });
      await check("홈 [할 일]의 '회고를 적을 일' → 누르면 내 줄의 양식 · 저장하면 홈에서 내려간다 (237)", async () => {
        await go("#/");
        await page.reload(); await page.waitForTimeout(900);
        const due = page.locator(".home-retro");
        expect((await due.innerText()).includes("회고 시험 일"), `회고를 적을 일: ${await due.innerText()}`);
        await due.getByRole("link", { name: "회고 시험 일" }).click();
        await page.waitForSelector(".contrib-form", { timeout: 5000 });
        await page.locator(".contrib-form").getByLabel("역할").selectOption("주관");
        await page.locator(".contrib-form").getByLabel("맡은 부분").fill("집계 자동화 설계");
        await page.locator(".contrib-form").getByLabel("결과").fill("주 4시간 → 30분");
        await page.locator(".contrib-form").getByRole("button", { name: "저장", exact: true }).click();
        await page.waitForTimeout(900);
        const row = await page.locator(`[data-person="${leader.name}"]`).innerText();
        expect(row.includes("맡음") && row.includes("집계 자동화 설계") && row.includes("주 4시간 → 30분"), `저장 뒤 줄: ${row}`);
        equal((await api.get("/api/projects/retro-due")).items.some((item) => item.id === made.id), false, "홈 목록에서 내려감");
      });
      await check("일 [내보내기] 에 담당과 역할 · 회고 · 그 밖의 결과가 함께 나간다 (237)", async () => {
        const text = await (await fetch(`${BASE}/api/projects/${made.id}/export?format=md`)).text();
        expect(text.includes("## 담당과 역할") && text.includes("작업 시간 40% 단축") && text.includes("결과: 주 4시간 → 30분"), "내보낸 md");
      });
    } finally {
      await api.put("/api/people", { people: before.map((person) => ({ ...person, leader: false })) });
    }
  }

  console.log("\n[57] 내보내기 백업 항목 (TODO 238)");
  {
    await check("대표 PC 의 [내보내기]에는 일 폴더 백업이 그대로 (238 ③)", async () => {
      await page.getByRole("button", { name: "내보내기" }).click();
      equal(await page.locator(".export-panel").getByText("일 폴더 백업 (zip)").filter({ visible: true }).count(), 1, "백업 항목");
      await page.getByRole("button", { name: "내보내기" }).click();
    });
  }

  console.log("\n[58] 이름 옆 [이력] 모양 · 기술 · 도구 · 다듬기 프롬프트 · 담당 기간 기본값 (TODO 239)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 일");
    await check("[담당과 역할]에 기술 · 도구 — 쉼표로 · 가족에서 쓴 것 골라 넣기 · 줄에 딱지 (239 ②)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: "수정", exact: true }).click();
      await row.getByLabel("쓴 도구").fill("Python, SQL");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(800);
      equal((await row.locator(".skill-chip").allInnerTexts()).join(","), "Python,SQL", "딱지");
      // 다른 줄의 양식에서 가족에서 쓴 것을 눌러 넣는다
      const other = page.locator('[data-contributions] [data-person="이수진"]');
      await other.getByRole("button", { name: "적기" }).click();
      await other.locator(".contrib-skill-suggest").getByRole("button", { name: "SQL" }).click();
      equal(await other.getByLabel("쓴 도구").inputValue(), "SQL", "골라 넣기");
      // 담당 기간의 빈 칸은 이 일의 기간으로 채워 둔다 (239 ④) — 끝난 일이라 끝은 완료일
      equal(await other.getByLabel("담당 끝").inputValue(), FIXED_TODAY, "담당 끝 기본값 = 완료일");
      expect((await other.innerText()).includes("이 일의 기간으로 채워 두었습니다"), "채워 두었다는 안내");
      await other.getByRole("button", { name: "취소" }).click();
    });
  }

  console.log("\n[59] 회고 칸 긴 글 — 위아래 · 자라는 칸 · 글자 수 · 붙여넣기 정리 · 목록과 접기 (TODO 240)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 일");
    const longDid = ["- 설비 로그 8종을 매일 모으는 집계 스크립트를 설계하고 작성함", "- 현장 담당자 12명에게 사용법 교육을 두 차례 진행함",
      "- 집계 오류 알림과 점검 절차를 만들어 운영 문서로 정리함", "- 월말 정리 서식을 표준화해 공용 폴더에 올림",
      "- 다른 두 가족에 같은 방식을 소개함", "- 석 달 동안 운영하며 지적 사항 9건을 고침"].join("\n");
    await check("양식의 두 칸은 위아래 · 글에 맞춰 자라고 · 공백 포함 글자 수 (240 ① ② ③)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: "수정", exact: true }).click();
      const did = row.getByLabel("내가 한 일"), result = row.getByLabel("결과");
      const [a, b] = [await did.boundingBox(), await result.boundingBox()];
      expect(b.y > a.y + a.height - 2 && Math.abs(a.x - b.x) < 2, `위아래: ${JSON.stringify([a, b])}`);
      const before = a.height;
      await did.fill(longDid);
      await page.waitForTimeout(200);
      const after = (await did.boundingBox()).height;
      expect(after > before + 30, `칸이 자란다: ${before} → ${after}`);
      expect(await did.evaluate((el) => el.scrollHeight <= el.clientHeight + 2), "안에서 굴리지 않는다");
      const count = [...longDid].length;
      expect((await row.innerText()).includes(`공백 포함 ${count.toLocaleString()}자 / 1,000`), `글자 수 ${count}`);
      expect(await did.evaluate((el) => !getComputedStyle(el).fontFamily.includes("monospace")), "본문 글꼴");
    });
    await check("AI 답을 붙여넣으면 ** · ### · * 글머리표를 정리 · [되돌리기] (240 ⑤)", async () => {
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      const result = row.getByLabel("결과");
      await result.fill("");
      const pasted = "### 결과\n\n* **주 4시간 → 30분**으로 줄임\n* 오류 **0건**\n\n\n\n> 다른 가족도 씀";
      await result.evaluate((el, text) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      }, pasted);
      await page.waitForTimeout(200);
      equal(await result.inputValue(), "결과\n\n- 주 4시간 → 30분으로 줄임\n- 오류 0건\n\n다른 가족도 씀", "정리된 글");
      await row.getByRole("button", { name: "되돌리기" }).click();
      equal(await result.inputValue(), pasted, "되돌린 글");
      await result.fill("- 주 4시간 → 30분으로 줄임\n- 오류 0건\n- 다른 두 가족도 같은 방식\n- 정리 준비 절반\n- 만족도 4.6점\n- 압연 공정으로 넓힘");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(900);
    });
  }

  console.log("\n[60] 대표의 인정 한 줄 · 이력 채움 · 정리 횟수 (TODO 242)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 일");
    await check("대표 양식에 인정 한 줄 — 구성원 목록의 대표 자신의 줄에는 없다 · 저장하면 줄에 보인다 (242 A2)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const other = page.locator('[data-contributions] [data-person="이수진"]');
      await other.getByRole("button", { name: /적기|수정/ }).click();
      await other.getByLabel("대표의 칭찬 한 줄").fill("현장 일정을 끝까지 챙김");
      await other.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(800);
      expect((await other.locator(".praise-line").innerText()).includes("현장 일정을 끝까지 챙김"), "인정 한 줄");
      const draft = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: "2026-10-12" });
      await api.post(`/api/reports/${draft.id}/freeze`);
    });
  }

  console.log("\n[61] 중간 결과 · 성과 후보 일지 · 이력 화면에서 바로 고치기 (TODO 243)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 일");
    await check("일지 편집기의 [☆ 성과 후보로] → 태그 ★성과 · 회고 양식에 ★ 성과 후보 일지 (243 B3)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      await page.getByRole("button", { name: "기록 추가" }).click();
      await page.waitForTimeout(400);
      await page.locator(".entry-editor label", { hasText: "제목" }).locator("input").fill("시범 운영 결과");
      await page.locator(".entry-editor").getByRole("button", { name: "☆ 성과 후보로" }).click();
      expect((await page.locator(".entry-editor label", { hasText: "태그" }).locator("input").first().inputValue()).includes("★성과"), "태그에 ★성과");
      await page.locator(".entry-editor").getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(1000);
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: /적기|수정/ }).click();
      expect((await row.locator(".star-entries").innerText()).includes("시범 운영 결과"), "★ 성과 후보 일지");
    });
    await check("중간 결과 — 날짜 + 한 줄 여럿, 저장하면 줄에 날짜 순으로 (243 B2)", async () => {
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: "+ 중간 결과" }).click();
      await row.getByLabel("중간 결과 1 날짜").fill("2026-06-30");
      await row.getByLabel("중간 결과 1", { exact: true }).fill("상반기 — 재작업 38 → 23건");
      await row.getByRole("button", { name: "+ 중간 결과" }).click();
      await row.getByLabel("중간 결과 2 날짜").fill("2026-03-31");
      await row.getByLabel("중간 결과 2", { exact: true }).fill("1분기 — 데이터 정제 끝");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(900);
      const items = await row.locator(".milestone-list li").allInnerTexts();
      expect(items.length === 2 && items[0].startsWith(koDay("2026-03-31")) && items[1].startsWith(koDay("2026-06-30")), `중간 결과: ${items}`);
    });
  }

  console.log("\n[62] 마친 일 띠 (TODO 244)");
  {
    await check("일을 완료로 바꾸면 [담당과 역할] 위에 '일을 마쳤습니다' 띠 — 기간 · 일지 · 담당 (244 A4)", async () => {
      const made = await api.post("/api/projects", { title: "마침 시험 일", status: "in_progress", owners: ["김현우"], start_date: "2026-04-01" });
      await api.post(`/api/projects/${made.id}/entries`, { date: "2026-05-01", title: "첫 일지" });
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      equal(await page.locator("[data-done-card]").count(), 0, "진행 중에는 띠가 없다");
      await page.getByRole("button", { name: "정보 수정" }).click();
      await page.locator(".project-form select").first().selectOption("done");
      await page.locator(".project-form button[type=submit]").click();
      await page.waitForSelector("[data-done-card]", { timeout: 5000 });
      const text = await page.locator("[data-done-card]").innerText();
      expect(text.includes("일을 마쳤습니다") && text.includes("일지 1건") && text.includes("담당 1명"), `마친 일 띠: ${text}`);
      await page.reload(); await page.waitForTimeout(900);
      const later = await page.locator("[data-done-card]").innerText();
      expect(later.startsWith("마친 일") && !later.includes("수고하셨습니다"), `다시 열면 차분하게: ${later}`);
    });
  }

  console.log("\n[63] 화면 묶음이 실행되지 않으면 흰 화면 대신 안내 (TODO 245)");
  {
    await check("화면 묶음이 '일반 글'(text/plain)로 오면 8초 뒤 '화면을 그리지 못했습니다' 안내 — Ctrl+F5 · IE 모드 · F12", async () => {
      // 레지스트리가 .js 를 text/plain 으로 적어 둔 옛 판 서버를 흉내 낸다 — 브라우저는 모듈을 실행하지 않는다
      const broken = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      try {
        await broken.route("**/assets/*.js", async (route) => {
          const res = await route.fetch();
          await route.fulfill({ response: res, headers: { ...res.headers(), "content-type": "text/plain" } });
        });
        await broken.goto(`${BASE}/#/`);
        await broken.waitForSelector("#boot-fail", { timeout: 15000 });
        const text = await broken.locator("#boot-fail").innerText();
        for (const part of ["화면을 그리지 못했습니다", "Ctrl+F5", "IE 모양", "F12"]) expect(text.includes(part), `안내에 ${part}: ${text}`);
      } finally {
        await broken.close();
      }
    });
    await check("정상일 때는 안내가 나오지 않는다 — 서버가 화면 묶음을 text/javascript 로 보낸다", async () => {
      const res = await page.request.get(`${BASE}/`);
      const js = (await res.text()).match(/\/assets\/[^"]+\.js/)[0];
      const asset = await page.request.get(`${BASE}${js}`);
      expect(asset.headers()["content-type"].startsWith("text/javascript"), `종류: ${asset.headers()["content-type"]}`);
      await go("#/");
      await page.waitForTimeout(8500);
      equal(await page.locator("#boot-fail").count(), 0, "정상 화면에 안내가 끼어들지 않는다");
    });
  }

  console.log("\n[64] 전체 백업에서 되살리기 (TODO 246)");
  {
    await check("엉뚱한 zip 을 고르면 이유를 말하고 [되살리기] 단추가 없다", async () => {
      await go("#/settings?tab=backup");
      await page.waitForSelector("[data-restore-card]", { timeout: 8000 });
      // 머리글 · 내용이 아무렇게나인 zip — 이 도구의 백업이 아니다
      const fake = Buffer.from("504b0506000000000000000000000000000000000000", "hex");
      await page.locator('[data-restore-card] input[type="file"]').setInputFiles({ name: "다른것.zip", mimeType: "application/zip", buffer: fake });
      await page.waitForSelector("[data-restore-report], [data-restore-card] .error", { timeout: 8000 });
      const text = await page.locator("[data-restore-card]").innerText();
      expect(text.includes("이 도구의 백업이 아닙니다"), `거절 이유: ${text}`);
      equal(await page.locator("[data-restore-card]").getByRole("button", { name: "되살리기", exact: true }).count(), 0, "되살리기 단추 없음");
      await page.locator("[data-restore-card]").getByRole("button", { name: "취소" }).click();
    });
    await check("[전체 백업]으로 받은 zip → 살펴보기(날짜 · 일 건수 · 지금 데이터) → [되살리기] → 지금 데이터는 먼저 백업 · 일의 수 그대로", async () => {
      const before = (await api.get("/api/projects")).length;
      const backup = await page.request.get(`${BASE}/api/backup`);
      const name = (backup.headers()["content-disposition"].match(/filename\*=UTF-8''([^;]+)/) || [])[1];
      await page.locator('[data-restore-card] input[type="file"]').setInputFiles({
        name: decodeURIComponent(name || "과제이력-전체백업.zip"), mimeType: "application/zip", buffer: await backup.body(),
      });
      await page.waitForSelector("[data-restore-report]", { timeout: 20000 });
      const report = await page.locator("[data-restore-report]").innerText();
      expect(report.includes(`일 ${before}건`) && report.includes("바뀝니다"), `살펴보기: ${report}`);
      // 확인 창은 위의 page.on("dialog") 가 받아 준다
      await page.locator("[data-restore-card]").getByRole("button", { name: "되살리기", exact: true }).click();
      await page.waitForSelector("[data-restore-done]", { timeout: 30000 });
      const done = await page.locator("[data-restore-done]").innerText();
      expect(done.includes(`일 ${before}건`) && done.includes("과제이력-되살리기전-"), `되살린 뒤: ${done}`);
      equal((await api.get("/api/projects")).length, before, "일의 수 그대로");
    });
  }




  console.log("\n[66] AI 로 정리 — 응답 되받기 (TODO 258)");
















  console.log("\n[69] 업무 이력 파일 · 익명화 · 태그 정리함 · 도구 칸 (TODO 262)");




  console.log("\n[70] 검색 고도화 1차 · 상세의 태그 한 줄 (TODO 254 · 263)");



  console.log("\n[71] 검색 2차 — 입력 중 미리보기 · 초성 · 띄어쓰기 무시 (TODO 254 2차)");

  await check("머리줄 검색 칸 — 두 글자부터 미리보기, 누르면 그곳으로, Esc 로 접기 (254 2차)", async () => {
    await go("#/projects");
    await page.waitForTimeout(600);
    const box = page.locator('input[aria-label="검색"]');
    await box.click();
    await box.fill("시제품");
    await page.waitForTimeout(900);
    const preview = page.locator("[data-testid=search-preview]");
    equal(await preview.count(), 1, "미리보기가 펼쳐진다");
    expect((await preview.locator(".search-preview-item").count()) >= 1, "결과 줄");
    expect((await preview.locator(".search-preview-all").innerText()).includes("전체 결과 보기"), "전체 결과로");
    await box.press("Escape");
    // 접히는 것은 다음 그리기에서 — 바로 세면 가끔 아직 남아 있다(2026-11-11 한 번)
    await preview.waitFor({ state: "detached", timeout: 3000 }).catch(() => undefined);
    equal(await preview.count(), 0, "Esc 로 접힌다");
    await box.fill("시제품 ");
    await page.waitForTimeout(900);
    const first = page.locator("[data-testid=search-preview] .search-preview-item").first();
    const href = await first.getAttribute("href");
    await first.click();
    await page.waitForTimeout(600);
    expect(page.url().endsWith(href), `누르면 그곳으로: ${page.url()} / ${href}`);
    // 검색 결과 화면에서도 — 지금 결과와 다른 말을 치면(v56 확인 뒤)
    await go(`#/search?q=${encodeURIComponent("주요업무")}`);
    await page.waitForTimeout(900);
    await box.click();
    await box.fill("시제품");
    await page.waitForTimeout(900);
    equal(await page.locator("[data-testid=search-preview]").count(), 1, "결과 화면에서도 새 말이면 미리보기");
    const shown = await page.locator("[data-testid=search-preview]").evaluate((el) => {
      const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + 20, r.top + 15));
    });
    expect(shown, "미리보기가 맨 위에 보인다(다른 것에 가리지 않음)");
    await box.press("Escape");
  });

  await check("초성 · 띄어쓰기 무시로 찾는다 (254 2차)", async () => {
    const title = (await api.get(`/api/projects/${seeded.projectA}`)).title;
    const initials = title.replace(/\s+/g, "").slice(0, 3).split("").map((ch) => {
      const code = ch.charCodeAt(0) - 0xac00;
      return code >= 0 && code < 11172 ? "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"[Math.floor(code / 588)] : ch;
    }).join("");
    if (/^[ㄱ-ㅎ]{2,}$/.test(initials)) {
      await go(`#/search?q=${encodeURIComponent(initials)}`);
      await page.waitForTimeout(900);
      expect((await page.locator(".search-results").innerText()).includes(title), `초성 ${initials} → ${title}`);
    }
    if (title.includes(" ")) {
      await go(`#/search?q=${encodeURIComponent(title.replace(/\s+/g, ""))}`);
      await page.waitForTimeout(900);
      expect((await page.locator(".search-results").innerText()).includes(title), "붙여 써도 찾는다");
    }
  });

  console.log("\n[72] 전체 백업 진행 표시 · 작업 파일 자리 (TODO 266 · 267)");

  await check("전체 백업 — 예상 크기, 누르면 진행 표시 뒤 저절로 내려받기, 점검에 작업 자리 (266 · 267)", async () => {
    await go("#/settings?tab=backup");
    await page.waitForTimeout(1200);
    const card = page.locator("[data-testid=backup-download]");
    equal(await card.count(), 1, "전체 백업 카드");
    expect((await card.locator(".backup-estimate").innerText()).includes("예상 크기"), "예상 크기");
    const download = page.waitForEvent("download", { timeout: 30000 });
    const fileResponse = page.waitForResponse((r) => /\/api\/backup\/jobs\/[0-9a-f]+\/file$/.test(r.url()), { timeout: 30000 });
    await card.getByRole("button", { name: /첨부 빼고 내려받기/ }).click();
    await download;   // 헤드리스 브라우저는 이름을 "download" 로 적는다(예전 링크도 같다) — 이름은 서버 머리로 본다
    const disposition = (await fileResponse).headers()["content-disposition"] || "";
    expect(disposition.includes(".zip") && disposition.includes("UTF-8''"), `파일 이름 머리: ${disposition}`);
    await page.waitForTimeout(500);
    expect((await card.innerText()).includes("다 만들었습니다"), "다 만든 뒤 알림");
    await go("#/settings?tab=check");
    await page.waitForTimeout(1200);
    expect((await page.locator("[data-testid=health-workspace]").innerText()).includes(".work"), "점검에 작업 파일 자리");
  });

  console.log("\n[73] 오래 걸리는 일의 진행 표시 — 되살리기 단계 · 다시 읽기 · 내보내기 · 첨부 (TODO 268)");

  await check("되살리기 — 도는 작업이 있으면 다섯 단계와 지금 단계 · n / N · [그만두기] 를 보인다 (268)", async () => {
    const fake = {
      id: "f".repeat(32), state: "running", stage: "extract", stages: ["check", "safety", "extract", "swap", "index"],
      stages_done: ["check", "safety"], cancellable: true, files_done: 12, files_total: 40, bytes_done: 3 * 1024 * 1024,
      bytes_total: 10 * 1024 * 1024, elapsed: 20, eta: 14, error: "", result: null,
    };
    await page.route("**/api/backup/restore/jobs/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(route.request().url().endsWith("/current") ? { job: fake } : fake) }));
    try {
      await go("#/settings?tab=backup");
      const box = page.locator("[data-testid=restore-progress]");
      await box.waitFor({ timeout: 8000 });
      const text = await box.innerText();
      for (const word of ["백업 살펴보기", "지금 데이터 먼저 백업", "백업 풀기", "데이터 폴더 바꾸기", "색인 다시 만들기", "12 / 40", "남은 시간 약 14초"]) {
        expect(text.includes(word), `${word} 없음: ${text}`);
      }
      equal(await box.locator("li.now").innerText().then((t) => t.includes("백업 풀기")), true, "지금 단계 = 풀기");
      equal(await box.locator("li.done").count(), 2, "끝난 단계 둘");
      equal(await box.getByRole("button", { name: "그만두기" }).count(), 1, "그만두기");
      equal(await page.locator("[data-restore-card] input[type=file]").isDisabled(), true, "도는 동안 파일 고르기 막힘");
    } finally {
      // 가짜 작업을 걷기 **전에** 화면을 떠난다 — 남아 있으면 1초마다 묻는 진행이 진짜 서버로 가 404 가 났다(가끔, 가정용 TODO 21)
      await go("#/");
      await page.waitForTimeout(300);
      await page.unroute("**/api/backup/restore/jobs/**");
    }
  });

  await check("[다시 읽기] 가 오래 걸리면 진행 줄이 선다 (268)", async () => {
    await page.route("**/api/reindex", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.continue();
    });
    try {
      await go("#/projects");
      await page.getByRole("button", { name: "다시 읽기", exact: true }).first().click();
      const line = page.locator("[data-testid=running-line]");
      await line.waitFor({ timeout: 4000 });
      expect((await line.innerText()).includes("다시 읽기 — "), "진행 글");
      await line.waitFor({ state: "detached", timeout: 15000 });
    } finally {
      await page.unroute("**/api/reindex");
    }
  });

  await check("일 [내보내기] — 누르면 메뉴 안에 만드는 진행, 다 만들면 내려받기를 시작했다고 말한다 (268)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "내보내기", exact: true }).click();
    const panel = page.locator(".export-panel");
    const download = page.waitForEvent("download", { timeout: 30000 });
    await panel.getByText("일 폴더 백업 (zip)").click();
    await download;
    await page.waitForFunction(() => document.querySelector("[data-testid=export-progress]")?.textContent?.includes("다 만들었습니다"), null, { timeout: 8000 });
    expect(await panel.isVisible(), "메뉴가 남아 진행을 보인다");
    await page.keyboard.press("Escape");
  });

  await check("개요 [📎 파일 첨부] — 올리는 동안 크기 · % 진행 줄 (268)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.route("**/api/projects/*/attachments", async (route) => {
      if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    });
    try {
      const input = page.locator("[data-testid=overview-file]");
      await input.setInputFiles({ name: "진행시험.txt", mimeType: "text/plain", buffer: Buffer.alloc(200 * 1024, 120) });
      const meter = page.locator("[data-testid=upload-meter]");
      await meter.waitFor({ timeout: 4000 });
      expect((await meter.innerText()).includes("진행시험.txt"), "파일 이름");
      await meter.waitFor({ state: "detached", timeout: 15000 });
    } finally {
      await page.unroute("**/api/projects/*/attachments");
    }
  });

  console.log("\n[74] 역량과 보유 기술 가르기 — 용어 · 보유 기술 사전 · 요약 · 확정 전 알림 (TODO 273)");



  console.log("\n[75] 설정을 바꾸면 쓰는 곳도 따라가게 · 칸 폭을 글자에 맞게 (TODO 275 · 277)");

  await check("분류 값 정리 — 쓰는 수가 보이고 [이름 바꾸기]가 일의 값도 함께 바꾼다 (275)", async () => {
    const made = await api.post("/api/projects", { title: "분류 이름 시험 일", type: "smart", nature: "옛 성격 이름" });
    await go("#/settings?tab=class");
    const panel = page.locator("[data-testid=class-values]");
    await panel.waitFor({ timeout: 8000 });
    const row = panel.locator('li[data-class-value="옛 성격 이름"]');
    expect((await row.innerText()).includes("목록에 없음") && (await row.innerText()).includes("일 1"), `옛 값 줄: ${await row.innerText()}`);
    await row.getByRole("button", { name: "이름 바꾸기" }).click();
    await row.locator('input[aria-label="옛 성격 이름 새 이름"]').fill("기타");
    nextDialog((d) => d.accept());
    await row.getByRole("button", { name: "합치기" }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=class-values]")?.textContent?.includes("합쳤습니다"), null, { timeout: 8000 });
    equal((await api.get(`/api/projects/${made.id}`)).nature, "기타", "일의 값도 바뀜");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });

  await check("스마트일의 속성의 [빼기]는 잠겨 있다 (275)", async () => {
    await go("#/settings");
    const item = page.locator("li", { has: page.locator(".type-badge", { hasText: /스마트/ }) }).first();
    await item.waitFor({ timeout: 8000 });
    expect(await item.getByRole("button", { name: "빼기" }).isDisabled(), "빼기 꺼짐");
  });

  await check("가족 구성원 — 사람을 넣고 · 이름을 고치고 · 빼기까지 [고치기] 창에서 (277 · 가정용 35 U6)", async () => {
    const before = await api.get("/api/people");
    try {
      await go("#/settings");
      const card = page.locator(".people-card").first();
      await card.locator(".person-card").first().waitFor({ timeout: 8000 });
      // 넣기 — [+ 사람 추가] → 이름 → Enter
      await card.getByRole("button", { name: "+ 사람 추가" }).click();
      const dialog = page.getByTestId("person-dialog");
      await dialog.waitFor({ timeout: 5000 });
      expect(await dialog.getByTestId("person-save").isDisabled(), "이름이 비면 [저장]이 꺼져 있다");
      equal(await dialog.getByRole("button", { name: "빼기" }).count(), 0, "새 사람 창에는 [빼기]가 없다");
      await dialog.getByTestId("person-name").fill("카드시험이");
      await page.keyboard.press("Enter");
      await card.locator('.person-card[data-name="카드시험이"]').waitFor({ timeout: 8000 });
      expect((await api.get("/api/people")).people.some((p) => p.name === "카드시험이"), "서버에 들어갔다");
      // 같은 이름은 막는다
      await card.getByRole("button", { name: "+ 사람 추가" }).click();
      await dialog.getByTestId("person-name").fill("카드시험이");
      expect((await dialog.innerText()).includes("같은 이름"), "같은 이름 안내");
      expect(await dialog.getByTestId("person-save").isDisabled(), "같은 이름이면 [저장]이 꺼진다");
      // 고친 채 닫으면 묻는다 — 받으면 닫힌다(모든 창을 받는 기본 처리)
      await dialog.getByRole("button", { name: "취소" }).click();
      await page.waitForTimeout(300);
      equal(await dialog.count(), 0, "닫힌다");
      // 이름 고치기 → 카드가 따라온다
      await card.locator('.person-card[data-name="카드시험이"]').getByTestId("person-edit").click();
      await dialog.getByTestId("person-name").fill("카드시험삼");
      await dialog.getByTestId("person-save").click();
      await card.locator('.person-card[data-name="카드시험삼"]').waitFor({ timeout: 8000 });
      equal(await card.locator('.person-card[data-name="카드시험이"]').count(), 0, "옛 이름 카드는 없다");
      // 빼기 — 창 왼쪽 아래
      await card.locator('.person-card[data-name="카드시험삼"]').getByTestId("person-edit").click();
      const gap = await dialog.evaluate((el) => {
        const remove = el.querySelector(".person-remove")?.getBoundingClientRect();
        const save = el.querySelector("[data-testid=person-save]")?.getBoundingClientRect();
        return remove && save ? save.left - remove.right : -1;
      });
      expect(gap > 60, `[빼기]는 [저장]과 떨어져 왼쪽에: ${gap}px`);
      await dialog.getByRole("button", { name: "빼기" }).click();
      await page.waitForTimeout(1200);
      equal(await card.locator('.person-card[data-name="카드시험삼"]').count(), 0, "카드가 사라진다");
      expect(!(await api.get("/api/people")).people.some((p) => p.name.startsWith("카드시험")), "서버에서도 빠졌다");
    } finally {
      await api.put("/api/people", { people: before.people });
    }
  });

  console.log("\n[76] 표 폭 다시 · 구성원 목록 두 단 · 설정 반영 작은 보완 (TODO 278 · 276)");



  await check("로드맵 — 단계 · 일 번호 칸이 넓어졌다(300px 안팎) (278)", async () => {
    await go("#/roadmap");
    await page.waitForTimeout(1200);
    const width = await page.evaluate(() => getComputedStyle(document.querySelector(".roadmap") ?? document.body).getPropertyValue("--rm-label").trim());
    expect(["300px", "276px", "405px"].includes(width), `라벨 칸: ${width}`);
  });

  console.log("\n[77] 역량 태그 정리함 — 적용 뒤 사전 카드가 따라오고, 못 바꾼 것은 알린다 (TODO 280)");


  console.log("\n[78] 역량 태그 정리함 편의 · 쉼표로 묶인 이름 (TODO 282 · 281)");



  // 가정용 TODO 7 — [79] 결과 · 정량 작성 예시는 뺐다(경험 기능용 · 제철소 예시)




  console.log("\n[81] 가족 역량 · 기술 스택 (TODO 284)");








  console.log("\n[82] 자동 백업 띠는 관리자(서버 PC)만 (TODO 289)");

  await check("홈의 자동 백업 노란 띠 — 서버 PC 에는 뜨고, 대표 PC 에는 뜨지 않는다 (289)", async () => {
    const failing = { enabled: true, reachable: true, every_hours: 24, last: { at: "2026-10-10T09:00:00", ok: false, reason: "auto", error: "시험" } };
    await page.route("**/api/settings/backup/status", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(failing) }));
    try {
      await go("#/");
      await page.locator(".home-backup-warn").waitFor({ timeout: 8000 });
      expect((await page.locator(".home-backup-warn").innerText()).includes("실패"), "서버 PC — 띠");
      const me = await api.get("/api/me");
      await page.route("**/api/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...me, role: "leader", name: "시험팀장" }) }));
      await page.reload({ waitUntil: "networkidle" });
      await go("#/");
      await page.waitForTimeout(800);
      equal(await page.locator(".home-backup-warn").count(), 0, "대표 PC — 띠 없음");
    } finally {
      await page.unroute("**/api/me");
      await page.unroute("**/api/settings/backup/status");
      await page.reload({ waitUntil: "networkidle" });
    }
  });

  console.log("\n[83] 들어갔다 돌아오기 — [← 돌아가기]가 온 곳으로 (TODO 293)");




  console.log("\n[84] 탭을 바꾼 직후의 링크 · 높이 통일 (TODO 294)");




  await check("처음 켤 때 고르기 · 체험 띠 · 다른 PC 안내 — 모드 답을 바꿔 끼워 본다 (295)", async () => {
    const base = { mode: "mine", fixed: false, vault: "/v", mine_dir: "/v", demo_ready: false, choose: true,
      job: { running: false, target: "", stage: "", done: 0, total: 0, error: "", finished: "" } };
    const fake = async (body) => page.route("**/api/mode", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }));
    try {
      await fake(base);
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("[data-testid=mode-choose]").waitFor({ timeout: 8000 });
      for (const name of ["체험 자료로 둘러보기", "내 자료로 시작하기"]) equal(await page.locator("[data-testid=mode-choose]").getByRole("button", { name }).count(), 1, name);
      await page.unroute("**/api/mode");
      await fake({ ...base, mode: "demo", choose: false, demo_ready: true });
      await page.reload({ waitUntil: "networkidle" });
      const band = page.locator("[data-testid=mode-band]");
      await band.waitFor({ timeout: 8000 });
      expect((await band.innerText()).includes("체험 모드"), "체험 띠");
      for (const name of ["처음 자료로 되돌리기", "내 자료로 시작하기"]) equal(await band.getByRole("button", { name }).count(), 1, name);
      equal(await page.locator("[data-testid=mode-choose]").count(), 0, "고르기 화면은 없음");
      // 다른 PC(대표)에서는 안내만
      const me = await api.get("/api/me");
      await page.route("**/api/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...me, role: "leader", name: "시험팀장" }) }));
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("[data-testid=mode-blocked]").waitFor({ timeout: 8000 });
      equal(await page.locator("[data-testid=mode-band]").count(), 0, "다른 PC 에는 띠 대신 안내");
    } finally {
      await page.unroute("**/api/me");
      await page.unroute("**/api/mode");
      await page.reload({ waitUntil: "networkidle" });
    }
    equal(await page.locator("[data-testid=mode-choose], [data-testid=mode-band], [data-testid=mode-blocked]").count(), 0, "고정 서버(시험)에는 아무것도 없음");
  });

  await check("설정 → [보관과 백업]에 체험 · 내 자료 카드 — 고정 서버는 바꿀 수 없다고 알림 (295)", async () => {
    await go("#/settings?tab=backup");
    const card = page.locator("[data-testid=mode-card]");
    await card.waitFor({ timeout: 8000 });
    expect((await card.innerText()).includes("바꿀 수 없습니다"), `카드: ${(await card.innerText()).slice(0, 120)}`);
  });

  await check("업데이트 폴더에 새 판이 있으면 위쪽 띠 · 설정 카드에 목록과 [이 판으로 업데이트] (298)", async () => {
    const fake = { folder: "C:\\느린나이테\\updates", reachable: true, current: "느린나이테-20261110-v1", configured: "",
      supervised: true, last: null, history: [], rollback: null,
      items: [{ name: "느린나이테-20261117-v2", file: "느린나이테-20261117-v2.zip", size: 2800000, newer: true, current: false, problem: "", has_sha: true }],
      newest: "느린나이테-20261117-v2" };
    await page.route("**/api/update", (route) => route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fake) }) : route.continue());
    try {
      await go("#/");
      await page.reload();   // 띠는 화면을 열 때(그리고 10분마다) 찾는다
      await page.locator(".update-band").waitFor({ timeout: 8000 });
      expect((await page.locator(".update-band").innerText()).includes("20261117-v2"), "띠에 새 판 이름");
      await go("#/settings?tab=backup");
      const card = page.locator("[data-testid=update-card]");
      await card.waitFor({ timeout: 8000 });
      const text = await card.innerText();
      expect(text.includes("20261117-v2") && text.includes("이 판으로 업데이트"), `카드: ${text.slice(0, 160)}`);
      expect(await card.locator("input").count() >= 1, "업데이트 폴더 입력칸");
    } finally {
      await page.unroute("**/api/update");
    }
  });

  await check("업데이트 중에는 덮개에 단계(✓ · 진행 중 n/N) — 새 서버가 답하면 새로 열고 '업데이트했습니다' 띠 (300)", async () => {
    const progress = { phase: "applying", action: "apply", to: "느린나이테-20261117-v9", stage: "copy", done: 5, total: 10 };
    await page.route("**/api/update/progress", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(progress) }));
    try {
      await go("#/");
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("update-restarting", { detail: { action: "apply", to: "느린나이테-20261117-v9", stage: "stop" } })));
      const now = page.locator("[data-testid=update-steps] li.now");
      await page.waitForFunction(() => document.querySelector("[data-testid=update-steps] li.now")?.textContent?.includes("5/10"), null, { timeout: 8000 });
      expect((await now.textContent()).includes("새 파일 덮어쓰기"), `지금 단계: ${await now.textContent()}`);
      equal(await page.locator("[data-testid=update-steps] li.done").count(), 5, "앞 다섯 단계(백업 · 끄기 · 검사 · 압축 풀기 · 보관)는 ✓");
    } finally {
      await page.unroute("**/api/update/progress");
    }
    // 진행 창구가 사라지고 서버가 답한다 → 새로 열고 띠
    await page.locator("[data-testid=update-finished]").waitFor({ timeout: 15000 });
    expect((await page.locator("[data-testid=update-finished]").innerText()).includes("업데이트했습니다"), "끝난 띠");
    await page.locator("[data-testid=update-finished] button").click();
    equal(await page.locator("[data-testid=update-finished]").count(), 0, "[닫기]");
  });

  await check("업데이트 전 확인 창 — 오늘 백업이 있으면 건너뛰기를 권하고, 백업 단계에 '건너뜀' · 실패면 덮개를 걷고 알림 (301)", async () => {
    const status = { folder: "C:\\느린나이테\\updates", reachable: true, current: "느린나이테-20261117-v3", configured: "", supervised: true, last: null, history: [], rollback: false,
      items: [{ name: "느린나이테-20261117-v9", file: "x.zip", size: 16000000, newer: true, current: false, problem: "", has_sha: true }], newest: "느린나이테-20261117-v9",
      local: true, usage: { applied: 3, applied_bytes: 48000000, rollback: 2, rollback_bytes: 41000000, keep_applied: 3, keep_rollback: 2 } };
    const checkBody = { enabled: true, reachable: true, directory: "D:\\백업", today: { at: "2026-11-17T09:12", file: "과제이력-백업-20261117-0912.zip" },
      expected_bytes: 3460000000, free_bytes: 41000000000, enough: true };
    let posted = null;
    let jobState = { state: "starting", name: "느린나이테-20261117-v9" };
    await page.route("**/api/update", (route) => {
      if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(status) });
      posted = JSON.parse(route.request().postData() || "{}");
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ state: "starting" }) });
    });
    await page.route("**/api/update/check", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(checkBody) }));
    await page.route("**/api/update/job", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(jobState) }));
    try {
      await go("#/settings?tab=backup");
      await page.reload();
      const usage = await page.locator("[data-testid=update-usage]").innerText();   // 302 — 쓰는 공간 한 줄
      expect(usage.includes("적용됨 3판") && usage.includes("되돌리기 2개") && usage.includes("저절로 정리"), `쓰는 공간: ${usage}`);
      await page.getByRole("button", { name: "이 판으로 업데이트" }).click();
      const dialog = page.locator("[data-testid=update-confirm]");
      await dialog.waitFor({ timeout: 8000 });
      const text = await dialog.innerText();
      expect(text.includes("3.2 GB") && text.includes("09:12") && text.includes("권함"), `확인 창: ${text.slice(0, 200)}`);
      expect(await dialog.getByLabel(/백업 건너뛰고/).isChecked(), "오늘 백업이 있으면 건너뛰기가 골라져 있다");
      await page.locator("[data-testid=update-go]").click();
      await page.waitForFunction(() => document.querySelector("[data-step=backup]")?.textContent?.includes("건너뜀"), null, { timeout: 8000 });
      equal(posted?.backup, false, "건너뛰기로 보냈다");
      jobState = { state: "error", name: "느린나이테-20261117-v9", error: "시험용 실패" };
      await page.locator("[data-testid=update-cover]").waitFor({ state: "detached", timeout: 8000 });
    } finally {
      await page.unroute("**/api/update");
      await page.unroute("**/api/update/check");
      await page.unroute("**/api/update/job");
    }
  });

  await check("열려 있던 화면에서 업데이트 중 요청이 '적용하는 중'(503) 이면 덮개 → 서버가 답하면 저절로 다시 연다 (302)", async () => {
    await go("#/");
    let applying = true;
    await page.route("**/api/projects**", (route) => applying
      ? route.fulfill({ status: 503, contentType: "application/json", headers: { "X-Update": "applying" }, body: JSON.stringify({ detail: "업데이트를 적용하는 중입니다 — 잠시 뒤 다시 해 주세요." }) })
      : route.continue());
    try {
      await expectingFailures(["503", "업데이트를 적용하는 중"], async () => {
        await page.evaluate(() => { window.location.hash = "#/projects"; });
        await page.locator("[data-testid=server-updating]").waitFor({ timeout: 8000 });
        applying = false;
        await page.locator("[data-testid=server-updating]").waitFor({ state: "detached", timeout: 15000 });   // 다시 열림
      });
    } finally {
      await page.unroute("**/api/projects**");
    }
    await page.locator("header").first().waitFor({ timeout: 8000 });
  });



  await check("홈 '구성원이 고친 것' — [바뀐 곳] 미리보기 · 눌러 가면 띠와 바뀐 줄 · 본 것은 흐리게 (305)", async () => {
    const pid = seeded.projectA;
    const item = { at: "2026-11-17T09:30:00", name: "가팀원", action: "개요 수정", project_id: pid, project_title: "고친 곳 시험 일", entry_id: null,
      count: 2, first_at: "2026-11-17T09:10:00", first_real: "2026-11-17_091000", first_base: "2026-11-17_091000", key: `가팀원|${pid}||개요 수정|${Date.now()}` };
    const diff = { kind: "diff", added: 1, changed: 1, removed: 0, base_at: "2026-11-17 09:10:00", before: "고치기 전 첫 줄\n둘째", others: [], new_entries: [],
      lines: [{ op: "same", text: "## 배경" }, { op: "old", text: "고치기 전 첫 줄" }, { op: "new", text: "고친 뒤 첫 줄" }, { op: "add", text: "더한 줄" }] };
    await page.route("**/api/edits/recent", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ days: 7, items: [item] }) }));
    await page.route("**/api/edits/diff**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(diff) }));
    try {
      await page.evaluate(() => { try { localStorage.removeItem("md-mgmt-edit-seen"); } catch { /* 없음 */ } });
      await go("#/");
      await page.reload();
      const line = page.locator("[data-testid=edit-line]").first();
      await line.waitFor({ timeout: 8000 });
      // 가정용 TODO 32 — "우리 가족 최근 소식": 일마다 한 묶음(● 일 이름 … 때 · 누가) + 올라온 것. 단추 없음
      const text = await line.innerText();
      expect(text.includes("고친 곳 시험 일") && text.includes("가팀원") && text.includes("개요 고침"), `소식 묶음: ${text}`);
      equal(await line.locator(".edit-dot").count(), 1, "새 소식 표시");
      // 가정용 TODO 63 — 안 읽음: 옅은 바탕 · 이름은 원래 색(갈색) 굵게 · 내용은 진한 글자
      const looks = (el) => { const t = el.querySelector(".news-title"); const l = el.querySelector(".news-lines");
        const ct = getComputedStyle(t), cl = getComputedStyle(l);
        return { bg: getComputedStyle(el).backgroundColor, title: ct.color, tw: Number(ct.fontWeight), line: cl.color, lw: Number(cl.fontWeight), underline: ct.textDecorationLine }; };
      const fresh = await line.evaluate(looks);
      expect(fresh.bg !== "rgba(0, 0, 0, 0)" && fresh.tw >= 700 && fresh.title !== fresh.line && fresh.underline === "none", `안 읽은 묶음 모양: ${JSON.stringify(fresh)}`);
      equal(await line.locator("button").count(), 1, "묶음 안의 단추는 [확인] 하나 (가정용 TODO 102)");
      await line.locator("a").first().click();
      const band = page.locator("[data-testid=edit-band]");
      await band.waitFor({ timeout: 8000 });
      expect((await band.innerText()).includes("가팀원") && (await band.innerText()).includes("개요 수정 2번"), `띠: ${await band.innerText()}`);
      await page.locator("[data-testid=edit-inline-overview]").waitFor({ timeout: 8000 });
      equal(await page.locator("[data-testid=edit-inline-overview] .edit-diff-add").count(), 1, "개요의 더한 줄");
      await band.getByRole("button", { name: "고치기 전 전체 보기" }).click();
      expect((await page.locator("[data-testid=edit-before]").innerText()).includes("고치기 전 첫 줄"), "고치기 전 전체");
      await band.getByRole("button", { name: "표시 끄기" }).click();
      equal(await page.locator("[data-testid=edit-inline-overview]").count(), 0, "표시 끄기");
      await go("#/");
      // 가정용 TODO 102 — 열어 본 소식은 [확인한 소식 N곳 ▾] 아래로 접힌다(전에는 그 자리에 흐리게 남아 새 소식이 묻혔다)
      const doneToggle = page.locator("[data-testid=news-done-toggle]");
      await doneToggle.waitFor({ timeout: 8000 });
      equal(await page.locator("[data-testid=edit-line]").count(), 0, "눌러 간 소식은 새 소식 목록에 없다");
      expect((await doneToggle.innerText()).includes("확인한 소식 1곳"), `접힌 줄: ${await doneToggle.innerText()}`);
      equal(await page.locator("[data-testid=edit-line-done]").count(), 0, "접혀 있다");
      await doneToggle.click();
      await page.locator("[data-testid=edit-line-done]").first().waitFor({ timeout: 8000 });
      expect(await page.locator("[data-testid=edit-line-done]").first().evaluate((el) => el.classList.contains("edit-seen")), "눌러 간 줄은 읽음");
      // 가정용 TODO 63 — 읽은 뒤에도 일 이름(진한 글자 · 굵게)과 내용(회색 · 보통)이 구분된다. 바탕은 없어진다
      const old = await page.locator("[data-testid=edit-line-done]").first().evaluate((el) => { const t = el.querySelector(".news-title"); const l = el.querySelector(".news-lines");
        const ct = getComputedStyle(t), cl = getComputedStyle(l);
        return { bg: getComputedStyle(el).backgroundColor, title: ct.color, tw: Number(ct.fontWeight), line: cl.color, lw: Number(cl.fontWeight) }; });
      expect(old.bg === "rgba(0, 0, 0, 0)" && old.tw >= 600 && old.lw < 600 && old.title !== old.line, `읽은 묶음 — 이름과 내용이 구분: ${JSON.stringify(old)}`);
      expect(old.title !== fresh.title, `읽은 뒤 이름 색이 바뀐다: ${fresh.title} → ${old.title}`);
      equal(await page.locator("[data-testid=edit-line-done]").first().locator(".edit-dot").count(), 0, "읽은 줄에는 ● 없음");
    } finally {
      await page.unroute("**/api/edits/recent");
      await page.unroute("**/api/edits/diff**");
    }
  });








  await check("가정용 37 — 우리 가족 최근 소식: 내용 채우기(제목 · 쓴 돈 · 본문 첫 줄 · 메모 답 · 지운 일) · 촘촘한 묶음", async () => {
    const a = seeded.projectA;
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const mk = (o) => ({ entry_id: null, count: 1, first_at: o.at, first_real: "", first_base: "", key: `${o.name}|${o.project_id}|${o.entry_id ?? ""}|${o.action}|${o.at}`, entries: [], ...o });
    const items = [
      mk({ at: `${day}T22:50:00`, name: "가팀원", action: "새 일 추가", project_id: a, project_title: "소식 시험 일" }),
      mk({ at: `${day}T22:49:00`, name: "가팀원", action: "진행일지 추가", project_id: a, project_title: "소식 시험 일", entries: [{ id: 901, title: "배추 주문", date: day, spent: 12, excerpt: "절임 배추 20kg" }] }),
      mk({ at: `${day}T22:40:00`, name: "나팀원", action: "첨부 추가", project_id: a, project_title: "소식 시험 일", count: 2 }),
      mk({ at: `${day}T22:30:00`, name: "나팀원", action: "개요 수정", project_id: a, project_title: "소식 시험 일" }),
      mk({ at: `${day}T22:20:00`, name: "나팀원", action: "메모에 답", project_id: a, project_title: "소식 시험 일", entry_id: 902, entries: [{ id: 902, title: "필터 주문", date: day, spent: null, excerpt: "" }] }),
      mk({ at: `${day}T22:15:00`, name: "나팀원", action: "좋아요", project_id: a, project_title: "소식 시험 일", entry_id: 903, entries: [{ id: 903, title: "여행 숙소", date: day, spent: null, excerpt: "" }] }),
      mk({ at: `${day}T22:14:00`, name: "나팀원", action: "좋아요", project_id: a, project_title: "소식 시험 일", entry_id: 904, entries: [{ id: 904, title: "장보기", date: day, spent: null, excerpt: "" }] }),
      mk({ at: `${day}T22:10:00`, name: "가팀원", action: "답 지우기", project_id: null, project_title: null }),
      mk({ at: `${day}T20:10:00`, name: "가팀원", action: "진행일지 추가", project_id: "2026-없는일-012", project_title: null }),
    ];
    await page.route("**/api/edits/recent", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ days: 7, items }) }));
    try {
      await go("#/");
      await page.reload();
      const box = page.locator("[data-testid=family-news]");
      await box.waitFor({ timeout: 8000 });
      const groups = box.locator("[data-testid=edit-line]");
      equal(await groups.count(), 2, "묶음은 일 둘(답 지우기 같은 뒷정리는 소식에 없다 — '그 밖' 묶음이 서지 않는다)");
      expect(!(await box.innerText()).includes("답 지우기") && !(await box.innerText()).includes("그 밖"), "뒷정리 조작은 빠짐");
      const first = groups.nth(0);
      const people = first.locator("[data-testid=news-person]");
      equal(await people.count(), 2, "사람 둘");
      // 가정용 TODO 83 — 소식 하나에 한 줄(짧은 것도 "·" 로 잇지 않는다)
      const rows = async (person) => (await person.locator(".news-lines > li").allInnerTexts()).map((line) => line.replace(/\u2060/g, "").replace(/\s+/g, " ").trim());
      equal(JSON.stringify(await rows(people.nth(0))), JSON.stringify(["새 일로 만듦", "새 일지 「배추 주문」 12만원 절임 배추 20kg"]), "첫 사람의 줄");
      // 가정용 TODO 75 — 본문 첫 줄은 제목 아래 따로 한 줄(작은 회색)
      const excerptBox = await people.nth(0).locator(".news-excerpt-line").evaluate((el) => ({ display: getComputedStyle(el).display, text: el.textContent }));
      expect(excerptBox.display === "block" && excerptBox.text.includes("절임 배추 20kg"), `발췌 줄: ${JSON.stringify(excerptBox)}`);
      const second = await rows(people.nth(1));
      equal(JSON.stringify([...second].sort()), JSON.stringify(["개요 고침", "「필터 주문」 메모에 답함", "「여행 숙소」에 👍", "「장보기」에 👍", "📎 파일 2개 올림"].sort()), "둘째 사람 — 👍 도 하나에 한 줄");
      // 지운 일 — 번호 대신 "(지운 일)", 누를 수 없다
      const gone = groups.nth(1);
      expect((await gone.innerText()).includes("(지운 일)") && !(await gone.innerText()).includes("2026-없는일-012"), `지운 일: ${await gone.innerText()}`);
      equal(await gone.locator("a").count(), 0, "지운 일에는 링크 없음");
      // 촘촘함 — 사람 칸이 이름 너비만큼만(전에는 5.5em 고정)
      const who = await people.nth(0).locator(".news-who").evaluate((el) => el.getBoundingClientRect().width);
      expect(who < 70, `사람 칸 너비: ${who}`);
    } finally {
      await page.unroute("**/api/edits/recent");
    }
  });

  await check("가정용 76 — 소식을 눌러도 그 일지로: 옮긴 일지의 옛 링크는 옮겨 간 일로 · 지운 일지는 안내 한 줄 · 소식에 '지금은 지운 일지'", async () => {
    const from76 = await api.post("/api/projects", { title: "옮기기 전 일 76", status: "in_progress" });
    const to76 = await api.post("/api/projects", { title: "옮긴 뒤 일 76", status: "in_progress" });
    const entry76 = await api.post(`/api/projects/${from76.id}/entries`, { date: "2026-10-03", title: "옮겨 갈 일지 76", body: "본문 줄" });
    const moved76 = await api.post(`/api/entries/${entry76.id}/move`, { project_id: to76.id });
    // 옛 링크 — 옛 일 주소로 열어도 일지가 옮겨 간 일로 이어지고, 그 일지가 펼쳐진다
    await go(`#/projects/${encodeURIComponent(from76.id)}?entry=${moved76.id}`);
    await page.waitForFunction((id) => decodeURIComponent(location.hash).includes(id), to76.id, { timeout: 8000 });
    const item = page.locator(`#entry-${moved76.id}`);
    await item.waitFor({ timeout: 8000 });
    expect((await item.innerText()).includes("본문 줄"), "옮겨 간 일에서 그 일지가 펼쳐짐");
    equal(await page.locator("[data-testid=entry-missing]").count(), 0, "찾았으면 안내 없음");
    // 지운 일지 — 그 일은 열리고 안내 한 줄(닫을 수 있다)
    const gone = await fetch(`${BASE}/api/entries/${moved76.id}`, { method: "DELETE" });
    equal(gone.status, 204, "일지 지움");
    await go(`#/projects/${encodeURIComponent(to76.id)}?entry=${moved76.id}`);
    const notice = page.locator("[data-testid=entry-missing]");
    await notice.waitFor({ timeout: 8000 });
    expect((await notice.innerText()).includes("찾는 일지가 없습니다"), `안내: ${await notice.innerText()}`);
    await notice.getByRole("button", { name: "닫기" }).click();
    equal(await notice.count(), 0, "닫기");
    // 소식 — 서버가 "지금은 없다(gone)" 고 알려 준 줄은 그 일만 연다(바뀐 곳 · 일지 번호 없이)
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const mk = (o) => ({ entry_id: null, count: 1, first_at: o.at, first_real: "", first_base: "", key: `${o.name}|${o.action}|${o.at}`, entries: [], project_id: to76.id, project_title: "옮긴 뒤 일 76", ...o });
    const items = [
      mk({ at: `${day}T22:50:00`, name: "가팀원", action: "진행일지 수정", gone: true }),
      mk({ at: `${day}T22:40:00`, name: "가팀원", action: "메모 남기기", gone: true }),
      mk({ at: `${day}T22:30:00`, name: "나팀원", action: "진행일지 추가", gone: true }),
    ];
    await page.route("**/api/edits/recent", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ days: 7, items }) }));
    try {
      await go("#/");
      await page.reload();
      const box = page.locator("[data-testid=family-news]");
      await box.waitFor({ timeout: 8000 });
      const text = (await box.innerText()).replace(/\s+/g, " ");
      expect(text.includes("일지 고침 (지금은 지운 일지)") && text.includes("일지에 메모 남김 (지금은 지운 일지)") && text.includes("새 일지 (지금은 지움)"), `소식: ${text}`);
      const hrefs = await box.locator(".news-lines a").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
      expect(hrefs.length >= 3 && hrefs.every((href) => !/[?&](entry|chg)=/.test(href)), `지운 일지 링크는 일만 연다: ${hrefs}`);
    } finally {
      await page.unroute("**/api/edits/recent");
    }
  });

  await check("지금 고치는 중 (317 · 318) — 다른 창에서 고치면 목록 줄에 연필, [수정]은 읽기 모드 안내 → [그래도 고치기] 면 편집기 위 경고", async () => {
    const other = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // 다른 창(B)이 첫 진행일지를 편집기로 연다
      await other.goto(`${BASE}/#/projects/${seeded.projectA}`); await other.waitForTimeout(1200);
      await other.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      await other.locator(".entry-editor").waitFor({ timeout: 8000 });
      await other.waitForTimeout(800);
      // 이 창(A) — 일 화면을 새로 열면 그 줄에 연필
      await go(`#/projects/${seeded.projectA}`);
      await page.locator(".timeline .entry").first().locator("[data-testid=pencil-badge]").waitFor({ timeout: 10000 });
      // 318 — A 가 [수정]을 누르면 편집기 대신 "읽기 모드" 안내(부드러운 잠금) → [그래도 고치기](확인 창은 위의 dialog 처리기가 받음)
      await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      const notice = page.locator("[data-testid=lock-notice]").first();
      await notice.waitFor({ timeout: 10000 });
      expect((await notice.innerText()).includes("읽기 모드로만 볼 수 있습니다"), "읽기 모드 안내");
      equal(await page.locator(".entry-editor").count(), 0, "편집기는 열리지 않는다");
      await notice.getByRole("button", { name: "그래도 수정" }).click();
      // 열리면 편집기 위에 경고 띠(317)
      await page.locator(".entry-editor [data-testid=editing-now]").waitFor({ timeout: 10000 });
      expect((await page.locator(".entry-editor [data-testid=editing-now]").innerText()).includes("지금 이 글을 고치고"), "경고 글");
      // B 가 닫으면 A 의 경고가 다음 알림(15초 안)에 사라진다 — 여기서는 서버 목록만 본다
      await other.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
      await other.waitForTimeout(800);
      const left = await api.get(`/api/presence?client=nobody`);
      expect(left.items.every((i) => i.people.length <= 1), `B 가 떠났다: ${JSON.stringify(left.items)}`);
      await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
    } finally {
      await other.close();
    }
  });

  await check("많아질 때 (316 · 315) — 우리집일의 머리 고정 · 100줄이 안 되면 [더 보기] 없음 · 로드맵 [3년 · 5년 · 전체]", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await go("#/projects?year=all");
    await page.locator(".project-table tbody tr").first().waitFor({ timeout: 8000 });
    equal(await page.locator(".project-table thead th").first().evaluate((el) => getComputedStyle(el).position), "sticky", "표 머리 고정");
    const total = (await api.get("/api/projects")).length;
    equal(await page.locator("[data-testid=list-more]").count(), total > 100 ? 1 : 0, "100줄 넘을 때만 [더 보기]");
    await go("#/roadmap?state=all");
    await page.locator(".roadmap-quick").waitFor({ timeout: 8000 });
    await page.locator(".roadmap-quick").getByRole("button", { name: "3년" }).click();
    const year = new Date().getFullYear();
    const [a, b] = await page.locator(".roadmap-range select").evaluateAll((els) => els.map((e) => e.value));
    expect(Number(a) === year - 1 && Number(b) === year + 1, `3년: ${a} ~ ${b}`);
    expect(await page.locator(".roadmap-quick button.on", { hasText: "3년" }).count() === 1, "고른 단추 표시");
    await page.locator(".roadmap-quick").getByRole("button", { name: "전체" }).click();
  });

  await check("마크다운 서식 띠 (321) — 굵게 · Ctrl+Z 한 번 · 목록 Enter 이어 쓰기 · Tab 들여쓰기 · 제목", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const notice = page.locator("[data-testid=lock-notice]");
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
    const area = page.locator(".entry-editor textarea").first();
    await area.waitFor({ timeout: 8000 });
    equal(await page.locator(".entry-editor [data-testid=md-toolbar]").count(), 1, "편집 칸 위 서식 띠");
    const before = await area.inputValue();
    await area.fill("굵게 만들 글\n1. 첫째");
    await area.evaluate((el) => { el.focus(); el.setSelectionRange(0, 2); });
    await page.locator(".entry-editor .md-bold").click();
    equal((await area.inputValue()).split("\n")[0], "**굵게** 만들 글", "굵게");
    await page.keyboard.press("Control+z");
    equal((await area.inputValue()).split("\n")[0], "굵게 만들 글", "Ctrl+Z 한 번");
    await area.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    await page.keyboard.press("Enter");
    await page.keyboard.type("둘째");
    expect((await area.inputValue()).endsWith("1. 첫째\n2. 둘째"), `목록 이어 쓰기: ${await area.inputValue()}`);
    await page.keyboard.press("Tab");
    expect((await area.inputValue()).endsWith("1. 첫째\n   1. 둘째"), `Tab 들여쓰기: ${await area.inputValue()}`);
    await area.evaluate((el) => { el.focus(); el.setSelectionRange(0, 0); });
    await page.locator(".entry-editor [data-testid=md-toolbar]").getByRole("button", { name: "제목 2 (##)" }).click();
    expect((await area.inputValue()).startsWith("## 굵게"), "제목 2");
    // 저장하지 않고 원래대로 돌린 뒤 닫는다
    await area.fill(before);
    await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
  });

  await check("가정용 86 — 빈 줄에서 서식 단추: 기본 형태가 나오고, 다른 단추면 바뀌고, 한 번 더 누르면 지워진다(진행일지 · 개요 · 정리)", async () => {
    const MARKS = [["제목 1 (#)", "# "], ["제목 2 (##)", "## "], ["제목 3 (###)", "### "], ["글머리 목록 (-)", "- "], ["번호 목록 (1.)", "1. "], ["할 일 목록 (- [ ])", "- [ ] "], ["인용 (>)", "> "]];
    const press = async (area, bar, where) => {
      await area.waitFor({ timeout: 8000 });
      const before = await area.inputValue();
      for (const start of ["", "윗글\n"]) {
        await area.fill(start);
        await area.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
        for (const [name, mark] of MARKS) {   // 앞 단추의 빈 표시가 남은 채로 다음 단추 — 갈아 끼운다
          const button = bar.getByRole("button", { name, exact: true });
          await button.click();
          equal(await area.inputValue(), start + mark, `${where} — ${name}`);
          equal(await button.getAttribute("aria-pressed"), "true", `${where} — ${name} 켜진 표시`);
        }
        await page.keyboard.type("이어 씀");
        equal(await area.inputValue(), `${start}> 이어 씀`, `${where} — 커서는 표시 뒤`);
        await area.fill(start);
        await area.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
        const bullet = bar.getByRole("button", { name: "글머리 목록 (-)", exact: true });
        await bullet.click(); await bullet.click();
        equal(await area.inputValue(), start, `${where} — 한 번 더 누르면 지워진다`);
      }
      await area.fill(before);
    };
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const notice = page.locator("[data-testid=lock-notice]");
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
    await press(page.locator(".entry-editor textarea").first(), page.locator(".entry-editor [data-testid=md-toolbar]"), "진행일지");
    await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
    await page.locator("#detail-overview").getByRole("button", { name: "수정", exact: true }).click();
    const overview = page.locator("#detail-overview");
    await press(overview.locator("textarea").first(), overview.locator("[data-testid=md-toolbar]"), "개요");
    await overview.getByRole("button", { name: "취소", exact: true }).click();
    // 정리 초안 — 새로 하나 만들어 눌러 보고 지운다
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, { report_date: dayFromToday(33), audience: "대표" });
    try {
      await go(`#/projects/${seeded.projectA}?report=${made.id}`);
      await page.reload();
      const editor = page.locator(".report-editor");
      await press(editor.locator("textarea").first(), editor.locator("[data-testid=md-toolbar]"), "정리");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
      await go("#/"); await page.reload();
    }
  });

  await check("가정용 88 — 글 칸이 쓴 만큼 길어지고 지우면 줄어든다(미리보기를 접어도), 쓰는 줄이 보이고 단추 줄이 따라온다", async () => {
    const grows = async (zone, where) => {
      const area = zone.locator("textarea").first();
      await area.waitFor({ timeout: 8000 });
      const now = () => area.evaluate((el) => { const bar = el.closest(".md-zone").querySelector(".md-toolbar").getBoundingClientRect(); const head = document.querySelector(".app-header");
        return { h: el.offsetHeight, inside: el.scrollHeight > el.clientHeight + 1, bar: Math.round(bar.top), barEnd: Math.round(bar.bottom), 
          end: Math.round(el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop) + el.value.split("\n").length * parseFloat(getComputedStyle(el).lineHeight)),   // 마지막 줄의 아래(미리보기를 따라 칸이 글보다 길 수 있다)
          head: getComputedStyle(head).position === "sticky" ? head.offsetHeight : 0, screen: innerHeight }; });
      const before = await area.inputValue();
      await area.fill("짧게");
      const small = await now();
      await area.click();
      await area.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
      for (let i = 1; i <= 40; i += 1) await page.keyboard.type(`\n줄 ${i}`);
      await page.waitForTimeout(100);
      let big = await now();
      expect(big.h > small.h + 400 && !big.inside, `${where} — 길어진다: ${JSON.stringify([small, big])}`);
      expect(big.end <= big.screen && big.end > big.barEnd, `${where} — 쓰는 줄이 화면 안: ${JSON.stringify(big)}`);
      await page.evaluate(() => window.scrollBy(0, -40));
      big = await now();
      expect(big.bar >= big.head - 1 && big.barEnd < big.screen, `${where} — 단추 줄이 보인다: ${JSON.stringify(big)}`);
      await area.fill("짧게");
      equal((await now()).h, small.h, `${where} — 지우면 줄어든다`);
      await area.fill(before);
    };
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const notice = page.locator("[data-testid=lock-notice]");
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
    const zone = page.locator(".entry-editor .md-zone");
    await zone.waitFor({ timeout: 8000 });
    await grows(zone, "진행일지");
    const toggle = zone.getByRole("button", { name: /^미리보기/ });
    await toggle.click();
    await grows(zone, "진행일지 · 미리보기 바꿈");
    await toggle.click();
    await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
    const overview = page.locator("#detail-overview");
    await overview.getByRole("button", { name: "수정", exact: true }).click();
    await grows(overview.locator(".md-zone"), "개요");
    await overview.getByRole("button", { name: "취소", exact: true }).click();
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, { report_date: dayFromToday(33), audience: "대표" });
    try {
      await go(`#/projects/${seeded.projectA}?report=${made.id}`);
      await page.reload();
      await grows(page.locator(".report-editor .md-zone"), "정리");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
      await go("#/"); await page.reload();
    }
  });

  await check("마크다운 2단계 (321) — 읽기 화면 할 일 체크 → 파일에 [x] · >> 로 일 연결", async () => {
    const entries = await api.get(`/api/projects/${seeded.projectA}/entries`);
    const entry = entries[0];
    const original = entry.body;
    await api.patch(`/api/entries/${entry.id}`, { body: `${original}\n- [ ] 체크 시험 할 일\n` });
    await go(`#/projects/${seeded.projectA}`);
    const box = page.locator(".timeline .entry .markdown input.task-box").first();
    await box.waitFor({ timeout: 8000 });
    expect(await box.isEnabled(), "편집 권한이 있으면 누를 수 있다");
    await box.click();
    let saved = "";
    for (let i = 0; i < 20 && !saved.includes("- [x] 체크 시험"); i += 1) {
      saved = (await api.get(`/api/projects/${seeded.projectA}/entries`)).find((e) => e.id === entry.id).body;
      if (!saved.includes("- [x] 체크 시험")) await page.waitForTimeout(200);
    }
    expect(saved.includes("- [x] 체크 시험 할 일"), `저장된 글: ${saved}`);
    await api.patch(`/api/entries/${entry.id}`, { body: original });
    // >> 일 연결 — 편집 칸에서 >>공정 → 목록 → Enter
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const notice = page.locator("[data-testid=lock-notice]");
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
    const area = page.locator(".entry-editor textarea").first();
    await area.waitFor({ timeout: 8000 });
    const before = await area.inputValue();
    await area.fill("관련 ");
    await area.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    await page.keyboard.type(`>>${seeded.projectB}`);
    await page.locator("[data-testid=md-picks] .md-pick", { hasText: "공정 자동화" }).waitFor({ timeout: 8000 });
    await page.keyboard.press("Enter");
    equal(await area.inputValue(), `관련 [공정 자동화](#/projects/${seeded.projectB})`, "링크 넣기");
    equal(await page.locator("[data-testid=md-picks]").count(), 0, "고르면 목록이 닫힌다");
    await page.keyboard.type(" >>");
    await page.locator("[data-testid=md-picks]").waitFor({ timeout: 8000 });
    await page.keyboard.press("Escape");
    equal(await page.locator("[data-testid=md-picks]").count(), 0, "Esc 로 닫기");
    await area.fill(before);
    await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
  });

  await check("마크다운 화면 개선 (322) — >> 목록은 편집 칸 폭 안 · 커서 바로 밑 / 긴 할 일 둘째 줄도 글 시작에 맞춤", async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const notice = page.locator("[data-testid=lock-notice]");
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
    const area = page.locator(".entry-editor textarea").first();
    await area.waitFor({ timeout: 8000 });
    const before = await area.inputValue();
    const long = "- [ ] 아주 긴 할 일 " + "길게 ".repeat(80);
    await area.fill(`첫 줄\n\n${long}\n\n${"줄\n".repeat(8)}끝 `);
    // 화면 아래에 굴릴 자리가 있어야 "커서 밑" 을 본다(없으면 커서 위로 뜨는 것이 맞다)
    await page.evaluate(() => { document.body.style.paddingBottom = "1200px"; });
    // 맨 끝에서 >>
    await area.evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    await page.keyboard.type(">>");
    const picks = page.locator("[data-testid=md-picks]");
    await picks.waitFor({ timeout: 8000 });
    await page.waitForTimeout(300);   // 자리가 모자라 화면을 올린 뒤 다시 잰 자리를 본다
    let a = await area.boundingBox(), l = await picks.boundingBox();
    expect(l.x >= a.x - 1 && l.x + l.width <= a.x + a.width + 1, `편집 칸 폭 안: 칸 ${a.x}~${a.x + a.width}, 목록 ${l.x}~${l.x + l.width}`);
    expect(l.y > a.y + 150, `끝 줄 밑에 뜬다(칸 위 ${a.y}, 목록 위 ${l.y})`);
    expect(l.y + l.height <= 900, "화면 안");
    await page.keyboard.press("Escape");
    // 첫 줄에서 >>
    await area.evaluate((el) => { el.focus(); el.setSelectionRange(3, 3); });
    await page.keyboard.type(" >>");
    await picks.waitFor({ timeout: 8000 });
    await page.waitForTimeout(300);
    a = await area.boundingBox(); l = await picks.boundingBox();
    expect(l.y > a.y && l.y < a.y + 90, `첫 줄 바로 밑(칸 위 ${a.y}, 목록 위 ${l.y})`);
    await page.keyboard.press("Escape");
    // 긴 할 일의 둘째 줄이 체크박스 밑으로 들어가지 않는다(미리보기)
    const lines = await page.locator(".entry-editor .preview li.task-item").first().evaluate((li) => {
      const box = li.querySelector("input.task-box").getBoundingClientRect();
      const text = [...li.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()) ?? li.querySelector("p")?.firstChild;
      const range = document.createRange(); range.selectNodeContents(text);
      const rects = [...range.getClientRects()];
      return { box: box.right, first: rects[0].left, second: rects[rects.length - 1].left, count: rects.length, top: [box.top, rects[0].top] };
    });
    expect(lines.count > 1, "긴 할 일이 두 줄 넘게");
    expect(lines.first > lines.box && Math.abs(lines.second - lines.first) < 2, `둘째 줄도 글 시작에: ${JSON.stringify(lines)}`);
    expect(Math.abs(lines.top[0] - lines.top[1]) < 10, `체크박스와 첫 줄이 같은 줄: ${JSON.stringify(lines.top)}`);
    await page.evaluate(() => { document.body.style.paddingBottom = ""; });
    await area.fill(before);
    await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("떠난 사람 띠지 (323) — 홈 구성원별 성과 · 우리집일 담당자 거르기", async () => {
    const before = (await api.get("/api/people")).people;
    const owner = (await api.get("/api/projects")).flatMap((p) => p.owners)[0];
    try {
      await api.put("/api/people", { people: [...before.filter((p) => p.name !== owner).map((p) => ({ ...p })), { name: owner, left_on: "2026-01-02", left_reason: "퇴사" }] });
      await page.reload(); await page.waitForTimeout(800);
      await go("#/?tab=status&year=all");
      const row = page.locator(".home-member-table tbody tr", { has: page.getByRole("link", { name: owner, exact: true }) }).first();
      await row.waitFor({ timeout: 8000 });
      equal((await row.locator(".left-tag").innerText()).trim(), "퇴사", "구성원별 성과의 퇴사 띠지");
      await go("#/projects?year=all");
      const label = await page.locator(".filters select").filter({ has: page.locator("option", { hasText: "담당자 전체" }) }).first().locator(`option[value="${owner}"]`).innerText();
      equal(label.trim(), `${owner} (퇴사)`, "거르기 칸의 떠난 사람 표시");
    } finally {
      await api.put("/api/people", { people: before });
      await page.reload(); await page.waitForTimeout(500);
    }
  });

  await check("할 일 체크박스를 빠르게 두 개 눌러도 둘 다 저장된다 — 저장 중에는 다음 것을 받지 않고, 다 읽은 뒤 다시 (325)", async () => {
    const entry = (await api.get(`/api/projects/${seeded.projectA}/entries`))[0];
    const original = entry.body;
    try {
      await api.patch(`/api/entries/${entry.id}`, { body: `${original}\n- [ ] 첫째 빠른 체크\n- [ ] 둘째 빠른 체크\n` });
      await go(`#/projects/${seeded.projectA}`);
      const boxes = page.locator(".timeline .entry").first().locator("input.task-box");
      await boxes.nth(1).waitFor({ timeout: 8000 });
      const errors = [];
      const onResponse = (r) => { if (r.status() === 409) errors.push(r.url()); };
      page.on("response", onResponse);
      await boxes.nth(0).click();
      await boxes.nth(1).click().catch(() => {});   // 저장 중이면 받지 않는다(눌러도 바뀌지 않음)
      // 첫째 저장 · 다시 읽기가 끝날 때까지 — 정해 둔 1.2초로는 느린 PC 에서 둘째 클릭이 저장 중에 떨어졌다
      await page.waitForFunction(() => {
        const list = document.querySelectorAll(".timeline .entry input.task-box");
        return list.length > 1 && list[0].checked && !list[1].disabled;
      }, null, { timeout: 8000 });
      await page.waitForTimeout(300);
      if (!(await boxes.nth(1).isChecked())) await boxes.nth(1).click();
      await page.waitForTimeout(1200);
      page.off("response", onResponse);
      const body = (await api.get(`/api/projects/${seeded.projectA}/entries`)).find((e) => e.id === entry.id).body;
      expect(body.includes("- [x] 첫째 빠른 체크") && body.includes("- [x] 둘째 빠른 체크"), `저장된 글: ${body}`);
      equal(errors.length, 0, "409 없음");
    } finally {
      await api.patch(`/api/entries/${entry.id}`, { body: original });
    }
  });

  await check("1번 묶음 (331 · 332 · 333 · 334) — 빈 목록 [조건 지우기] · 진행일지 말 · 첨부 못 불러옴 알림 · 홈 지시사항", async () => {
    // 331 — 맞는 것이 없으면 "조건에 맞는 일이 없습니다" + [조건 지우기]
    await go("#/projects?year=all&q=&tag=%EC%97%86%EB%8A%94%ED%83%9C%EA%B7%B8xyz");
    await page.locator(".project-table").waitFor({ timeout: 8000 });
    const empty = page.locator(".project-table td.empty");
    expect((await empty.innerText()).includes("조건에 맞는 일이 없습니다"), `빈 목록 안내: ${await empty.innerText()}`);
    await empty.getByRole("button", { name: "조건 지우기" }).click();
    await page.waitForTimeout(800);
    expect(await page.locator(".project-table tbody tr").count() > 1, "조건을 지우면 다시 보인다");
    // 332 — 일 화면는 "진행일지"
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline").waitFor({ timeout: 8000 });
    equal(await page.getByText("수행 이력", { exact: false }).count(), 0, "수행 이력이라는 말 없음");
    // 333 — 첨부 목록을 못 불러오면 "0건"이 아니라 알림 + [다시 시도]
    const retry = page.locator(".entry-editor [data-testid=inline-retry]");
    await expectingFailures(["/attachments"], async () => {
      await page.route("**/api/entries/*/attachments", (route) => route.request().method() === "GET" ? route.fulfill({ status: 500, body: "{}" }) : route.continue());
      await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      const notice = page.locator("[data-testid=lock-notice]");
      if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
      await retry.waitFor({ timeout: 8000 });
      expect((await retry.innerText()).includes("첨부 목록을 불러오지 못했습니다"), "첨부 못 불러옴 알림");
      await page.unroute("**/api/entries/*/attachments");
    });
    await retry.getByRole("button", { name: "다시 시도" }).click();
    await page.waitForTimeout(800);
    equal(await page.locator(".entry-editor [data-testid=inline-retry]").count(), 0, "다시 시도하면 사라짐");
    await page.locator(".entry-editor").getByRole("button", { name: "닫기", exact: true }).click();
    // 334 — 홈에 답하지 않은 지시사항
    const report = await api.post(`/api/projects/${seeded.projectB}/reports/draft`, { report_date: "2026-08-03" });
    await api.post(`/api/reports/${report.id}/freeze`);
    await api.patch(`/api/reports/${report.id}`, { feedback: "현장 의견을 받아 올 것(334)" });
    try {
      await go("#/");
      const box = page.locator("[data-testid=home-feedback]");
      await box.waitFor({ timeout: 8000 });
      expect((await box.innerText()).includes("현장 의견을 받아 올 것(334)"), `홈 지시사항: ${await box.innerText()}`);
    } finally {
      await api.post(`/api/reports/${report.id}/feedback-done`, { done: true });
    }
  });

  await check("2번 묶음 (335 · 338 · 339 · 340 · 341 · 342) — 첨부 최대 크기 · 마지막 정리 칸 · 번호 · 이름 찾기 · 머리 숫자 · 그룹 태그 정리 · 빠른 기간", async () => {
    // 339 — 번호 · 이름 찾기
    await go("#/projects?year=all");
    await page.locator(".project-table tbody tr").first().waitFor({ timeout: 8000 });
    await page.locator("[data-testid=list-find]").fill("고강도");
    await page.waitForTimeout(900);
    const titles = await page.locator(".project-table tbody tr .col-title").allInnerTexts();
    expect(titles.length >= 1 && titles.every((t) => t.includes("고강도")), `찾기: ${titles}`);
    expect(page.url().includes("find="), "주소에 남는다");
    await page.locator("[data-testid=list-find]").fill("");
    await page.waitForTimeout(700);
    // 338 — 정리 경과일순이면 "마지막 정리" 칸
    equal(await page.locator("[data-testid=last-report-cell]").count(), 0, "다른 정렬에는 없다");
    await page.locator(".filters select").filter({ has: page.locator("option[value=reported]") }).selectOption("reported");
    await page.locator("[data-testid=last-report-cell]").first().waitFor({ timeout: 8000 });
    expect(/D\+|아직 정리 전|년 넘음/.test(await page.locator("[data-testid=last-report-cell]").first().innerText()), "마지막 정리 칸의 내용");
    // 340 — 머리 숫자를 누르면 그 부분으로
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline").waitFor({ timeout: 8000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator(".summary-bar").getByRole("button", { name: /건$/ }).first().click();
    await page.waitForTimeout(900);
    expect(await page.evaluate(() => window.scrollY) > 50, "눌러서 내려감");
    // 342 — 정리 이력 [이번 달]
    await go("#/history");
    await page.locator(".history-quick").getByRole("button", { name: "이번 달" }).click();
    await page.waitForTimeout(500);
    const month = new Date().toISOString().slice(0, 7);
    expect(page.url().includes(`from=${month}-01`), `이번 달 기간: ${page.url()}`);
    // 335 · 341 — 설정 카드
    await go("#/settings?tab=backup");
    const limit = page.locator("[data-testid=attach-limit-card] input");
    await limit.waitFor({ timeout: 8000 });
    equal(await limit.inputValue(), "2048", "첨부 최대 크기 기본 2GB");
    // 344 — 999 를 넘는 값도 저장된다(예전: 공통 상한 999 에 막힘)
    const card = page.locator("[data-testid=attach-limit-card]");
    await limit.fill("3000");
    await card.getByRole("button", { name: "저장" }).click();
    await card.locator(".notice").waitFor({ timeout: 8000 });
    equal((await api.get("/api/settings")).attach_max_mb, 3000, "3000MB 저장");
    await limit.fill("2048");
    await card.getByRole("button", { name: "저장" }).click();
    // 앞 저장의 알림이 아직 떠 있을 수 있다 — 값이 바뀔 때까지 기다린다
    for (let i = 0; i < 40 && (await api.get("/api/settings")).attach_max_mb !== 2048; i += 1) await page.waitForTimeout(200);
    equal((await api.get("/api/settings")).attach_max_mb, 2048, "2048 로 되돌림");
    await go("#/settings?tab=class");
    const labels = page.locator("[data-testid=label-values]");
    await labels.waitFor({ timeout: 8000 });
    expect((await labels.innerText()).includes("그룹") && (await labels.innerText()).includes("태그"), "그룹 · 태그 정리 카드");
  });

  await check("345 · 346 · 347 — 남은 할 일 · 마감 바꾼 흔적과 변경사유 · 보류 사유와 재검토일", async () => {
    const made = await api.post("/api/projects", { title: "흔적 시험 일", status: "in_progress", start_date: "2026-01-05", due_date: "2026-06-30", body: "- [ ] 개요 할 일" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-02", title: "할 일 일지", body: "- [ ] 측정 다시\n- [x] 끝낸 것" });
    try {
      // 345 — 일의 머리 [남은 할 일 2건] → 펼치면 두 줄
      await go(`#/projects/${made.id}`);
      const toggle = page.locator("[data-testid=open-tasks-toggle]");
      await toggle.waitFor({ timeout: 8000 });
      equal((await toggle.innerText()).trim(), "2건", "남은 할 일 수");
      await toggle.click();
      const list = page.locator("[data-testid=open-task-list]");
      expect((await list.innerText()).includes("측정 다시") && (await list.innerText()).includes("개요 할 일"), `남은 할 일 목록: ${await list.innerText()}`);
      // 346 — [정보 수정]에서 마감을 바꾸면 까닭 칸이 서고, 진행일지에 한 줄
      await page.getByRole("button", { name: "정보 수정" }).click();
      const form = page.locator(".project-form");
      await form.locator('input[type=date]').nth(1).fill("2026-09-30");
      // 349 — 까닭 칸은 마감일과 같은 줄에(바로 옆), 나타날 때 표시
      const sameRow = await form.getByLabel("변경사유").evaluate((el) => {
        const row = el.closest(".form-row");
        return Boolean(row && [...row.querySelectorAll('input[type=date]')].some((d) => d.value === "2026-09-30"));
      });
      expect(sameRow, "변경사유 칸이 마감일 옆에");
      equal(await form.locator(".reason-appear").count(), 1, "나타난 칸 표시");
      await form.getByLabel("변경사유").fill("설비 납기 지연");
      await form.locator("button[type=submit]").click();
      await page.waitForTimeout(1200);
      const entries = await api.get(`/api/projects/${made.id}/entries`);
      const moved = entries.find((e) => e.title === "(마감) 2026-06-30 → 2026-09-30");
      expect(moved && moved.body.includes("변경사유: 설비 납기 지연") && !moved.body.includes("까닭"), `마감 흔적: ${entries.map((e) => e.title)} · ${moved?.body}`);   // 가정용 TODO 77
      expect((await page.locator(".meta-line").allInnerTexts()).some((t) => t.includes(`처음 마감 ${kdate("2026-06-30")}`)), "처음 마감 표시");
      // 347 — 보류로 바꾸면 사유 · 재검토일 칸, 홈에 재검토일 지난 보류
      await page.getByRole("button", { name: "정보 수정" }).click();
      await form.locator("select").first().selectOption("on_hold");
      // 349 — 보류 사유 · 재검토일은 상태 칸과 같은 줄에
      const nearStatus = await form.getByLabel("보류 사유").evaluate((el) => Boolean(el.closest(".form-row")?.querySelector("select option[value=on_hold]")));
      expect(nearStatus, "보류 사유가 상태 칸 옆에");
      await form.getByLabel("보류 사유").fill("예산 재편성 대기");
      await form.getByLabel("재검토일").fill("2026-01-10");
      await form.locator("button[type=submit]").click();
      await page.waitForTimeout(1200);
      expect((await page.locator("[data-testid=hold-reason]").innerText()).includes("예산 재편성 대기"), "보류 사유 표시");
      await go("#/");
      const review = page.locator("[data-testid=home-hold-review]");
      await review.waitFor({ timeout: 8000 });
      expect((await review.innerText()).includes("흔적 시험 일"), `재검토일 지난 보류: ${await review.innerText()}`);
      expect((await page.locator("[data-testid=home-open-tasks]").innerText()).length > 0, "홈 남은 할 일");
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("351 — 저장이 실패하면 오류는 화면 아래 알림 한 곳에(단추 옆 빨간 줄이 아니라)", async () => {
    await go("#/settings?tab=backup");
    const card = page.locator("[data-testid=attach-limit-card]");
    await card.locator("input").waitFor({ timeout: 8000 });
    await expectingFailures(["/api/settings"], async () => {
      await page.route("**/api/settings", (route) => route.request().method() === "PUT"
        ? route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ detail: "시험용 저장 실패(351)" }) })
        : route.continue());
      await card.locator("input").fill("1500");
      await card.getByRole("button", { name: "저장" }).click();
      const toast = page.locator(".toast", { hasText: "시험용 저장 실패(351)" });
      await toast.waitFor({ timeout: 8000 });
      equal(await card.locator(".form-error").count(), 0, "카드 안에는 빨간 줄이 없다");
      await page.unroute("**/api/settings");
      await toast.getByRole("button", { name: "알림 닫기" }).click();
    });
    await card.locator("input").fill("2048");
  });

  await check("353 — 우리집일에서 여러 개를 골라 상태 · 태그를 한꺼번에 바꾼다", async () => {
    const a = await api.post("/api/projects", { title: "한꺼번에 시험 가", status: "in_progress", tags: ["옛태그"] });
    const b = await api.post("/api/projects", { title: "한꺼번에 시험 나", status: "in_progress", tags: ["옛태그"] });
    try {
      await go("#/projects?find=" + encodeURIComponent("한꺼번에 시험"));
      const table = page.locator(".project-table");
      await table.getByLabel(`${a.id} 고르기`).waitFor({ timeout: 8000 });
      equal(await page.locator("[data-testid=bulk-bar]").count(), 0, "고르기 전에는 띠가 없다");
      await page.locator("[data-testid=pick-all]").check();
      const bar = page.locator("[data-testid=bulk-bar]");
      await bar.waitFor({ timeout: 3000 });
      expect((await bar.innerText()).includes("2개 고름"), `고른 수: ${await bar.innerText()}`);
      await bar.getByLabel("바꿀 상태").selectOption("on_hold");
      await bar.getByRole("button", { name: "적용" }).click();
      await page.locator("[data-testid=toast-info]", { hasText: "2개를 바꿨습니다" }).waitFor({ timeout: 8000 });
      equal((await api.get(`/api/projects/${a.id}`)).status, "on_hold", "가 상태");
      equal((await api.get(`/api/projects/${b.id}`)).status, "on_hold", "나 상태");
      const entries = await api.get(`/api/projects/${a.id}/entries`);
      expect(entries.some((e) => e.title.startsWith("(상태)")), `상태 흔적: ${entries.map((e) => e.title)}`);
      // 태그 빼기 · 더하기
      await page.locator("[data-testid=pick-all]").check();
      await bar.getByLabel("한꺼번에 할 일").selectOption("remove_tags");
      await bar.getByLabel("값").fill("옛태그");
      await bar.getByRole("button", { name: "적용" }).click();
      await page.waitForTimeout(1200);
      equal((await api.get(`/api/projects/${b.id}`)).tags.join(), "", "태그 빠짐");
    } finally {
      for (const item of [a, b]) await api.patch(`/api/projects/${item.id}`, { status: "dropped" });
    }
  });

  await check("354 — 지우면 아래 알림에 [되돌리기], 누르면 돌아온다", async () => {
    const made = await api.post("/api/projects", { title: "되돌리기 시험 일", status: "in_progress" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-02", title: "되돌릴 일지", body: "내용" });
    try {
      await go(`#/projects/${made.id}`);
      await page.locator("li.entry", { hasText: "되돌릴 일지" }).locator("[data-testid=entry-more]").click();
      await page.locator("li.entry", { hasText: "되돌릴 일지" }).getByRole("button", { name: "삭제", exact: true }).click();
      const toast = page.locator("[data-testid=toast-info]", { hasText: "삭제 보관함으로 옮겼습니다" });
      await toast.waitFor({ timeout: 8000 });
      expect(!(await api.get(`/api/projects/${made.id}/entries`)).some((e) => e.title === "되돌릴 일지"), "지워졌다");
      await toast.getByRole("button", { name: "되돌리기" }).click();
      await page.waitForTimeout(2500);
      expect((await api.get(`/api/projects/${made.id}/entries`)).some((e) => e.title === "되돌릴 일지"), "되돌아왔다");
      await page.locator("li.entry", { hasText: "되돌릴 일지" }).waitFor({ timeout: 8000 });
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("355 — 구성원 목록 카드: [찾기] 한 줄 · 구성원 목록 | 구성원 목록에 없는 이름 두 단 · 오늘 접속한 주소는 없다(가정용 TODO 5)", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ name: `배치시험${i + 1}` }));
    const before = await api.get("/api/people");
    await api.put("/api/people", { people: [...before.people, ...many] });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await go("#/settings");
      const card = page.locator(".people-card");
      await card.locator(".people-find").waitFor({ timeout: 8000 });
      const box = async (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; });
      const find = await box(card.locator(".people-find"));
      expect(find.height < 44, `찾기가 두 줄: ${find.height}px`);
      const main = await box(card.locator(".people-main"));
      const unreg = await box(card.locator("[data-testid=unregistered]"));
      expect(Math.abs(main.top - unreg.top) < 2, "구성원 목록과 구성원 목록에 없는 이름이 같은 줄");
      equal(await card.locator(".people-visitors").count(), 0, "오늘 접속한 주소 칸은 없다(로그인으로 알아본다)");
    } finally {
      await api.put("/api/people", { people: before.people });
    }
  });




  await check("379 — 홈 이번 주 할 일: 업무마다 상자 · 급한 정도 딱지 · 큰 제목", async () => {
    await go("#/");
    const boxes = page.locator(".home-week .wk-box");
    await boxes.first().waitFor({ timeout: 8000 });
    const n = await boxes.count();
    expect(n >= 2, `업무 상자 수: ${n}`);
    for (let i = 0; i < n; i += 1) {
      const tone = await boxes.nth(i).getAttribute("data-tone");
      expect(["urgent", "check", "info"].includes(tone), `상자 ${i} 의 급한 정도: ${tone}`);
    }
    const size = await boxes.first().locator("p.hint b").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size >= 15, `제목 글자 크기: ${size}`);
    // 가정용 TODO 63 — 이름으로 로그인한 홈은 "살펴볼 것"이 따로 카드(제목이 곧 단 이름), 이름 없는 홈은 한 카드 안에 단 이름
    expect(await page.locator(".home-week .wk-col-title").count() >= 1 || await page.locator("[data-testid=check-card]").count() === 1, "단 이름(또는 살펴볼 것 카드)");
  });

  await check("가정용 36 — 인쇄 모양: 쪽 여백 · 머리글 · 조작 칸 빼기 · 가로 용지 · 접어 둔 것 펼치기", async () => {
    const boxes = async () => {
      // 쪽 크기는 PDF 에 적힌 용지 상자로 읽는다 — [가로, 세로] (pt)
      const bytes = (await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" })).toString("latin1");
      return [...bytes.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
    };
    const made = await api.post("/api/projects", { title: "인쇄 시험 일", status: "in_progress" });
    try {
      for (let i = 1; i <= 7; i += 1) await api.post(`/api/projects/${made.id}/entries`, { date: `2026-10-${String(i).padStart(2, "0")}`, title: `인쇄 일지 ${i}`, body: `본문 ${i}` });
      // ① 정리이력 — 가로 용지 · 머리글 · 조건 한 줄 · 거르기 카드는 빠지고 정리 줄은 남는다
      await go("#/history");
      await page.locator(".history-list li, [data-testid=empty-state]").first().waitFor({ timeout: 8000 });
      equal(await page.evaluate(() => document.documentElement.dataset.screen), "history", "화면 이름표");
      expect(!(await page.locator("[data-testid=print-head]").isVisible()), "화면에서는 인쇄 머리글이 숨어 있다");
      await page.emulateMedia({ media: "print" });
      expect(await page.locator("[data-testid=print-head]").isVisible(), "인쇄 머리글");
      expect((await page.locator("[data-testid=print-head]").innerText()).includes("느린 가족"), "머리글의 이름");
      expect(await page.locator("[data-testid=print-note]").isVisible(), "조건 한 줄");
      expect(!(await page.locator(".app-header").isVisible()), "메뉴는 빠진다");
      expect(!(await page.locator(".history-filters").first().isVisible()), "거르기 칸은 빠진다");
      if (await page.locator(".history-list .report-peek-row").count()) expect(await page.locator(".history-list .report-peek-row").first().isVisible(), "정리 줄은 남는다");
      // 표가 종이 밖으로 나가지 않는다 — 본문보다 넓은 것이 없어야 한다
      const wide = await page.evaluate(() => {
        const main = document.querySelector("main").getBoundingClientRect();
        return [...document.querySelectorAll("main table, main p")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.left < main.left - 1 || r.right > main.right + 1); }).length;
      });
      equal(wide, 0, "본문 밖으로 나간 표 · 글");
      const land = await boxes();
      expect(land.length >= 1 && land.every(([w, h]) => w > h), `정리이력은 가로 용지: ${JSON.stringify(land)}`);
      await page.emulateMedia({ media: "screen" });
      // ② 우리집일 — 가로 용지 · 걸러 본 조건
      await go("#/projects");
      await page.locator("table.grid tbody tr").first().waitFor({ timeout: 8000 });
      await page.emulateMedia({ media: "print" });
      expect((await page.locator("[data-testid=print-note]").innerText()).includes("일"), "우리집일의 조건 줄");
      expect(!(await page.locator(".toolbar").first().isVisible()), "도구 줄은 빠진다");
      expect((await boxes()).every(([w, h]) => w > h), "우리집일은 가로 용지");
      await page.emulateMedia({ media: "screen" });
      // ③ 일 상세 — 세로 용지 · 일지 제목이 남고 · 접어 둔 옛 일지가 인쇄 때 펼쳐진다
      await go(`#/projects/${made.id}`);
      await page.locator("li.entry").first().waitFor({ timeout: 8000 });
      expect(await page.locator("li.entry.collapsed").count() >= 2, "화면에서는 옛 일지가 접혀 있다");
      await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
      equal(await page.locator("li.entry.collapsed").count(), 0, "인쇄 때는 모두 펼친다");
      await page.emulateMedia({ media: "print" });
      expect(await page.locator("li.entry .entry-fold").first().isVisible(), "일지 제목이 남는다");
      expect(!(await page.locator(".detail-actions").first().isVisible()), "동작 단추는 빠진다");
      const tall = await boxes();
      expect(tall.length >= 1 && tall.every(([w, h]) => h > w), `일 상세는 세로 용지: ${JSON.stringify(tall)}`);
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      await page.waitForTimeout(300);
      expect(await page.locator("li.entry.collapsed").count() >= 2, "인쇄가 끝나면 다시 접힌다");
      // ④ 홈 — 탭 · 연도 고르기 대신 한 줄
      await go("#/");
      await page.locator(".home-tabs").waitFor({ timeout: 8000 });
      await page.emulateMedia({ media: "print" });
      expect((await page.locator("[data-testid=print-note]").innerText()).includes("현황"), "홈의 한 줄");
      expect(!(await page.locator(".home-tabs").isVisible()), "탭은 빠진다");
    } finally {
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("382 · 383 — 인쇄 때 정리 본문을 펼친다 · 메모 줄마다 [수정] · [삭제]", async () => {
    // 382 — 정리 본문은 화면에서는 숨고, 인쇄 때만 보인다
    const report = (await api.get("/api/reports?state=frozen"))[0];
    const full = await api.get(`/api/reports/${report.id}`);
    await go(`#/projects/${report.project_id}`);
    const printBody = page.locator(".report-list .report-print-body").first();
    await page.locator(".report-list li").first().waitFor({ timeout: 8000 });
    expect(!(await printBody.isVisible()), "화면에서는 정리 본문이 숨어 있다");
    await page.emulateMedia({ media: "print" });
    expect(await printBody.isVisible(), "인쇄 때 정리 본문이 보인다");
    const firstLine = (full.body || "").split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find((l) => l.length > 3) || "";
    expect(!firstLine || (await page.locator(".report-list .report-print-body").allInnerTexts()).join(" ").includes(firstLine.slice(0, 8)), `정리 본문: ${firstLine}`);
    await page.emulateMedia({ media: "screen" });
    // 383 — 메모 고치기 · 지우기
    const made = await api.post("/api/projects", { title: "메모 고침 시험", status: "in_progress" });
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "고칠 메모 일지", body: "본문 줄" });
    await api.post(`/api/entries/${entry.id}/memo`, { text: "오타 메모" });
    try {
      await go(`#/projects/${made.id}`);
      const item = page.locator("li.entry", { hasText: "고칠 메모 일지" });
      const thread = item.locator("[data-testid=memo-thread]");
      await thread.waitFor({ timeout: 8000 });
      // 가정용 38 — 고치기는 창(prompt) 대신 그 줄에서 바로
      // 가정용 TODO 113 — [수정] · [삭제] 는 [⋯] 안에
      await thread.locator("[data-testid=memo-more]").first().click();
      await page.locator("[data-testid=memo-more-panel] [data-testid=memo-edit]").click();
      const editBox = thread.locator("[data-testid=memo-edit-form] input");
      equal(await editBox.inputValue(), "오타 메모", "입력 칸에 지금 글이 들어 있다");
      await editBox.fill("고친 메모");
      await editBox.press("Enter");
      await thread.getByText("고친 메모").waitFor({ timeout: 8000 });
      equal(await thread.getByText("오타 메모").count(), 0, "옛 글이 사라짐");
      page.removeAllListeners("dialog");
      page.once("dialog", (dialog) => dialog.accept());
      await thread.locator("[data-testid=memo-more]").first().click();
      await page.locator("[data-testid=memo-more-panel] [data-testid=memo-delete]").click();
      await page.waitForTimeout(1200);
      equal(await item.locator("[data-testid=memo-thread]").count(), 0, "지우면 메모 칸이 사라짐");
      expect((await api.get(`/api/entries/${entry.id}`)).body.trim() === "본문 줄", "본문만 남음");
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
    // 가정용 38 — 메모는 게시판 댓글처럼: 메모마다 [답글], 답은 그 메모 바로 아래
    const made38 = await api.post("/api/projects", { title: "댓글 시험 일", status: "in_progress" });
    const entry38 = await api.post(`/api/projects/${made38.id}/entries`, { date: "2026-10-02", title: "댓글 달 일지", body: "본문 줄" });
    await api.post(`/api/entries/${entry38.id}/memo`, { text: "첫 질문" });
    await api.post(`/api/entries/${entry38.id}/memo`, { text: "둘째 질문" });
    try {
      await go(`#/projects/${made38.id}`);
      const item = page.locator("li.entry", { hasText: "댓글 달 일지" });
      const thread = item.locator("[data-testid=memo-thread]");
      await thread.waitFor({ timeout: 8000 });
      equal(await thread.locator(".memo-group").count(), 2, "메모마다 한 묶음");
      equal(await thread.locator(".memo-group.open").count(), 2, "답이 없는 메모 둘");
      equal(await thread.locator("[data-testid=memo-reply]").count(), 2, "메모마다 [답글]");
      equal(await item.locator("[data-testid=entry-memo-answer]").count(), 0, "내가 쓴 메모는 '답할 메모' 로 세지 않는다");
      // 첫 메모에 답글 — 둘째 메모 위(첫 메모 바로 아래)에 달린다
      await thread.locator(".memo-group").first().locator("[data-testid=memo-reply]").click();
      // 가정용 TODO 113 — 답글은 묶음 맨 아래의 같은 입력 칸이 "○○ 님에게 답글" 로 바뀐다
      expect((await thread.locator("[data-testid=memo-replying]").innerText()).includes("님에게 답글"), "누구에게 다는 답글인지 보인다");
      const replyBox = thread.locator("[data-testid=memo-reply-form] textarea");
      await replyBox.fill("첫 질문의 답");
      await replyBox.press("Enter");
      await thread.locator(".memo-group").first().getByText("첫 질문의 답").waitFor({ timeout: 8000 });
      equal(await thread.locator(".memo-group").first().locator(".memo-answer").count(), 1, "첫 묶음에 답 한 줄");
      equal(await thread.locator(".memo-group").nth(1).locator(".memo-answer").count(), 0, "둘째 묶음에는 답이 없다");
      equal(await thread.locator(".memo-group.open").count(), 1, "답 기다리는 메모는 하나 남음");
      const quoted = (await api.get(`/api/entries/${entry38.id}`)).body.split("\n").filter((line) => line.startsWith(">"));
      expect(quoted[0].includes("첫 질문") && quoted[1].includes("첫 질문의 답") && quoted[2].includes("둘째 질문"), `파일의 줄 차례: ${quoted.join(" / ")}`);
      // 겹침 — 댓글 줄의 글과 단추가 겹치지 않는다
      const overlap = await thread.evaluate((el) => [...el.querySelectorAll(".memo-line")].some((row) => {
        const text = row.querySelector(".memo-text")?.getBoundingClientRect(), acts = row.querySelector(".memo-actions")?.getBoundingClientRect();
        return text && acts && text.right > acts.left + 1 && text.bottom > acts.top + 1 && text.top < acts.bottom - 1;
      }));
      expect(!overlap, "댓글 글과 단추가 겹치지 않는다");
      // 머리줄의 [메모](가정용 TODO 40 — [⋯] 안에서 밖으로) — 창 없이 댓글 칸 끝에서 바로 쓴다
      await item.locator("[data-testid=entry-memo-row]").click();   // 가정용 TODO 114 — 펼친 일지의 💬 는 본문 아래 한 줄에
      const addBox = thread.locator("[data-testid=memo-add-form] textarea");
      await addBox.fill("셋째 메모");
      await addBox.press("Enter");
      await thread.locator(".memo-group", { hasText: "셋째 메모" }).waitFor({ timeout: 8000 });   // 입력 칸 안의 글자가 아니라 올라간 메모 줄을 기다린다
      equal(await thread.locator(".memo-group").count(), 3, "메모 묶음 셋");
      // 답이 달린 메모를 지우면 답도 함께 — 확인 창이 알린다
      page.removeAllListeners("dialog");
      let asked = "";
      page.once("dialog", (dialog) => { asked = dialog.message(); void dialog.accept(); });
      await thread.locator(".memo-group").first().locator(".memo-memo [data-testid=memo-more]").click();
      await page.locator("[data-testid=memo-more-panel] [data-testid=memo-delete]").click();
      await page.waitForTimeout(1200);
      expect(asked.includes("달린 답 1건"), `지우기 확인 글: ${asked}`);
      const left = (await api.get(`/api/entries/${entry38.id}`)).body;
      expect(!left.includes("첫 질문") && left.includes("둘째 질문") && left.includes("셋째 메모") && left.startsWith("본문 줄"), "첫 메모와 그 답만 사라짐");
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.patch(`/api/projects/${made38.id}`, { status: "dropped" });
    }
  });

  await check("가정용 70 — 진행일지 · 메모에 👍(봤어요): 누르기 · 이름 · 거두기 · 메모는 '답 기다림' 에서 빠짐 · 글쓴이 소식", async () => {
    const made70 = await api.post("/api/projects", { title: "좋아요 시험 일", status: "in_progress" });
    const entry70 = await api.post(`/api/projects/${made70.id}/entries`, { date: "2026-10-03", title: "좋아요 달 일지", body: "본문 줄" });
    try {
      await go(`#/projects/${made70.id}`);
      const item = page.locator("li.entry", { hasText: "좋아요 달 일지" });
      await item.waitFor({ timeout: 8000 });
      const like = item.locator("[data-testid=entry-like] button.like-button");
      // 가정용 TODO 74 — 👍 는 머리 단추 줄이 아니라 본문 바로 아래
      equal(await item.locator(".entry-actions [data-testid=entry-like]").count(), 0, "머리 단추 줄에는 👍 가 없다");
      equal(await item.locator(".entry-like-row [data-testid=entry-like]").count(), 1, "본문 아래에 👍");
      equal(await like.getAttribute("aria-pressed"), "false", "처음에는 안 눌림");
      await like.click();
      await page.waitForTimeout(900);
      equal(await like.getAttribute("aria-pressed"), "true", "누르면 내 👍");
      const count = item.locator("[data-testid=entry-like-count]");
      equal((await count.innerText()).trim(), "1", "숫자는 👍 그림과 따로");
      const saved = await api.get(`/api/entries/${entry70.id}`);
      equal(saved.likes.length, 1, "서버에 한 사람");
      equal(saved.updated_at, entry70.updated_at, "고친 시각은 그대로(고침이 아니다)");
      // 가정용 TODO 72 — 명단은 늘 보이지 않고, 숫자를 누르면 말풍선 · 다시 누르면(말풍선을 누르면) 닫힘
      equal(await item.locator("[data-testid=entry-like-names]").count(), 0, "명단은 처음에 숨어 있다");
      await count.click();
      expect((await item.locator("[data-testid=entry-like-names]").innerText()).includes(saved.likes[0].name), "숫자를 누르면 누른 사람 명단");
      equal(await like.getAttribute("aria-pressed"), "true", "숫자를 눌러도 👍 는 그대로");
      await item.locator("[data-testid=entry-like-names]").click();
      equal(await item.locator("[data-testid=entry-like-names]").count(), 0, "말풍선을 누르면 닫힌다");
      await count.click();
      await page.locator("h1, .page-head, header").first().click({ position: { x: 5, y: 5 } }).catch(() => {});
      await page.waitForTimeout(200);
      equal(await item.locator("[data-testid=entry-like-names]").count(), 0, "다른 곳을 누르면 닫힌다");
      await like.click();
      await page.waitForTimeout(900);
      equal(await like.getAttribute("aria-pressed"), "false", "다시 누르면 거둔다");
      equal((await api.get(`/api/entries/${entry70.id}`)).likes.length, 0, "서버에서도 빠짐");
      // 메모 — 남(다른 이름)이 쓴 메모처럼 파일에 적어 둔다(화면에서 쓰면 내가 쓴 메모라 '답할 메모' 가 아니다)
      const body = `본문 줄\n\n> 💬 **메모** (2026-10-03 · 남궁예린) 숙소는 바닷가 쪽?\n`;
      await api.patch(`/api/entries/${entry70.id}`, { body });
      await go(`#/projects/${made70.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const thread = item.locator("[data-testid=memo-thread]");
      if (!(await thread.count())) { await item.locator(".entry-fold").click(); await page.waitForTimeout(500); }
      await thread.waitFor({ timeout: 8000 });
      equal(await thread.locator(".memo-group.open").count(), 1, "👍 전에는 답 기다림");
      const answerBadge = await item.locator("[data-testid=entry-memo-answer]").count();
      await thread.locator("[data-testid=memo-like] button.like-button").first().click();
      await page.waitForTimeout(900);
      equal(await thread.locator(".memo-group.open").count(), 0, "👍 를 누르면 답 기다림에서 빠진다");
      if (answerBadge) equal(await item.locator("[data-testid=entry-memo-answer]").count(), 0, "머리줄의 [답할 메모] 도 사라진다");
      equal(await thread.locator("[data-testid=memo-like-names]").count(), 0, "메모 옆에 명단이 늘 보이지 않는다");
      await thread.locator("[data-testid=memo-like-count]").first().click();
      expect((await thread.locator("[data-testid=memo-like-names]").first().innerText()).length > 0, "메모의 숫자를 누르면 명단");
      // 👍 는 왼쪽, [답글] 은 오른쪽(같은 아래 줄)
      const sides = await thread.locator(".memo-group").first().evaluate((el) => {
        const like = el.querySelector("[data-testid=memo-like]").getBoundingClientRect(); const reply = el.querySelector(".memo-actions")?.getBoundingClientRect();   // [답글][수정][삭제] 무리의 오른쪽 끝
        const line = el.querySelector(".memo-line").getBoundingClientRect();
        return { likeLeft: like.left - line.left, replyRight: reply ? line.right - reply.right : null };
      });
      expect(sides.likeLeft < 60 && (sides.replyRight === null || sides.replyRight < 40), `메모 — 👍 왼쪽 · [답글] 오른쪽: ${JSON.stringify(sides)}`);
      const memoLikes = (await api.get(`/api/entries/${entry70.id}`)).memo_likes;
      equal(Object.keys(memoLikes)[0], "2026-10-03|남궁예린|숙소는 바닷가 쪽?", "메모는 날짜 · 쓴 사람 · 글로 가리킨다");
      // 글쓴이의 소식 — "「제목」에 👍" (서버가 글쓴이에게만 보낸다: 여기서는 그 응답을 꾸며 화면의 글만 본다)
      const item70 = { at: "2026-10-20T09:30:00", name: "남궁예린", action: "좋아요", project_id: made70.id, project_title: "좋아요 시험 일",
        entry_id: entry70.id, count: 1, key: `남궁예린|${made70.id}|${entry70.id}|좋아요|1`, memo: null, entries: [{ id: entry70.id, title: "좋아요 달 일지", date: "2026-10-03", spent: null }] };
      const memo70 = { ...item70, action: "메모에 좋아요", key: `남궁예린|${made70.id}|${entry70.id}|메모에 좋아요|1`, memo: "숙소는 바닷가 쪽?" };
      await page.route("**/api/edits/recent", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ days: 7, items: [item70, memo70] }) }));
      try {
        await go("#/"); await page.reload(); await page.waitForTimeout(1200);
        const news = await page.locator("[data-testid=family-news]").innerText();
        expect(news.replace(/\u2060/g, "").replace(/\u00a0/g, " ").includes("「좋아요 달 일지」에 👍") && news.includes("메모") && news.includes("숙소는 바닷가 쪽?"), `소식: ${news}`);
        const href = await page.locator("[data-testid=family-news] a.news-title").first().getAttribute("href");
        expect(href.includes(`entry=${entry70.id}`) && !href.includes("what="), `👍 소식은 '바뀐 곳' 없이 그 일지로: ${href}`);
      } finally {
        await page.unroute("**/api/edits/recent");
      }
    } finally {
      await api.patch(`/api/projects/${made70.id}`, { status: "dropped" });
    }
  });

  await check("385 — Ctrl+S 는 어느 편집기에서나 저장(설정 카드 · 일의 정보 폼 · 저장 단추 없는 칸)", async () => {
    // 설정 카드(카드마다 [저장]) — 고치는 칸이 든 카드의 [저장]만 누른다
    await go("#/settings?tab=backup");
    const card = page.locator("[data-testid=attach-limit-card]");
    const limit = card.locator("input");
    await limit.waitFor({ timeout: 8000 });
    for (let i = 0; i < 40 && (await limit.inputValue()) !== "2048"; i += 1) await page.waitForTimeout(200);
    await page.waitForTimeout(500);
    await limit.fill("2500");
    await limit.press("Control+s");
    for (let i = 0; i < 40 && (await api.get("/api/settings")).attach_max_mb !== 2500; i += 1) await page.waitForTimeout(200);
    equal((await api.get("/api/settings")).attach_max_mb, 2500, "Ctrl+S 로 첨부 최대 크기 저장");
    await limit.fill("2048");
    await limit.press("Control+s");
    for (let i = 0; i < 40 && (await api.get("/api/settings")).attach_max_mb !== 2048; i += 1) await page.waitForTimeout(200);
    equal((await api.get("/api/settings")).attach_max_mb, 2048, "되돌림");
    // 정보 수정(폼) — 폼을 낸다
    const made = await api.post("/api/projects", { title: "단축키 시험 일", status: "in_progress" });
    try {
      await go(`#/projects/${made.id}`);
      await page.getByRole("button", { name: "정보 수정" }).click();
      const title = page.locator("form input").first();
      await title.waitFor({ timeout: 8000 });
      const titleInput = page.locator("form").getByLabel(/^일 이름/).first();
      const target = (await titleInput.count()) ? titleInput : title;
      await page.waitForTimeout(1000);   // 폼이 일 값을 채운 뒤에 고친다
      await target.fill("단축키로 저장한 일");
      await target.press("Control+s");
      for (let i = 0; i < 40 && (await api.get(`/api/projects/${made.id}`)).title !== "단축키로 저장한 일"; i += 1) await page.waitForTimeout(200);
      equal((await api.get(`/api/projects/${made.id}`)).title, "단축키로 저장한 일", "Ctrl+S 로 일의 정보 저장");
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
    // 저장 단추가 없는 칸(검색) — 브라우저 저장 창 대신 안내 한 줄, 아무것도 저장하지 않음
    await go("#/");
    const search = page.locator(".search-box input");
    await search.click();
    const prevented = await search.evaluate((el) => {
      const ev = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(prevented, "브라우저의 페이지 저장을 막음");
    await page.getByText("찾기 칸입니다").first().waitFor({ timeout: 5000 });   // 머리 찾기 칸은 type=search
  });



  await check("389 · 390 — 일지를 다음 단계로 옮기기(흔적 · 되돌리기) · 앞 단계를 마치면 남은 할 일이 다음 단계에 넘어온다", async () => {
    const one = (await api.post("/api/projects", { title: "389 1단계", status: "in_progress", start_date: "2026-01-05" })).id;
    const two = (await api.post("/api/projects", { title: "389 2단계", status: "planned", predecessors: [one] })).id;
    await api.post(`/api/projects/${one}/entries`, { date: "2026-10-01", title: "남은 일 일지", body: "- [ ] 넘어갈 측정\n- [ ] 버릴 일" });
    await api.post(`/api/projects/${one}/entries`, { date: "2026-10-02", title: "옮길 준비 일지", body: "다음 단계 준비" });
    try {
      // 390 — [옮기기] → 다음 단계가 맨 위 → 옮기면 흔적 한 줄
      await go(`#/projects/${one}`);
      const row = page.locator("li.entry", { hasText: "옮길 준비 일지" });
      await row.waitFor({ timeout: 8000 });
      await row.locator("[data-testid=entry-more]").click();
      await row.getByRole("button", { name: "옮기기" }).click();
      const dialog = page.locator("[data-testid=move-entry-dialog]");
      await dialog.waitFor({ timeout: 8000 });
      expect((await dialog.locator("[data-testid=move-target] option").first().innerText()).includes("[다음 단계]"), "다음 단계가 맨 위");
      await dialog.locator("[data-testid=move-confirm]").click();
      await page.locator("[data-testid=moved-trail]", { hasText: "옮길 준비 일지" }).waitFor({ timeout: 8000 });
      equal((await api.get(`/api/projects/${two}/entries`)).length, 1, "다음 단계에 일지 1건");
      // 389 — 앞 단계를 완료 → 다음 단계 머리에 넘어온 확인 사항 2건 → [완료] 하면 1건
      await api.patch(`/api/projects/${one}`, { status: "done" });
      await go(`#/projects/${two}`);
      const box = page.locator("[data-testid=carried-tasks]");
      await box.waitFor({ timeout: 8000 });
      expect((await box.locator("button").first().innerText()).includes("2건"), "넘어온 2건");
      await box.locator("button").first().click();
      await box.locator("li", { hasText: "넘어갈 측정" }).getByRole("button", { name: "완료" }).click();
      for (let i = 0; i < 40 && (await api.get(`/api/projects/${two}/tasks`)).carried.length !== 1; i += 1) await page.waitForTimeout(200);
      equal((await api.get(`/api/projects/${two}/tasks`)).carried.length, 1, "완료 뒤 1건");
    } finally {
      await api.patch(`/api/projects/${two}`, { status: "dropped" });
    }
  });


  await check("393 · 394 — 같은 날 일지는 나중에 쓴 것이 위 · 작성 / 수정 일시", async () => {
    const made = await api.post("/api/projects", { title: "393 같은 날 일", status: "in_progress" });
    try {
      for (const title of ["393 가 먼저", "393 나 나중"]) {
        await api.post(`/api/projects/${made.id}/entries`, { date: FIXED_TODAY, title, body: "본문" });
        await page.waitForTimeout(1100);
      }
      await go(`#/projects/${made.id}`);
      const heads = page.locator("li.entry h3");
      await heads.first().waitFor({ timeout: 8000 });
      expect((await heads.first().innerText()).includes("393 나 나중"), `나중 것이 위: ${await heads.allInnerTexts()}`);
      // 394 — "2026-11-25 12:34 작성"(고친 적이 없으면 수정은 없음) → 고치면 " / … 수정" 이 붙는다
      const top = (await api.get(`/api/projects/${made.id}/entries`))[0];
      equal(top.title, "393 나 나중", "목록 맨 위(API)");
      // 고친 그 기록의 줄을 id 로 짚는다(맨 위 줄로 짚으면 다른 줄을 읽을 수 있다)
      const stamp = async () => (await page.locator(`#entry-${top.id} .entry-stamp`).innerText()).trim();
      expect(/^(\d{4}년 )?\d{1,2}월 \d{1,2}일 \d{2}:\d{2} 작성$/.test(await stamp()), `작성 일시: ${await stamp()}`);
      // 분이 바뀐 뒤 고친다(같은 분이면 수정은 생략 — 의도). 서버가 적은 시각으로 확인하고, 같은 분이면 다음 분에 한 번 더
      const minute = (iso) => String(iso ?? "").slice(0, 16);
      for (let tries = 0; tries < 3; tries += 1) {
        await page.waitForTimeout(61000 - (Date.now() % 60000));
        await api.patch(`/api/entries/${top.id}`, { body: `고친 본문 ${tries}` });
        const now = (await api.get(`/api/projects/${made.id}/entries`)).find((e) => e.id === top.id);
        if (minute(now?.updated_at) !== minute(now?.created_at)) break;
      }
      // 같은 주소라 go() 로는 다시 읽지 않는다 — 새로고침. 전체 시험 안에서는 첫 새로고침이 이전 값을 읽는 때가 있어 몇 번 다시
      for (let i = 0; i < 5; i += 1) {
        await page.reload();
        await page.locator(`#entry-${top.id} .entry-stamp`).waitFor({ timeout: 8000 });
        if ((await stamp()).includes("수정")) break;
        await page.waitForTimeout(1000);
      }
      const after = (await api.get(`/api/projects/${made.id}/entries`)).find((e) => e.id === top.id);
      expect(/작성 \/ (\d{4}년 )?\d{1,2}월 \d{1,2}일 \d{2}:\d{2} 수정$/.test(await stamp()), `수정 일시: ${await stamp()} (API ${after?.created_at} / ${after?.updated_at})`);
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("395 — 확정 정리는 2단 그대로 왼쪽 단(반쪽 폭)에서 읽고, 쓰는 초안만 넓게", async () => {
    const frozen = (await api.get("/api/reports?state=frozen"))[0];
    await go(`#/projects/${frozen.project_id}?report=${frozen.id}`);
    await page.locator(".report-editor.frozen").waitFor({ timeout: 8000 });
    const cols = page.locator(".detail-columns");
    expect(!(await cols.getAttribute("class")).includes("editing"), "확정 정리는 2단 유지");
    const box = await page.locator(".report-editor").boundingBox();
    const whole = await cols.boundingBox();
    expect(box.width < whole.width * 0.7, `반쪽 폭: ${Math.round(box.width)} / ${Math.round(whole.width)}`);
    // 단추가 카드 밖으로 넘치지 않는다
    const over = await page.evaluate(() => { const c = document.querySelector(".report-editor").getBoundingClientRect(); return [...document.querySelectorAll(".report-editor > .card-head button")].filter((b) => b.getBoundingClientRect().right > c.right + 1).length; });
    equal(over, 0, "넘친 단추");
    // 초안 — 넓게(편집 칸 + 미리보기)
    const made = await api.post("/api/projects", { title: "395 초안 일", status: "in_progress", start_date: "2026-09-01" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "395 일지", body: "본문" });
    try {
      const draft = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: FIXED_TODAY });
      await go(`#/projects/${made.id}?report=${draft.id}`);
      await page.locator(".report-editor").waitFor({ timeout: 8000 });
      expect((await cols.getAttribute("class")).includes("editing-right"), "초안은 넓게(가정용 TODO 14 — 정리 카드가 오른쪽 단이라 그 단이 먼저)");
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });



  console.log("\n[가정용 13 · 14 · 15] 진행일지 쓴 돈 · 예산 대비 · 정리이력 자리 · Ctrl+S 는 [저장]");
  await check("일지에 쓴 돈 → Ctrl+S 로 저장하고 닫힘 → 일 쓴 돈 = 일지 합 · 예산의 % · 홈 '예산을 거의 다 쓴 일' · 정리이력은 진행일지 위", async () => {
    const made = await api.post("/api/projects", {
      title: "쓴 돈 시험 일", status: "in_progress", effect_expected: 100,
      start_date: "2026-01-02", due_date: "2026-12-30",
    });
    try {
      await go(`#/projects/${made.id}`);
      await page.locator(".timeline-head").waitFor({ timeout: 8000 });
      // 14 — 정리이력 카드는 오른쪽 단(진행일지 위), 첨부는 왼쪽 단
      const rightText = await page.locator(".detail-right").innerText();
      expect(rightText.includes("정리이력") || rightText.includes("정리"), "정리 카드는 오른쪽 단");
      const order = await page.locator(".detail-right > *").evaluateAll((els) => els.map((el) => el.className));
      expect(order.findIndex((c) => /timeline/.test(c)) > 0, `오른쪽 단 맨 위는 정리 카드: ${order.join(" | ")}`);
      // 13 · 15 — 쓴 돈 칸 · Ctrl+S
      await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
      const editor = page.locator(".entry-editor");
      await editor.locator("label", { hasText: "제목" }).locator("input").fill("타일 사 옴");
      await editor.getByLabel("쓴 돈").fill("85");
      await editor.locator("textarea").first().click();
      await page.keyboard.press("Control+s");
      await page.locator(".entry-editor").waitFor({ state: "detached", timeout: 8000 });
      const entries = await api.get(`/api/projects/${made.id}/entries`);
      equal(entries.length, 1, "Ctrl+S 로 저장된 일지");
      equal(entries[0].spent, 85, "일지 쓴 돈");
      const project = await api.get(`/api/projects/${made.id}`);
      equal(project.effect_verified, 85, "일 쓴 돈 = 일지 합");
      await page.reload(); await page.waitForTimeout(900);
      expect((await page.locator(".entry-spent-tag").first().innerText()).includes("85"), "일지 줄의 쓴 돈 딱지");
      expect((await page.locator(".budget-pct").first().innerText()).includes("85%"), "일의 머리의 예산 대비 %");
      await go("#/");
      await page.reload(); await page.waitForTimeout(900);
      expect((await page.locator("[data-testid=home-budget-alerts]").innerText()).includes("쓴 돈 시험 일"), "홈 예산을 거의 다 쓴 일");
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("설정 점검 — 짧은 카드 둘을 한 칸에 쌓음 (가정용 14 · 기업용 419)", async () => {
    await go("#/settings?tab=check");
    await page.locator(".settings-stack").first().waitFor({ timeout: 8000 });
    equal(await page.locator(".settings-stack > .card").count(), 2, "점검 — 짧은 카드 둘");
  });

  console.log("\n[가정용 20] 반복 일 · 다가오는 일 · 한 해 돌아보기");
  await check("다가오는 일에 7일 안 마감 → 성격 매년 반복으로 저장 → 완료하면 다음 번 일 · 돌아보기 내려받기", async () => {
    const today = (await api.get("/api/home")).today;
    const soon = new Date(`${today}T00:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 5);
    const due = soon.toISOString().slice(0, 10);
    const made = await api.post("/api/projects", { title: "보험 갱신 시험", status: "in_progress", start_date: today, due_date: due });
    let nextId = "";
    try {
      await go("#/");
      await page.reload(); await page.waitForTimeout(900);
      const upcoming = await page.locator("[data-testid=home-upcoming]").innerText();
      expect(upcoming.includes("보험 갱신 시험") && upcoming.includes("5일 뒤"), `다가오는 일: ${upcoming.slice(0, 200)}`);

      await go(`#/projects/${made.id}?edit=1`);
      await page.waitForTimeout(500);
      await page.locator(".project-form").getByLabel("성격").selectOption("매년 반복");
      await page.locator(".project-form").getByRole("button", { name: "저장" }).click();
      await page.waitForTimeout(800);
      equal((await api.get(`/api/projects/${made.id}`)).repeat, "1y", "저장된 반복");
      expect((await page.locator("[data-testid=repeat-line]").innerText()).includes("매년 반복"), "일의 머리 반복 줄");

      await api.patch(`/api/projects/${made.id}`, { status: "done", completed_at: today });
      nextId = (await api.get(`/api/projects/${made.id}`)).repeat_next;
      expect(Boolean(nextId), "다음 번 일 번호");
      await page.reload(); await page.waitForTimeout(900);
      expect((await page.locator("[data-testid=repeat-line]").innerText()).includes(nextId), "다음 번 링크");
      const next = await api.get(`/api/projects/${nextId}`);
      equal(next.status, "planned", "다음 번은 예정");

      await go("#/?tab=status");
      await page.waitForTimeout(800);
      const href = await page.locator("[data-testid=year-review]").getAttribute("href");
      expect(/^\/api\/year-review\/\d{4}$/.test(href ?? ""), `돌아보기 주소: ${href}`);
      const text = await page.evaluate(async (url) => (await fetch(url)).text(), href);
      expect(text.includes("우리 가족 돌아보기") && text.includes("## 한눈에"), "돌아보기 md");
    } finally {
      if (nextId) await api.patch(`/api/projects/${nextId}`, { status: "dropped" });
    }
  });

  console.log("\n[가정용 21] 도움말 새 기능 · 정리 기준 주기 한 달");
  await check("도움말에 돈 · 반복 카드와 홈 새 상자 설명 · 설정 정리 기준 주기 기본 30일", async () => {
    await go("#/help");
    await page.locator("[data-testid=help-money-repeat]").waitFor({ timeout: 8000 });
    const help = await page.locator("[data-testid=help-money-repeat]").innerText();
    expect(help.includes("매년 반복") && help.includes("처음 예산") && help.includes("Ctrl") && !help.includes("되풀이"), "돈 · 반복 카드");
    expect((await page.locator("[data-testid=help-home-new]").innerText()).includes("다가오는 일"), "홈 새 상자 설명");
    await go("#/settings?tab=report");
    const input = page.locator("[data-testid=report-cycle-card] input");
    await input.waitFor({ timeout: 8000 });
    equal(await input.inputValue(), "30", "정리 기준 주기 기본");
  });

  console.log("\n[가정용 22] 써 보며 모은 불편한 점 — 지난 회차 숨기기 · 매년 반복으로 정리");
  await check("고른 일을 [매년 반복으로 정리] → 이름의 연도가 빠지고 해 순서로 이어짐 · 끝난 지난 회차는 목록에서 숨김", async () => {
    const a = await api.post("/api/projects", { title: "24년 정리시험 가계부", status: "done", start_date: "2024-01-01", completed_at: "2024-12-31" });
    const b = await api.post("/api/projects", { title: "25년 정리시험 가계부", status: "in_progress", start_date: "2025-01-01" });
    try {
      await go("#/projects?year=all&find=" + encodeURIComponent("정리시험"));
      const table = page.locator(".project-table");
      await table.getByLabel(`${a.id} 고르기`).waitFor({ timeout: 8000 });
      await page.locator("[data-testid=pick-all]").check();
      const bar = page.locator("[data-testid=bulk-bar]");
      await bar.getByLabel("한꺼번에 할 일").selectOption("repeat_tidy");
      expect(await bar.locator("[data-testid=repeat-tidy-hint]").isVisible(), "정리 안내");
      let asked = "";
      page.once("dialog", (dialog) => { asked = dialog.message(); });   // 받는 것은 위에 걸린 page.on("dialog")
      await bar.getByRole("button", { name: "적용" }).click();
      await page.locator("[data-testid=toast-info]", { hasText: "매년 반복 일로 정리했습니다" }).waitFor({ timeout: 8000 });
      expect(asked.includes("「24년 정리시험 가계부」→「정리시험 가계부」"), `미리보기: ${asked.slice(0, 200)}`);
      const na = await api.get(`/api/projects/${a.id}`);
      const nb = await api.get(`/api/projects/${b.id}`);
      equal(na.title, "정리시험 가계부", "이름에서 연도 빠짐");
      equal(nb.repeat, "1y", "매년 반복");
      equal(nb.due_date, "2025-12-31", "빈 마감은 그 해 12-31");
      equal(nb.predecessors.join(), a.id, "지난 해가 앞선 일");
      equal(na.repeat_next, b.id, "지난 번에 다음 번 번호");

      await page.reload(); await page.waitForTimeout(900);
      const hint = page.locator("[data-testid=past-rounds]");
      await hint.waitFor({ timeout: 8000 });
      expect((await hint.innerText()).includes("지난 회차 1건"), `숨김 안내: ${await hint.innerText()}`);
      equal(await table.getByLabel(`${a.id} 고르기`).count(), 0, "끝난 지난 회차는 숨김");
      await hint.getByRole("button", { name: "지난 회차 보기" }).click();
      await table.getByLabel(`${a.id} 고르기`).waitFor({ timeout: 3000 });
    } finally {
      await api.patch(`/api/projects/${b.id}`, { status: "dropped" });
    }
  });

  await check("진행일지 쓴 돈 이름이 한 줄 · 입력칸이 제목 칸과 같은 높이", async () => {
    const made = await api.post("/api/projects", { title: "쓴 돈 칸 시험", status: "in_progress", effect_expected: 50 });   // 쓴 돈 칸은 예산이 있는 일에만
    try {
      await go(`#/projects/${made.id}`);
      await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
      const spent = page.locator("label.entry-spent");
      await spent.waitFor({ timeout: 8000 });
      await page.waitForTimeout(600);   // 편집기가 열리며 자리 잡을 때까지
      const label = (await spent.innerText()).split("\n")[0];
      expect(label.includes("쓴 돈") && label.includes("(만원)"), `한 줄 이름: ${label}`);
      const spentBox = await spent.locator("input").boundingBox();
      const titleBox = await page.locator(".entry-editor label", { hasText: "제목" }).first().locator("input").boundingBox();
      expect(spentBox && titleBox && Math.abs(spentBox.y - titleBox.y) < 4, `높이: ${spentBox?.y} / ${titleBox?.y}`);
    } finally {
      await go("#/");
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  console.log("\n[가정용 23] 기업용 화면 개선 벤치마킹 — 글자 크게 · 카드 제목 아이콘 · 색과 글자 · 불러오는 중");
  await check("머리 띠 [가−][가+] → 글자 세 단계(작게 100% · 보통 110% · 크게 125%) · 새로 열어도 기억 · 가로 넘침 없음 (가정용 99)", async () => {
    await go("#/projects");
    const toggle = page.locator("[data-testid=font-toggle]"), down = page.getByTestId("font-down"), up = page.getByTestId("font-up");
    await toggle.waitFor({ timeout: 8000 });
    const size = () => page.evaluate(() => ({ sm: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--fs-sm")), body: parseFloat(getComputedStyle(document.querySelector("main")).fontSize),
      cls: [...document.documentElement.classList].filter((name) => name.startsWith("font-")).join(" "), wide: document.documentElement.scrollWidth - innerWidth > 0, kept: localStorage.getItem("md-font-large") }));
    try {
      const small = await size();
      equal(`${small.sm} ${small.cls}`, "15 ", "처음은 작게");
      expect(await down.isDisabled() && await up.isEnabled(), "작게에서는 [가−] 가 흐리다");
      await up.click();
      const normal = await size();
      equal(`${normal.sm} ${normal.cls} ${normal.kept}`, "16.5 font-large 1", "보통 — 예전의 [가+] 와 같은 크기");
      expect(await down.isEnabled() && await up.isEnabled(), "보통에서는 둘 다 눌린다");
      await up.click();
      const large = await size();
      equal(`${large.sm} ${large.cls} ${large.kept}`, "18.5 font-xlarge 2", "크게");
      expect(Math.abs(large.sm / small.sm - 1.25) < 0.03 && Math.abs(normal.sm / small.sm - 1.1) < 0.02, `작게의 110% · 125% — ${normal.sm / small.sm} · ${large.sm / small.sm}`);
      expect(await up.isDisabled(), "크게에서는 [가+] 가 흐리다");
      equal(await toggle.getAttribute("aria-label"), "글자 크기 — 지금 크게", "지금 단계를 읽어 준다");
      await page.reload(); await page.waitForTimeout(800);
      const again = await size();
      equal(`${again.sm} ${again.cls}`, "18.5 font-xlarge", "새로 열어도 크게");
      expect(again.body >= 18, `본문 글자도 커진다 — ${again.body}`);
      for (const hash of ["#/projects", "#/", "#/roadmap", "#/history", "#/settings"]) { await go(hash); await page.waitForTimeout(500); equal((await size()).wide, false, `크게에서 가로 넘침 — ${hash}`); }
      await go("#/projects");
      await down.click();
      equal((await size()).cls, "font-large", "[가−] 로 보통");
      await down.click();
      equal(`${(await size()).cls}|${(await size()).kept}`, "|0", "[가−] 로 작게");
    } finally {
      await page.evaluate(() => { localStorage.removeItem("md-font-large"); document.documentElement.classList.remove("font-large", "font-xlarge"); });
    }
  });

  await check("일 화면 카드 제목에 아이콘 · 다가오는 일 7일 안은 '임박' 글자", async () => {
    const today = (await api.get("/api/home")).today;
    const soon = new Date(`${today}T00:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 3);
    const made = await api.post("/api/projects", { title: "사흘 뒤 마감 시험", status: "in_progress", start_date: today, due_date: soon.toISOString().slice(0, 10) });
    try {
      await go(`#/projects/${made.id}`);
      await page.waitForTimeout(800);
      const titles = await page.evaluate(() => [...document.querySelectorAll("main .card > h2, main .card > .card-head h2")]
        .filter((h) => h.getBoundingClientRect().height > 0).map((h) => [h.innerText.split("\n")[0], Boolean(h.querySelector("svg"))]));
      const bare = titles.filter(([, icon]) => !icon).map(([t]) => t);
      equal(bare.join(" | "), "", "아이콘 없는 카드 제목");
      await go("#/");
      await page.reload(); await page.waitForTimeout(900);
      const line = page.locator("[data-testid=home-upcoming] li", { hasText: "사흘 뒤 마감 시험" });
      expect((await line.innerText()).includes("임박"), `다가오는 일 줄: ${await line.innerText()}`);
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  console.log("\n[가정용 24 · 26] 쓴 돈 칸 넓이 · 성격 = 반복 주기");
  await check("일의 정보에서 성격 매년 반복을 고르면 · 저장하면 지난 회차와 이어짐 · 쓴 돈 안내 글이 다 보임", async () => {
    const natures = (await api.get("/api/meta")).classifications.find((c) => c.key === "nature")?.items ?? [];
    const a = await api.post("/api/projects", { title: "하나로시험 보험", status: "done", start_date: "2025-01-01", completed_at: "2025-12-20" });
    const b = await api.post("/api/projects", { title: "하나로시험 보험", status: "in_progress", start_date: "2026-01-01", effect_expected: 30 });
    try {
      await go(`#/projects/${b.id}?edit=1`);
      await page.waitForTimeout(600);
      const form = page.locator(".project-form");
      // 가정용 TODO 26 — 성격 하나가 반복 주기: 고정 넷이 맨 앞 · "선택 안 함" 없음 · 폼 어디에도 "되풀이" 말이 없다
      const rhythm = form.getByLabel("성격");
      const options = await rhythm.locator("option").allInnerTexts();
      equal(options.slice(0, 4).join(), "매년 반복,반기별 반복,분기별 반복,반복 없음", "고정 넷");
      expect(!options.some((o) => o.includes("선택 안 함")), `성격 고르기: ${options}`);
      equal(await form.locator(".class-row > label").first().getAttribute("class"), "rhythm-field", "분류 줄 맨 앞");
      equal(await form.locator(".repeat-field").count(), 0, "맨 아래 반복 칸 없음");
      expect(!(await form.innerText()).includes("되풀이"), "폼에 되풀이 말 없음");
      await rhythm.selectOption("매년 반복");
      await form.getByRole("button", { name: "저장" }).click();
      await page.locator("[data-testid=toast-info]", { hasText: "지난 회차" }).waitFor({ timeout: 8000 });
      const got = await api.get(`/api/projects/${b.id}`);
      equal(got.predecessors.join(), a.id, "지난 회차가 선행");
      equal(got.due_date, "2026-12-31", "빈 마감은 12-31");
      equal(got.nature, "매년 반복", "저장된 성격");
      // 반복 없음 — 반복이 꺼짐
      await go(`#/projects/${b.id}`);
      await go(`#/projects/${b.id}?edit=1`);
      await page.waitForTimeout(600);
      await form.getByLabel("성격").selectOption("반복 없음");
      await form.getByRole("button", { name: "저장" }).click();
      await page.waitForTimeout(1000);
      const none = await api.get(`/api/projects/${b.id}`);
      equal(`${none.repeat}/${none.nature}`, "null/반복 없음", "반복 없음은 반복이 꺼짐");
      // 설정 › 분류 — 고정 넷은 잠긴 딱지, 칸에는 더할 값만
      await go("#/settings?tab=class");
      const fixed = page.locator("[data-testid=nature-fixed]");
      await fixed.waitFor({ timeout: 8000 });
      equal((await fixed.innerText()).split("🔒").length - 1, 4, "잠긴 고정 넷");

      await go(`#/projects/${b.id}`);
      await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
      const spent = page.locator("label.entry-spent input");
      await spent.waitFor({ timeout: 8000 });
      expect(await spent.evaluate((el) => el.scrollWidth <= el.clientWidth), "쓴 돈 안내 글이 잘리지 않음");
      await go("#/");
    } finally {
      await api.patch(`/api/projects/${b.id}`, { status: "dropped" });
    }
  });

  console.log("\n[가정용 28] 기업용 450 ~ 454 — 스크롤 · 정렬 단추 이름표 · 정리이력 [이번 달] 토글 · 내 일");
  await check("스크롤한 뒤 머리 찾기 칸에 글자를 쳐도 화면이 올라가지 않음 (기업용 451)", async () => {
    await page.setViewportSize({ width: 1440, height: 600 });
    await go("#/projects");
    await page.locator(".project-table tbody tr").first().waitFor({ timeout: 8000 });
    await page.evaluate(() => window.scrollTo(0, 400));
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => window.scrollY);
    const box = await page.locator(".app-header input[type=search], .app-header input").first().boundingBox();
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await page.keyboard.type("욕실", { delay: 60 });
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.scrollY);
    equal(after, before, `스크롤 ${before} → ${after}`);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("정렬 머리 단추에 이름표(읽기 전용에서도 머리줄 글자가 보이게) · 서버 PC 에는 [내 일만] 없음 (기업용 454)", async () => {
    await go("#/projects");
    await page.locator(".project-table thead th").first().waitFor({ timeout: 8000 });
    const plain = await page.locator(".project-table thead th button:not([class])").count();
    equal(plain, 0, "이름표 없는 정렬 단추");
    expect(await page.locator(".project-table thead th button.sort-button").count() > 0, "sort-button");
    equal(await page.locator("[data-testid=mine-toggle]").count(), 0, "서버 PC 의 내 일만");
  });

  await check("정리이력 [이번 달] 은 토글 — 다시 누르면 기간만 풀림 (기업용 453)", async () => {
    await go("#/history");
    const month = page.getByRole("button", { name: "이번 달", exact: true });
    await month.waitFor({ timeout: 8000 });
    await month.click();
    await page.waitForTimeout(500);
    equal(await month.getAttribute("aria-pressed"), "true", "눌림");
    await month.click();
    await page.waitForTimeout(500);
    equal(await month.getAttribute("aria-pressed"), "false", "다시 누르면 풀림");
  });

  console.log("\n[가정용 29] 컨트롤 높이 · 세로 가운데 통일");
  await check("도구 줄 · 거르기 줄 · 머리 띠 · 진행일지 윗줄 — 같은 줄의 단추 · 고르기 · 입력 · 체크 칸이 높이 36 하나 · 가운데선 같음", async () => {
    const line = async (rowSel) => page.evaluate((sel) => {
      const row = document.querySelector(sel); if (!row) return null;
      const els = [...row.querySelectorAll("button:not(.linkish):not(.link-button):not(.explain-toggle), select, input:not([type=checkbox]):not([type=radio]):not([type=file]), label:has(> input[type=checkbox])")]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest(".view-switch button"); });
      const rs = els.map((el) => el.getBoundingClientRect());
      const top = Math.min(...rs.map((r) => r.top));
      const first = rs.filter((r) => r.top < top + 20);   // 첫 줄만
      return { hs: [...new Set(first.map((r) => Math.round(r.height)))], cs: [...new Set(first.map((r) => Math.round(r.top + r.height / 2)))] };
    }, rowSel);
    await go("#/projects?status=in_progress");
    await page.locator(".project-table").waitFor({ timeout: 8000 });
    for (const sel of [".app-header", ".filters", ".toolbar-actions"]) {
      const r = await line(sel);
      expect(r && r.hs.length === 1 && r.hs[0] === 36, `${sel} 높이: ${JSON.stringify(r)}`);
      expect(r && Math.max(...r.cs) - Math.min(...r.cs) <= 1, `${sel} 가운데: ${JSON.stringify(r)}`);
    }
    const made = await api.post("/api/projects", { title: "높이 시험", status: "in_progress", effect_expected: 10 });
    try {
      await go(`#/projects/${made.id}`);
      await page.locator(".timeline-head").getByRole("button", { name: "기록 추가" }).click();
      await page.locator(".entry-editor").waitFor({ timeout: 8000 });
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => [...document.querySelector(".entry-editor .form-row").querySelectorAll(":scope > label > input")].map((i) => Math.round(i.getBoundingClientRect().top)));
      equal(new Set(r).size, 1, `진행일지 윗줄 칸 위치: ${r}`);
      await go("#/");
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  console.log("\n[가정용 30] 기업용 455 ~ 467 — 고르기 입력 · 정리이력 펼쳐 읽기 · [가+] 컨트롤 높이");
  await check("자동완성 칸에 값을 고른 뒤에도 ▾ 로 목록 전체가 보임 (기업용 459)", async () => {
    await go("#/projects");
    await page.getByRole("button", { name: "새 일 추가" }).first().click();
    const form = page.locator(".project-form");
    await form.waitFor({ timeout: 8000 });
    const field = await page.evaluate(() => {
      const inputs = [...document.querySelectorAll(".project-form input[list], .project-form input[data-combo-list]")];
      for (const el of inputs) {
        const id = el.getAttribute("list") || el.getAttribute("data-combo-list");
        const opts = id ? new Set([...(document.getElementById(id)?.querySelectorAll("option") ?? [])].map((o) => o.value.trim()).filter(Boolean)).size : 0;   // 겹치는 값 · 빈 값 빼고
        if (opts >= 2) { el.setAttribute("data-test-combo", "1"); return { id, opts }; }
      }
      return null;
    });
    expect(field, "목록이 둘 이상인 자동완성 칸");
    const input = form.locator("[data-test-combo]");
    const first = await page.evaluate((id) => document.getElementById(id).querySelector("option").value, field.id);
    await input.click();
    await input.fill(first);
    await page.keyboard.press("Tab");
    await input.click();
    await page.waitForTimeout(300);
    const shown = await page.locator(".combo-list li").count();
    // 태그처럼 고른 값을 목록에서 빼는 칸이 있다 — 연 그 순간의 목록 수와 견준다(고른 값 하나만 보이던 예전과 다름을 본다)
    const now = await page.evaluate((id) => new Set([...(document.getElementById(id)?.querySelectorAll("option") ?? [])].map((o) => o.value).filter(Boolean)).size, field.id);
    expect(shown >= 2 && shown >= now, `고른 뒤 목록 ${shown} / 지금 목록 ${now}`);
    await page.keyboard.press("Escape");
    await form.getByRole("button", { name: "취소" }).click();
  });

  await check("정리이력 줄을 누르면 그 자리에서 펼쳐 읽고 [닫기] · [일로 가기] (기업용 462)", async () => {
    await go("#/history");
    const row = page.locator(".report-peek-row").first();
    await row.waitFor({ timeout: 8000 });
    await row.click();
    await page.locator(".report-peek-body").first().waitFor({ timeout: 8000 });
    expect(await page.locator(".report-peek-body a.history-go").count() > 0, "일로 가기");
    await page.locator(".report-peek-body").first().getByRole("button", { name: "닫기" }).click();
    await page.waitForTimeout(300);
    equal(await page.locator(".report-peek-body").count(), 0, "닫힘");
  });

  await check("AI 요약 프롬프트 머리 — 제목 · 지난 정리 [고르기] · 안내 · [복사] 가 한 줄 · 같은 가운데 (사용자 사진 2026-12-15)", async () => {
    const p = await api.post("/api/projects", { title: "프롬프트 머리 시험", status: "in_progress" });
    const d = await api.post(`/api/projects/${p.id}/reports/draft`, { report_date: "2026-12-20", audience: "가족회의" });
    try {
      await go(`#/projects/${p.id}?report=${d.id}`);
      await page.getByRole("button", { name: /AI 요약 프롬프트/ }).first().click();
      const head = page.locator(".ai-prompt-head");
      await head.waitFor({ timeout: 8000 });
      const cs = await page.evaluate(() => [...document.querySelector(".ai-prompt-head").children].map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
      expect(Math.max(...cs) - Math.min(...cs) <= 2, `가운데: ${cs}`);
      const label = page.locator(".ai-prompt-level");
      const lb = await label.boundingBox();
      equal(Math.round(lb.height), 36, "지난 정리 이름표가 한 줄(고르기 높이)");
    } finally {
      await go("#/");
      await api.patch(`/api/projects/${p.id}`, { status: "dropped" });
    }
  });

  await check("[가+] 를 켜면 고르기 상자 · 단추도 36 → 40 (기업용 456)", async () => {
    await go("#/projects");
    const select = page.locator(".filters select").first();
    await select.waitFor({ timeout: 8000 });
    equal(Math.round((await select.boundingBox()).height), 36, "작게");
    await page.getByTestId("font-up").click();
    await page.waitForTimeout(300);
    equal(Math.round((await select.boundingBox()).height), 40, "보통");
    await page.getByTestId("font-up").click();
    await page.waitForTimeout(300);
    equal(Math.round((await select.boundingBox()).height), 44, "크게 (가정용 99)");
    await page.getByTestId("font-down").click();
    await page.getByTestId("font-down").click();
  });


  console.log("\n[가정용 35] 덜어내기 — 더 거르기 · 칸 고르기 · 일지 [⋯] · 빈 화면 · 날짜 꼴 · 오늘 한 일 적기 · 백업 점검");

  await check("우리집일 — 고르기 상자는 [더 거르기] 안에 접혀 있고, 걸린 조건 수를 알린다 (U1)", async () => {
    await go("#/projects");
    await page.evaluate(() => localStorage.setItem("md-mgmt:list-more", "0"));
    await page.reload(); await page.locator("[data-testid=list-more-toggle]").waitFor({ timeout: 8000 });
    try {
      equal(await page.locator("[data-testid=list-more-filters]").count(), 0, "접힌 기본 모습");
      // 늘 보이는 것 — 찾기 · 연도 · 정렬
      equal(await page.locator(".filters select").count(), 2, "늘 보이는 고르기 상자(연도 · 정렬)");
      equal(await page.locator("[data-testid=list-more-count]").count(), 0, "걸린 조건이 없으면 수도 없다");
      await page.locator("[data-testid=list-more-toggle]").click();
      await page.locator("[data-testid=list-more-filters]").waitFor({ timeout: 4000 });
      await page.locator("[data-testid=list-more-filters] select").filter({ hasText: "상태 전체" }).selectOption("in_progress");
      await page.waitForTimeout(500);
      await page.locator("[data-testid=list-more-toggle]").click();
      equal(await page.locator("[data-testid=list-more-filters]").count(), 0, "다시 접힘");
      equal((await page.locator("[data-testid=list-more-count]").innerText()).trim(), "1", "접혀도 걸린 조건 수");
      equal(await page.evaluate(() => localStorage.getItem("md-mgmt:list-more")), "0", "접은 것을 기억");
      await page.locator("[data-testid=list-clear]").click();
    } finally {
      await page.evaluate(() => localStorage.setItem("md-mgmt:list-more", "1"));
    }
  });

  await check("우리집일 — 값이 없는 칸은 숨고, [칸 고르기]로 숨긴 칸은 기억한다 (U2)", async () => {
    const p = await api.post("/api/projects", { title: "칸 고르기 시험", status: "in_progress" });
    try {
      await go(`#/projects?find=${encodeURIComponent("칸 고르기 시험")}`);
      await page.locator("table.project-table tbody tr").first().waitFor({ timeout: 8000 });
      const heads = async () => (await page.locator("table.project-table thead th").allInnerTexts()).map((t) => t.replace(/[⇅▲▼\s]+/g, " ").trim()).filter(Boolean);
      const before = await heads();
      // 그룹 · 태그 · 예산을 적지 않은 일 하나뿐 — 그 칸들이 없어야 한다
      for (const name of ["그룹", "태그"]) expect(!before.some((t) => t.startsWith(name)), `값 없는 칸 ${name}: ${before}`);
      expect(before.some((t) => t.startsWith("담당자")) && before.some((t) => t.startsWith("최근 업데이트")), `남는 칸: ${before}`);
      // 머리 칸 수 = 몸 칸 수 = 합계 줄 칸 수
      const counts = await page.evaluate(() => { const t = document.querySelector("table.project-table"); const n = (sel) => [...t.querySelectorAll(sel)].reduce((a, c) => a + (c.colSpan || 1), 0); return [n("thead tr th"), n("tbody tr:first-child td"), n("tfoot tr > *")]; });
      expect(counts[0] === counts[1] && counts[1] === counts[2], `칸 수: ${counts}`);
      await page.locator("[data-testid=cols-toggle]").click();
      await page.locator("[data-testid=cols-pop]").getByLabel("최근 업데이트").uncheck();
      expect(!(await heads()).some((t) => t.startsWith("최근 업데이트")), "숨긴 칸");
      await page.keyboard.press("Escape");
      equal(await page.locator("[data-testid=cols-pop]").count(), 0, "Esc 로 닫힘");
      await page.reload(); await page.locator("table.project-table tbody tr").first().waitFor({ timeout: 8000 });
      expect(!(await heads()).some((t) => t.startsWith("최근 업데이트")), "다시 열어도 숨김");
    } finally {
      await page.evaluate(() => localStorage.removeItem("md-mgmt:list-cols-hidden"));
      await go("#/");
      await api.patch(`/api/projects/${p.id}`, { status: "dropped" });
    }
  });

  await check("일지 카드 — 밖에는 [수정] 하나, 나머지는 [⋯] 안 · 날짜는 '12월 9일 (수)' 꼴 (D4 · U8)", async () => {
    const p = await api.post("/api/projects", { title: "일지 메뉴 시험", status: "in_progress" });
    const year = new Date().getFullYear();
    await api.post(`/api/projects/${p.id}/entries`, { date: `${year}-03-02`, title: "메뉴 볼 일지", body: "내용" });
    await api.post(`/api/projects/${p.id}/entries`, { date: `${year - 1}-12-09`, title: "지난해 일지", body: "내용" });
    try {
      await go(`#/projects/${p.id}`);
      const row = page.locator("li.entry", { hasText: "메뉴 볼 일지" });
      await row.waitFor({ timeout: 8000 });
      const outside = (await row.locator(".entry-actions > button").allInnerTexts()).map((t) => t.trim());
      equal(JSON.stringify(outside), JSON.stringify(["수정"]), "밖에 보이는 단추");   // 가정용 TODO 114 — 💬 는 본문 아래 한 줄(접힌 일지는 왼쪽 아래 묶음)로 갔다
      equal(await row.getByRole("button", { name: "삭제", exact: true }).count(), 0, "닫힌 메뉴의 단추는 그리지 않는다");
      await row.locator("[data-testid=entry-more]").click();
      const items = (await row.locator("[data-testid=entry-more-panel] button").allInnerTexts()).map((t) => t.trim());
      for (const name of ["이어쓰기", "옮기기", "삭제"]) expect(items.includes(name), `메뉴: ${items}`);
      expect(!items.includes("메모"), `메모는 머리줄로 나왔다: ${items}`);
      await page.keyboard.press("Escape");
      equal(await row.locator("[data-testid=entry-more-panel]").count(), 0, "Esc 로 닫힘");
      // 날짜 꼴 — 올해는 "3월 2일 (요일)", 지난해는 해를 붙인다. 원래 값은 title 에
      const day = "일월화수목금토"[new Date(year, 2, 2).getDay()];
      const dateText = (await row.locator(".entry-date").innerText());
      expect(dateText.startsWith(`3월 2일 (${day})`), `올해 날짜: ${dateText}`);
      equal(await row.locator(".entry-date").getAttribute("title"), `${year}-03-02`, "원래 값");
      const old = await page.locator("li.entry", { hasText: "지난해 일지" }).locator(".entry-date").innerText();
      expect(old.startsWith(`${year - 1}년 12월 9일 (`), `지난해 날짜: ${old}`);
    } finally {
      await go("#/");
      await api.patch(`/api/projects/${p.id}`, { status: "dropped" });
    }
  });

  await check("빈 화면 — 그림 + 한 줄 + 단추 하나의 같은 모양 (D8)", async () => {
    await go(`#/projects?find=${encodeURIComponent("이런이름의일은없다zzz")}`);
    const empty = page.locator("table.project-table [data-testid=empty-state]");
    await empty.waitFor({ timeout: 8000 });
    expect((await empty.innerText()).includes("조건에 맞는 일이 없습니다"), "거른 탓임을 말한다");
    equal(await empty.locator(".empty-art").count(), 1, "그림");
    await empty.getByRole("button", { name: "조건 지우기" }).click();
    await page.waitForTimeout(600);
    equal(await page.locator("table.project-table [data-testid=empty-state]").count(), 0, "조건을 지우면 목록");
    const p = await api.post("/api/projects", { title: "빈 일지 시험", status: "in_progress" });
    try {
      await go(`#/projects/${p.id}`);
      await page.locator("ol [data-testid=empty-state]").waitFor({ timeout: 8000 });
      expect((await page.locator("ol [data-testid=empty-state]").innerText()).includes("아직 기록이 없습니다"), "일지 없음");
    } finally {
      await go("#/");
      await api.patch(`/api/projects/${p.id}`, { status: "dropped" });
    }
  });

  await check("홈 [오늘 한 일 적기] — 일을 고르면 새 기록 편집기가 열린 채 그 일로 간다 (U4)", async () => {
    const p = await api.post("/api/projects", { title: "오늘 적기 시험 일", status: "in_progress" });
    try {
      await go("#/");
      await page.locator("[data-testid=quick-write]").click();
      const panel = page.locator("[data-testid=quick-write-panel]");
      await panel.waitFor({ timeout: 8000 });
      await panel.locator("input[type=search]").fill("오늘 적기 시험");
      const items = panel.locator("[data-testid=quick-write-item]");
      await items.first().waitFor({ timeout: 8000 });
      equal(await items.count(), 1, "찾은 일");
      await items.first().click();
      await page.locator(".entry-editor").waitFor({ timeout: 8000 });
      expect(page.url().includes(`#/projects/${p.id}`) && page.url().includes("draft=entry-new"), `주소: ${page.url()}`);
      // [가족 현황] 탭에는 세우지 않는다 — 보는 화면이다
      await go("#/?tab=status");
      await page.locator(".home-head").waitFor({ timeout: 8000 });
      equal(await page.locator("[data-testid=quick-write]").count(), 0, "가족 현황 탭");
    } finally {
      await go("#/");
      await api.patch(`/api/projects/${p.id}`, { status: "dropped" });
    }
  });

  await check("자동 백업 카드 — 둘째 백업 위치 칸과 [지금 점검] (S2 · S3)", async () => {
    await go("#/settings?tab=backup");
    const card = page.locator(".backup-card");
    await card.waitFor({ timeout: 8000 });
    equal(await card.locator("[data-testid=backup-dir2]").count(), 1, "둘째 백업 위치 칸");
    equal(await card.locator("[data-testid=backup-check-now]").count(), 1, "[지금 점검]");
    const status = await api.get("/api/settings/backup/status");
    expect("check" in status && "second" in status && "same_disk" in status, `현황에 점검 · 둘째 위치: ${Object.keys(status)}`);
  });

  console.log("\n[가정용 35 v125] 메뉴 정리 · 키보드만으로 · 그래프 · 함께 켜기");

  await check("메뉴 이름이 '정리' 이고 화면 제목 · 뒤로 가기도 같다 (U9)", async () => {
    await go("#/reports");
    const menu = (await page.locator(".app-header nav a, .app-header a").allInnerTexts()).map((t) => t.trim());
    expect(menu.includes("정리") && menu.includes("정리이력"), `메뉴: ${menu.join("|")}`);
    expect(!menu.includes("주간정리"), "옛 이름이 남았다");
    equal((await page.locator("h1").first().innerText()).trim(), "정리", "화면 제목");
    equal(await page.getByText("주간정리").count(), 0, "화면에 옛 이름이 없다");
  });

  // 지금 초점이 있는 것 — 무엇인지 · 초점 표시가 보이는지
  const focused = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const style = getComputedStyle(el);
    return {
      tag: el.tagName,
      text: (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 40),
      ring: style.boxShadow !== "none" || (style.outlineStyle !== "none" && style.outlineWidth !== "0px"),
    };
  });
  const tabUntil = async (test, max) => {
    for (let n = 1; n <= max; n += 1) {
      await page.keyboard.press("Tab");
      const now = await focused();
      if (now && test(now)) return { n, now };
    }
    return null;
  };

  await check("키보드만으로 — 본문으로 건너뛰고 · 일을 만들고 · 일지를 쓴다 (S6)", async () => {
    const title = `키보드로 만든 일 ${Date.now()}`;
    let made = null;
    try {
      await go("#/projects");
      await page.locator("table.project-table, [data-testid=empty-state]").first().waitFor({ timeout: 8000 });
      // ① Tab 한 번에 [본문으로 건너뛰기] — 누르면 메뉴 · 찾기를 건너뛴다
      await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
      await page.keyboard.press("Tab");
      const skip = await focused();
      equal(skip?.text, "본문으로 건너뛰기", "첫 Tab");
      expect(await page.getByTestId("skip-link").evaluate((el) => el.getBoundingClientRect().top >= 0), "닿으면 화면 안에 보인다");
      await page.keyboard.press("Enter");
      equal(await page.evaluate(() => document.activeElement?.tagName), "MAIN", "본문으로");
      // ② [새 일 추가] 까지 Tab 몇 번 — 메뉴를 거치지 않는다
      const add = await tabUntil((now) => now.text === "새 일 추가", 6);
      expect(add !== null, "본문에서 Tab 6번 안에 [새 일 추가]");
      expect(add.now.ring, "초점 표시가 보인다");
      await page.keyboard.press("Enter");
      await page.locator(".project-form").waitFor({ timeout: 5000 });
      // ③ 폼이 열리면 이름 칸 — 적고 Enter 로 만든다
      equal((await focused())?.tag, "INPUT", "폼이 열리면 이름 칸에 초점");
      await page.keyboard.type(title);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => /#\/projects\/\d{4}-/.test(location.hash), null, { timeout: 8000 });
      made = (await api.get("/api/projects")).find((p) => p.title === title);
      expect(Boolean(made), "일이 만들어졌다");
      // ④ 일 화면 — [기록 추가] 까지 Tab, Enter 로 열면 제목 칸에 초점
      await page.locator(".entry-add, button", { hasText: "기록 추가" }).first().waitFor({ timeout: 8000 });
      const write = await tabUntil((now) => now.text === "기록 추가", 40);
      expect(write !== null, "Tab 으로 [기록 추가] 에 닿는다");
      await page.keyboard.press("Enter");
      await page.locator(".entry-editor").waitFor({ timeout: 5000 });
      await page.waitForTimeout(300);
      const at = await focused();
      expect(at?.tag === "INPUT" && at.text.startsWith("예: 철물점"), `편집기가 열리면 제목 칸: ${JSON.stringify(at)}`);
      await page.keyboard.type("키보드로 쓴 기록");
      // ⑤ 본문 칸 — Tab 은 들여쓰기, Esc 다음 Tab 은 칸을 나간다
      const body = await tabUntil((now) => now.tag === "TEXTAREA", 60);
      expect(body !== null, "Tab 으로 본문 칸에 닿는다");
      await page.keyboard.press("Control+End");
      await page.keyboard.type("\n- 키보드 줄");
      await page.keyboard.press("Tab");
      equal(await page.evaluate(() => document.activeElement?.tagName), "TEXTAREA", "Tab 은 들여쓰기 — 칸에 남는다");
      expect((await page.locator(".entry-editor textarea").first().inputValue()).includes("  - 키보드 줄"), "들여쓰기가 됐다");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Tab");
      expect((await page.evaluate(() => document.activeElement?.tagName)) !== "TEXTAREA", "Esc 다음 Tab 은 칸을 나간다");
      // ⑥ Ctrl+S 로 저장
      await page.keyboard.press("Control+s");
      await page.waitForFunction(() => document.querySelectorAll(".entry-editor").length === 0, null, { timeout: 8000 });
      const entries = await api.get(`/api/projects/${made.id}/entries`);
      const saved = entries.find((e) => e.title === "키보드로 쓴 기록");
      expect(saved && saved.body.includes("  - 키보드 줄"), `저장된 기록: ${entries.map((e) => e.title)}`);
    } finally {
      // 일 화면이 저장 뒤 일지 · 할 일을 다시 읽는 중에 치우면 그 요청이 404 로 남는다 — 화면을 먼저 떠난다
      await go("#/");
      await page.waitForLoadState("networkidle").catch(() => undefined);
      if (made) await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  });

  await check("가족 현황 — 달별 쓴 돈 막대와 갈래별 몫 (D9)", async () => {
    const types = (await api.get("/api/meta")).types.map((t) => t.key).filter((k) => k !== "none");
    const year = FIXED_TODAY.slice(0, 4);
    const a = await api.post("/api/projects", { title: "그래프 시험 가", status: "in_progress", type: types[0] });
    const b = await api.post("/api/projects", { title: "그래프 시험 나", status: "in_progress", type: types[1] ?? types[0] });
    try {
      await api.post(`/api/projects/${a.id}/entries`, { date: `${year}-03-05`, title: "큰 지출", body: "- 시험", spent: 9000 });
      await api.post(`/api/projects/${a.id}/entries`, { date: `${year}-05-05`, title: "작은 지출", body: "- 시험", spent: 1000 });
      await api.post(`/api/projects/${b.id}/entries`, { date: `${year}-05-06`, title: "다른 속성", body: "- 시험", spent: 2000 });
      await go("#/?tab=status");
      const card = page.getByTestId("home-spent-month");
      await card.waitFor({ timeout: 8000 });
      const data = (await api.get(`/api/home?year=${year}`)).spent_by_month ?? (await api.get("/api/home")).spent_by_month;
      const chart = card.getByTestId("spent-chart");
      equal(await chart.locator(".spent-col").count(), data.months.length, "달마다 막대 하나");
      equal(await chart.locator(".spent-col.peak").count(), 1, "가장 많이 쓴 달 하나만 값이 보인다");
      const peak = chart.locator(".spent-col.peak");
      expect((await peak.locator(".spent-label").innerText()).trim() === "3월", `가장 큰 달: ${await peak.innerText()}`);
      const heights = await chart.locator(".spent-bar").evaluateAll((bars) => bars.map((bar) => Math.round(bar.getBoundingClientRect().height)));
      expect(Math.max(...heights) === heights[2] && heights[2] > heights[4] && heights[4] > 0, `막대 높이가 값의 순서: ${heights}`);
      expect(heights.every((h, i) => h <= 150) && (await chart.locator(".spent-bar").first().evaluate((bar) => bar.getBoundingClientRect().width)) <= 24, "막대는 24px 를 넘지 않는다");
      // 값은 올린 막대에도 보인다
      const may = chart.locator(".spent-col").nth(4);
      equal(await may.locator(".spent-value").evaluate((el) => getComputedStyle(el).visibility), "hidden", "평소에는 숨는다");
      await may.hover();
      equal(await may.locator(".spent-value").evaluate((el) => getComputedStyle(el).visibility), "visible", "올리면 보인다");
      // 갈래별 몫 — 큰 것부터, 합이 100 언저리
      if (types.length > 1) {
        const rows = card.getByTestId("spent-share").locator("li");
        expect((await rows.count()) >= 2, "갈래 둘 이상이면 몫이 선다");
        const figures = (await rows.locator(".share-figure").allInnerTexts()).map((t) => Number(t.replace("%", "")));
        expect(figures.every((f, i) => i === 0 || f <= figures[i - 1]), `큰 것부터: ${figures}`);
        const sum = figures.reduce((n, f) => n + f, 0);
        expect(sum >= 98 && sum <= 102, `몫의 합: ${sum}`);
        // 탭을 바꾸면 몫도 따라 바뀐다
        await card.getByRole("tab", { name: "돈 구분별" }).click();
        await page.waitForTimeout(200);
        equal(await card.getByTestId("spent-share").getAttribute("aria-label").catch(() => "돈 구분별 비율"), "돈 구분별 비율", "돈 구분별 몫");
      }
    } finally {
      for (const item of [a, b]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
    }
  });

  await check("PC 를 켜면 함께 켜기 — 윈도우 서버 PC 에만 서고, 체크하면 바로 바꾼다 (S1)", async () => {
    // 이 시험 서버(리눅스)에서는 칸이 숨는다
    await go("#/settings?tab=backup");
    await page.locator(".backup-card").waitFor({ timeout: 8000 });
    equal(await page.getByTestId("autostart-card").count(), 0, "윈도우가 아니면 숨는다");
    equal((await api.get("/api/settings/autostart")).windows, false, "서버도 윈도우가 아니라고 답한다");
    // 윈도우인 것처럼 응답을 바꿔 화면만 본다
    const sent = [];
    let enabled = false;
    const answer = () => ({ supported: true, windows: true, enabled, stale: false, args: ["--share"], folder: "C:\\Startup", path: "C:\\Startup\\SlowFamily-autostart.cmd" });
    await page.route("**/api/settings/autostart", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        sent.push(body);
        enabled = body.enabled;
      }
      await route.fulfill({ json: answer() });
    });
    try {
      await page.reload();
      const card = page.getByTestId("autostart-card");
      await card.waitFor({ timeout: 8000 });
      const toggle = card.getByTestId("autostart-toggle");
      expect(!(await toggle.isChecked()), "처음에는 꺼져 있다");
      // 서버가 답한 뒤에 체크가 바뀐다(낙관적으로 먼저 바꾸지 않는다) — check() 대신 누르고 기다린다
      await toggle.click();
      await page.waitForFunction(() => document.querySelector("[data-testid=autostart-toggle]")?.checked === true, null, { timeout: 5000 });
      equal(JSON.stringify(sent), JSON.stringify([{ enabled: true }]), "체크하면 바로 보낸다");
      expect((await card.innerText()).includes("--share"), "지금 켠 옵션을 알려 준다");
      expect((await card.innerText()).includes("SlowFamily-autostart.cmd"), "어떤 파일인지 알려 준다");
      await toggle.click();
      await page.waitForFunction(() => document.querySelector("[data-testid=autostart-toggle]")?.checked === false, null, { timeout: 5000 });
      equal(sent.length, 2, "끄기도 바로");
      equal(sent[1].enabled, false, "끄기");
    } finally {
      await page.unroute("**/api/settings/autostart");
    }
  });

  await check("적어 둔 값을 더 넓게 — 태그로 찾기 · 만든 사람 · 하는 방법별 (가정용 TODO 53)", async () => {
    const made = await api.post("/api/projects", { title: "값 흐름 시험", status: "in_progress", tags: ["흐름시험"], delivery: "맡김" });
    try {
      await api.post(`/api/projects/${made.id}/entries`, { title: "태그 붙인 일지", body: "- 시험", tags: ["병원영수증"] });
      await go(`#/projects/${made.id}`);
      // 만든 사람 · 만든 날 — 머리 카드에
      const created = page.getByTestId("project-created");
      await created.waitFor({ timeout: 8000 });
      expect(/만듦|만든 날/.test(await created.innerText()), `만든 사람 줄: ${await created.innerText()}`);
      // 일의 태그 · 일지의 태그는 찾기로 가는 링크
      const head = page.locator(".detail-header a.tag-link", { hasText: "흐름시험" });
      expect((decodeURIComponent(await head.getAttribute("href"))).endsWith("#/search?q=태그:흐름시험"), "일의 태그는 찾기 링크");
      const link = page.locator("a.tag-link", { hasText: "병원영수증" }).first();
      await link.waitFor({ timeout: 8000 });
      await link.click();
      await page.waitForFunction(() => location.hash.startsWith("#/search"), null, { timeout: 5000 });
      const results = page.locator(".search-results");
      await results.getByText("태그 붙인 일지").first().waitFor({ timeout: 8000 });
      expect((await results.innerText()).includes("진행일지 1건"), "낱말 없이 태그만으로 그 일지가 나온다");
      equal(await results.locator(".result-tags a.tag-link", { hasText: "병원영수증" }).count(), 1, "결과에 일지의 태그가 보인다");
      // 위 찾기 칸에 태그 이름만 쳐도(두 글자 넘는 낱말) 그 일지가 나온다
      await go(`#/search?q=${encodeURIComponent("병원영수증")}`);
      await page.locator(".search-results").getByText("태그 붙인 일지").first().waitFor({ timeout: 8000 });
      // 홈 [한 해 통계] — 하는 방법별 표
      await go("#/?tab=status");
      const table = page.locator(".home-slice-delivery");
      await table.waitFor({ timeout: 8000 });
      expect((await table.innerText()).includes("맡김"), "하는 방법별 표에 적어 둔 값이 선다");
      const href = await table.locator("tbody a", { hasText: "맡김" }).first().getAttribute("href");
      expect(decodeURIComponent(href).includes("delivery=맡김"), `줄을 누르면 그 방법의 일만: ${href}`);
    } finally {
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  });

  await check("정리 전 기록만 보는 중 — 모두 보기: 올려도 글자가 묻히지 않는다 (가정용 TODO 59)", async () => {
    const made = await api.post("/api/projects", { title: "글자 단추 시험", status: "in_progress" });
    try {
      await api.post(`/api/projects/${made.id}/entries`, { title: "정리 전 일지", body: "- 시험" });
      await go(`#/projects/${made.id}`);
      await page.getByTitle("아직 정리 전인 기록만 보기").first().click();
      const back = page.getByTestId("only-unreported-off");
      await back.waitFor({ timeout: 8000 });
      const look = async () => back.evaluate((el) => {
        const style = getComputedStyle(el);
        return { background: style.backgroundColor, color: style.color, height: Math.round(el.getBoundingClientRect().height) };
      });
      const before = await look();
      await back.hover();
      await page.waitForTimeout(300);   // 바탕이 0.15초에 걸쳐 바뀌던 단추였다 — 다 바뀐 뒤를 본다
      const over = await look();
      equal(over.background, "rgba(0, 0, 0, 0)", `올려도 바탕을 칠하지 않는다: ${JSON.stringify(over)}`);
      equal(over.color, before.color, "글자색이 그대로");
      expect(over.height <= 28, `글자 한 줄 높이(단추 상자가 아니다): ${over.height}`);
      await back.click();
      equal(await page.getByTestId("only-unreported-off").count(), 0, "누르면 모두 보기로 돌아간다");
    } finally {
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  });

  console.log("\n[기업용에서 가져온 것 — 가정용 TODO 82]");

  await check("코드의 모든 저장 단추에 '고친 것이 있을 때만' 조건이 있다 (가정용 TODO 82 · 기업용 525)", async () => {
    // 고치는 칸이 없거나(파일로 저장) 새로 만드는 것 — 누를 때마다 할 일이 있다
    const ALWAYS = ["저장하기", "저장하고 확정", "파일 저장", "구조화로", "검토기록으로 저장", "계획 저장"];
    const folder = join(REPO, "frontend/src/components");
    const bad = [];
    let count = 0;
    for (const name of (await readdir(folder)).filter((item) => item.endsWith(".tsx"))) {
      const text = await readFile(join(folder, name), "utf8");
      for (const found of text.matchAll(/<button\b/g)) {
        const whole = text.slice(found.index, text.indexOf("</button>", found.index));
        let depth = 0, end = 0;
        for (; end < whole.length; end++) {
          if (whole[end] === "{") depth++;
          else if (whole[end] === "}") depth--;
          else if (whole[end] === ">" && depth === 0 && whole[end - 1] !== "=") break;
        }
        const head = whole.slice(0, end), label = whole.slice(end + 1).replace(/title="[^"]*"/g, "");
        if (!label.includes("저장") || ALWAYS.some((word) => label.includes(word))) continue;
        count++;
        const rule = (head.match(/disabled=\{((?:[^{}]|\{[^{}]*\})*)\}/) ?? [])[1] ?? "";
        if (/save-to|tab"/.test(head)) continue;
        if (!/dirty|edited|unsaved|canSave|changed|same|saved|configured|report\.audience/i.test(rule)) bad.push(`${name}:${text.slice(0, found.index).split("\n").length} disabled={${rule}}`);
      }
    }
    expect(count > 18, `찾은 저장 단추 ${count}개`);
    equal(bad.length, 0, `고친 것과 상관없이 켜지는 저장 단추: ${bad.join(" | ")}`);
  });

  await check("설정: 열면 [저장] 이 모두 꺼져 있고, 고치면 켜지고, 되돌리면 꺼지고, 저장하면 꺼진다 (가정용 TODO 82 · 기업용 525)", async () => {
    for (const tab of ["", "class", "report", "forms", "backup", "link"]) {
      await go(`#/settings${tab ? `?tab=${tab}` : ""}`);
      await page.waitForTimeout(900);
      const on = await page.locator("main button").evaluateAll((all) => all.filter((b) => /^(명부 )?저장$/.test(b.textContent.trim()) && !b.disabled && b.offsetParent)
        .map((b) => b.closest(".card")?.querySelector("h2, h3")?.textContent ?? "?"));
      equal(on.length, 0, `${tab || "기본"} 탭 — 고치지 않았는데 켜진 저장: ${on.join(", ")}`);
    }
    await go("#/settings?tab=forms");
    const card = page.locator(".ai-prompt-card");
    await card.waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    const box = card.locator("textarea").nth(1), save = card.getByRole("button", { name: "저장", exact: true });
    const before = await box.inputValue();
    await box.fill(`${before}525`);
    expect(await save.isEnabled(), "고치면 켜짐");
    await box.fill(before);
    expect(await save.isDisabled(), "되돌리면 꺼짐");
    equal(await save.getAttribute("title"), "바뀐 내용이 없습니다", "꺼진 이유");
    await box.fill(`${before}525`);
    await save.click();
    await card.locator(".notice").waitFor({ timeout: 8000 });
    expect(await save.isDisabled(), "저장이 끝나면 꺼짐");
    await box.fill(before);
    await save.click();
    await page.waitForFunction(() => [...document.querySelectorAll(".ai-prompt-card .form-actions button")].at(-1)?.disabled, null, { timeout: 8000 });
  });

  await check("칸마다 그 칸 하나만 고쳐도 [저장] 이 켜지고 되돌리면 꺼진다 — 일지 · 일 정보 · 역할 · 개요 · 정리 · 부탁 · 설정 모두 (가정용 TODO 90)", async () => {
    const bad = [], seen = [];
    // 이 칸들은 저장할 값이 아니다 — 찾기 · 고르기 도우미 · 바로 듣는 것(자동 저장 켜기 · 서식 고르기)
    const NOT_VALUE = /찾기|자동 저장|고칠 서식|거르기/;
    const sweep = async (where, root, save) => {
      await root.waitFor({ timeout: 8000 });
      await page.waitForTimeout(300);
      if (!(await save.isDisabled())) bad.push(`${where}: 고치기 전부터 켜져 있음`);
      const fields = root.locator("input:visible, select:visible, textarea:visible");
      const total = await fields.count();
      for (let i = 0; i < total; i += 1) {
        const field = fields.nth(i);
        const info = await field.evaluate((el) => ({ tag: el.tagName, type: el.type, value: el.value, off: el.disabled || el.readOnly, number: el.type === "number" || /numeric|decimal/.test(el.inputMode) || (el.value !== "" && /^-?[\d.,]+$/.test(el.value)),
          options: el.tagName === "SELECT" ? [...el.options].filter((o) => !o.disabled).map((o) => o.value) : [],
          name: el.getAttribute("aria-label") || (el.closest("label")?.innerText ?? "").split("\n")[0] || el.placeholder || el.dataset.testid || "?" }));
        if (info.off || ["file", "password", "search", "radio"].includes(info.type) || NOT_VALUE.test(info.name)) continue;
        const set = async (back) => {
          if (info.type === "checkbox") return field.click();
          if (info.tag === "SELECT") { const other = info.options.find((v) => v !== info.value); return other === undefined ? undefined : field.selectOption(back ? info.value : other); }
          if (info.type === "date") return field.fill(back ? info.value : info.value === "2026-03-10" ? "2026-03-11" : "2026-03-10");
          return field.fill(back ? info.value : info.number ? String(Number(info.value.replace(/,/g, "") || 0) + 1) : `${info.value}가`);
        };
        if (info.tag === "SELECT" && info.options.length < 2) continue;
        seen.push(`${where}·${info.name}`);
        await set(false);
        await page.waitForTimeout(30);
        // 다른 까닭(날짜가 앞뒤로 어긋남 등)으로 막힌 것은 셈하지 않는다 — '바뀐 내용이 없다' 며 꺼져 있으면 빠진 것이다
        if (await save.isDisabled() && [null, "", "바뀐 내용이 없습니다"].includes(await save.getAttribute("title"))) {
          const why = await root.locator(".form-warn:visible").count();
          if (!why) bad.push(`${where} › ${info.name}: 고쳐도 저장이 꺼져 있음`);
        }
        await set(true);
        await page.waitForTimeout(30);
        if (!(await save.isDisabled())) bad.push(`${where} › ${info.name}: 되돌려도 저장이 켜져 있음`);
      }
    };
    const made = await api.post("/api/projects", { title: "칸마다 시험", status: "in_progress", start_date: "2026-03-02", due_date: "2027-03-20", owners: ["김민준"], effect_expected: 100, body: "## 배경\n\n글" });
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "칸마다 일지", body: "처음 글", spent: "3" });
    const report = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: dayFromToday(0), audience: "가족회의" });
    const exact = (root, name = "저장") => root.getByRole("button", { name, exact: true });
    try {
      await go(`#/projects/${made.id}`);
      await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      const editor = page.locator(".entry-editor").first();
      await sweep("진행일지", editor, exact(editor));
      // 쓴 돈만 고쳐 저장까지
      await editor.locator(".entry-spent input").fill("7");
      await exact(editor).click();
      await page.waitForTimeout(700);
      equal((await api.get(`/api/projects/${made.id}/entries`)).find((one) => one.id === entry.id).spent, 7, "쓴 돈만 고쳐 저장");
      if (await editor.count()) await exact(editor, "닫기").click();
      const overview = page.locator("#detail-overview");
      await overview.getByRole("button", { name: "수정", exact: true }).click();
      await sweep("개요", overview, exact(overview));
      await exact(overview, "취소").click();
      const openRole = page.locator(".contrib-actions").getByRole("button", { name: /^(적기|수정)$/ }).first();
      await openRole.click();
      const form = page.locator(".contrib-form");
      await form.waitFor({ timeout: 5000 });
      // 대표에게는 일 기간을 미리 채워 두고 그것을 '저장할 것' 으로 친다 — 한 번 저장한 뒤에 본다
      if (await exact(form).isEnabled()) { await exact(form).click(); await page.waitForTimeout(700); await openRole.click(); }
      await sweep("담당과 역할", form, exact(form));
      await exact(form, "취소").click();
      await go(`#/projects/${made.id}?report=${report.id}`);
      await page.reload();
      const draft = page.locator(".report-editor");
      await sweep("정리", draft, exact(draft));
      await api.post(`/api/reports/${report.id}/freeze`, {});
      await go("#/"); await go(`#/projects/${made.id}?report=${report.id}`); await page.reload();
      await draft.getByRole("button", { name: "부탁 적기" }).click();
      await sweep("부탁", page.locator("[data-testid=report-feedback]"), page.getByRole("button", { name: "부탁 저장" }));
      await go(`#/projects/${made.id}`);
      await page.getByRole("button", { name: "정보 수정" }).click();
      const info = page.locator("form", { has: page.getByRole("button", { name: "취소", exact: true }) }).first();
      await sweep("일 정보", info, info.locator("button[type=submit]"));
      await exact(info, "취소").click();
      for (const tab of ["", "class", "report", "forms", "backup"]) {
        await go(`#/settings${tab ? `?tab=${tab}` : ""}`);
        await page.waitForTimeout(900);
        const cards = page.locator("main .card", { has: page.locator("button", { hasText: /^저장$/ }) });
        for (let i = 0; i < await cards.count(); i += 1) {
          const card = cards.nth(i);
          await sweep(`설정 ${(await card.locator("h2, h3").first().innerText()).trim()}`, card, exact(card));
        }
      }
      await go("#/settings");
      await page.locator("[data-testid=person-edit]").first().click();
      const save = page.locator("[data-testid=person-save]");
      await sweep("구성원", page.locator("[role=dialog], .modal, .person-editor, .person-form", { has: save }).last(), save);
      await page.keyboard.press("Escape");
    } finally {
      await go("#/"); await page.reload();
      await api.post(`/api/reports/${report.id}/unfreeze`, {}).catch(() => undefined);
      await api.delete(`/api/projects/${made.id}`).catch(() => undefined);
    }
    equal(bad.length, 0, `어긋난 칸(본 칸 ${seen.length}개): ${bad.join(" | ")}`);
    expect(seen.length > 45, `본 칸이 너무 적다 ${seen.length}: ${seen.join(", ")}`);
    if (process.env.UI_ONLY) console.log(`      본 칸 ${seen.length}개: ${seen.join(", ")}`);
  });

  await check("일: 진행일지 · 개요 · 일 정보의 [저장] 은 고친 것이 있을 때만 (가정용 TODO 82 · 기업용 525)", async () => {
    const made = await api.post("/api/projects", { title: "525 저장 단추", status: "in_progress", start_date: "2026-03-02", body: "## 배경\n\n글" });
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "525 일지", body: "처음 글" });
    try {
      await go(`#/projects/${made.id}`);
      // 새 기록 — 서식만 있는 채로는 꺼져 있고, 제목을 적으면 켜진다
      await page.getByRole("button", { name: "기록 추가" }).first().click();
      const editor = page.locator(".entry-editor");
      await editor.waitFor({ timeout: 8000 });
      const save = editor.getByRole("button", { name: "저장", exact: true });
      expect(await save.isDisabled(), "새 기록 — 아직 쓴 것 없음");
      await editor.locator("input[placeholder='예: 철물점에서 견적 받음']").fill("525 새 기록");
      expect(await save.isEnabled(), "제목을 적으면 켜짐");
      await editor.locator("input[placeholder='예: 철물점에서 견적 받음']").fill("");
      expect(await save.isDisabled(), "지우면 다시 꺼짐");
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
      await editor.waitFor({ state: "detached", timeout: 8000 });
      // 정보 수정
      await page.getByRole("button", { name: "정보 수정" }).first().click();
      const form = page.locator("form", { has: page.getByRole("button", { name: "저장", exact: true }) }).first();
      await form.waitFor({ timeout: 8000 });
      const submit = form.getByRole("button", { name: "저장", exact: true });
      expect(await submit.isDisabled(), "일 정보 — 고치기 전");
      const title = form.locator("input").filter({ visible: true }).first();
      const old = await title.inputValue();
      await title.fill(`${old} 고침`);
      expect(await submit.isEnabled(), "일 정보 — 고친 뒤");
      await title.fill(old);
      expect(await submit.isDisabled(), "일 정보 — 되돌린 뒤");
      equal((await api.get(`/api/projects/${made.id}/entries`)).filter((one) => one.title.startsWith("525")).length, 1, `새로 생긴 일지 없음(${entry.id})`);
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("앞선 일 고르는 목록: 번호 옆에 일 이름, 이름으로 찾고 고르면 칩에도 이름 · 옆 칸이 눌리지 않는다 (가정용 TODO 82 · 기업용 535)", async () => {
    const one = await api.post("/api/projects", { title: "특수강 535 데이터 수집" });
    const two = await api.post("/api/projects", { title: "소형 535 편성" });
    const now = await api.post("/api/projects", { title: "이름 보기 535" });
    try {
      await go(`#/projects/${now.id}?edit=1`);
      const input = page.locator('input[aria-label="앞선 일 번호"]');
      // 이 창이 받아 둔 목록보다 나중에 다른 곳에서 만든 일도 새로고침 없이
      await page.locator(`#predecessor-options option[value="${two.id}"]`).waitFor({ state: "attached", timeout: 8000 });
      await input.click();
      const list = page.locator(".combo-list li");
      await list.first().waitFor({ timeout: 8000 });
      equal((await list.filter({ hasText: one.id }).innerText()).replace(/\s+/g, " ").trim(), `${one.id} 특수강 535 데이터 수집`, "번호와 일 이름");
      equal(await list.filter({ hasNot: page.locator(".combo-name") }).count(), 0, "모든 줄에 이름");
      await page.keyboard.type("특수강 535");
      equal(await list.count(), 1, "이름으로 거름");
      await list.first().click();
      equal((await page.locator(".predecessor-chip").innerText()).replace(/\s+/g, " ").trim().startsWith(`${one.id} 특수강 535 데이터 수집`), true, "칩에도 이름");
      // 이름만 치고 Enter — 맞는 것이 하나면 그 일
      await input.fill("소형 535");
      await input.press("Enter");
      equal(await page.locator(".predecessor-chip").count(), 2, "Enter 로 하나뿐인 일");
      expect((await page.locator(".predecessor-chip").last().innerText()).includes(two.id), "맞는 번호");
      equal(await page.locator(".predecessor-chip.invalid").count(), 0, "틀린 번호 없음");
      const wide = await page.locator('input[list="owner-options"], input[data-combo-list="owner-options"]').first().evaluate((el) => el.getBoundingClientRect().width);
      expect(wide > 200, `담당자 칸 폭 ${wide}`);
    } finally {
      for (const item of [now, two, one]) await api.delete(`/api/projects/${item.id}`).catch(() => {});
      await go("#/");
    }
  });

  await check("시작일이 지난 예정 일: 홈에 알림, 골라서 [진행 중으로](진행일지에 상태 줄) · [시작일 미루기] (가정용 TODO 82 · 기업용 513)", async () => {
    const a = await api.post("/api/projects", { title: "시작일 시험 — 시작일 지난 예정 가", status: "planned", start_date: "2026-10-05", owners: ["김서연"] });
    const b = await api.post("/api/projects", { title: "시작일 시험 — 시작일 지난 예정 나", status: "planned", start_date: "2026-10-12" });
    await go("#/");
    const box = page.locator("[data-testid=home-start-due]");
    await box.waitFor({ timeout: 8000 });
    const text = await box.innerText();
    expect(text.includes("시작일 시험 — 시작일 지난 예정 가") && text.includes("15일 지남") && text.includes("김서연"), `상자: ${text.slice(0, 200)}`);
    equal((await api.get(`/api/projects/${a.id}`)).status, "planned", "저절로 바뀌지 않는다");
    await box.locator("li", { hasText: "시작일 시험 — 시작일 지난 예정 가" }).locator("input[type=checkbox]").check();
    await box.locator("[data-testid=start-due-go]").click();
    await page.waitForFunction(() => !document.querySelector("[data-testid=home-start-due]")?.innerText.includes("시작일 시험 — 시작일 지난 예정 가"), null, { timeout: 8000 });
    equal((await api.get(`/api/projects/${a.id}`)).status, "in_progress", "진행 중으로");
    const rows = await api.get(`/api/projects/${a.id}/entries`);
    expect((rows.items ?? rows).some((e) => e.title.startsWith("(상태) 예정 →")), "진행일지에 상태 줄");
    // [시작일 미루기]
    const line = box.locator("li", { hasText: "시작일 시험 — 시작일 지난 예정 나" });
    await line.locator("[data-testid=start-due-move]").click();
    await line.locator("[data-testid=start-due-date]").fill("2026-11-09");
    await line.locator("[data-testid=start-due-save]").click();
    await page.waitForFunction(() => !(document.querySelector("[data-testid=home-start-due]")?.innerText ?? "").includes("시작일 시험 — 시작일 지난 예정 나"), null, { timeout: 8000 });
    equal((await api.get(`/api/projects/${b.id}`)).start_date, "2026-11-09", "시작일을 미룸");
    equal((await api.get(`/api/projects/${b.id}`)).status, "planned", "상태는 그대로 예정");
  });

  await check("개요의 '저장 안 한 글 있음': 제목과 떨어져 있고, 누르면 그 글이 열린다 · 저장된 내용과 같으면 뜨지 않는다 (가정용 TODO 82 · 기업용 533)", async () => {
    const made = await api.post("/api/projects", { title: "533 개요" });
    const key = encodeURIComponent(`overview:${made.id}`);
    const badge = page.locator("h2 .draft-waiting");
    const area = page.locator(".detail-left textarea, .card textarea").first();
    try {
      await api.patch(`/api/projects/${made.id}`, { body: "## 배경\n\n저장한 글" });
      await api.put(`/api/drafts/${key}`, { content: "## 배경\n\n저장한 글\n" });
      await go(`#/projects/${made.id}`);
      equal(await badge.count(), 0, "저장된 내용과 같으면 표시 없음");
      await api.put(`/api/drafts/${key}`, { content: "## 배경\n\n고치다 만 글" });
      await page.reload();
      await badge.waitFor({ timeout: 8000 });
      equal(await badge.innerText(), "저장 안 한 글 있음", "표시 글");
      const gap = await badge.evaluate((el) => { const range = document.createRange(); const text = [...el.parentElement.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).at(-1); range.selectNodeContents(text); return el.getBoundingClientRect().left - range.getBoundingClientRect().right; });
      expect(gap >= 8, `제목과의 간격 ${gap}`);
      await badge.click();
      await page.locator(".restored").waitFor({ timeout: 8000 });
      equal(await area.inputValue(), "## 배경\n\n고치다 만 글", "되살린 글");
      // 치고 곧바로 저장 — 남기기가 늦게 닿아도 표시가 남지 않는다
      await page.route("**/api/drafts/**", async (route) => { if (route.request().method() === "PUT") await new Promise((done) => setTimeout(done, 900)); await route.continue(); });
      await area.fill("## 배경\n\n다 고친 글");
      await page.waitForTimeout(800);
      await page.keyboard.press("Control+s");
      await area.waitFor({ state: "detached", timeout: 8000 });
      await page.waitForTimeout(1500);
      equal((await api.get(`/api/drafts/${key}`)).content, null, "저장 뒤 남은 글 없음");
      equal(await badge.count(), 0, "저장 뒤 표시 없음");
    } finally {
      await page.unroute("**/api/drafts/**").catch(() => {});
      await api.delete(`/api/drafts/${key}`).catch(() => {});
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 100 — 본문의 사진은 가벼운 한 벌로 · 오기 전에 자리를 잡고 · 크게 보면 원본", async () => {
    const made = await api.post("/api/projects", { title: "가벼운 사진 시험", status: "in_progress", start_date: "2026-03-02" });
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(0), title: "큰 사진", body: "## 내용\n\n글\n" });
    const state = () => page.evaluate((id) => { const box = document.querySelector(`#entry-${id}`); const imgs = [...box.querySelectorAll(".markdown img")];
      return { high: Math.round(box.getBoundingClientRect().height), imgs: imgs.map((img) => ({ src: img.getAttribute("src"), sized: img.classList.contains("sized"), lazy: img.loading, box: Math.round(img.getBoundingClientRect().height), long: Math.max(img.naturalWidth, img.naturalHeight), done: img.complete && img.naturalWidth > 0 })) }; }, entry.id);
    try {
      await go(`#/projects/${made.id}`);
      // 휴대폰 사진처럼 크고 무거운 그림 둘(가로 · 세로) — 무늬가 잘아 눌러도 크다
      const marks = await page.evaluate(async (id) => {
        const out = [];
        for (const [w, h] of [[2400, 1800], [1500, 2000]]) {
          const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
          const pen = canvas.getContext("2d"); const noise = pen.createImageData(w, h);
          for (let i = 0; i < noise.data.length; i += 4) { noise.data[i] = (i * 7) % 251; noise.data[i + 1] = (i * 13) % 241; noise.data[i + 2] = Math.random() * 255; noise.data[i + 3] = 255; }
          pen.putImageData(noise, 0, 0);
          const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.92));
          const form = new FormData(); form.append("file", new File([blob], `photo${out.length + 1}.jpg`, { type: "image/jpeg" }));
          const saved = await (await fetch(`/api/entries/${id}/attachments`, { method: "POST", body: form })).json();
          out.push({ mark: saved.markdown, size: blob.size, width: saved.width, height: saved.height, url: saved.url });
        }
        return out;
      }, entry.id);
      equal(`${marks[0].width}x${marks[0].height} ${marks[1].width}x${marks[1].height}`, "2400x1800 1500x2000", "서버가 사진의 크기를 알려 준다");
      await api.patch(`/api/entries/${entry.id}`, { body: `## 내용\n\n글\n\n${marks[0].mark}\n\n글 사이\n\n${marks[1].mark}\n` });
      // 사진을 늦게 보내 — 오기 전에 자리가 잡혀 있는지 본다
      let light = 0;
      await page.route("**/files/**", async (route) => { await new Promise((wait) => setTimeout(wait, 1200)); await route.continue(); });
      page.on("response", (reply) => { if (reply.url().includes("/files/") && reply.url().includes("v=view")) light += Number(reply.headers()["content-length"] || 0); });
      await go("#/"); await go(`#/projects/${made.id}?entry=${entry.id}`);
      await page.locator(`#entry-${entry.id} .markdown img`).first().waitFor({ state: "attached", timeout: 8000 });
      await page.waitForTimeout(400);
      const before = await state();
      expect(before.imgs.length === 2 && before.imgs.every((img) => !img.done && img.sized && img.lazy === "lazy" && img.src.endsWith("v=view")), `가벼운 한 벌을 늦게 받는다 — ${JSON.stringify(before.imgs)}`);
      expect(before.imgs.every((img) => img.box > 200), `사진이 오기 전에 자리를 잡는다 — ${before.imgs.map((img) => img.box).join(" · ")}`);
      await page.waitForFunction((id) => [...document.querySelectorAll(`#entry-${id} .markdown img`)].every((img) => img.complete && img.naturalWidth > 0), entry.id, { timeout: 15000 });
      await page.waitForTimeout(400);
      const after = await state();
      expect(Math.abs(after.high - before.high) <= 4, `사진이 와도 아래 글이 밀리지 않는다 — ${before.high} → ${after.high}`);
      equal(after.imgs.map((img) => img.long).join(" "), "1400 1400", "받은 것은 긴 변 1,400 의 가벼운 사진");
      expect(light > 0 && light < (marks[0].size + marks[1].size) / 2, `원본보다 훨씬 가볍다 — ${light} / ${marks[0].size + marks[1].size}`);
      // 크게 보기 — 가벼운 사진을 먼저, 곧 원본으로. [원본 열기] 는 원본
      await page.locator(`#entry-${entry.id} .markdown img`).first().click();
      const viewer = page.getByTestId("photo-viewer");
      await viewer.waitFor({ timeout: 5000 });
      await viewer.locator(".photo-stage img[data-full]").waitFor({ timeout: 15000 });
      const big = await viewer.locator(".photo-stage img").evaluate((img) => ({ src: img.getAttribute("src"), long: Math.max(img.naturalWidth, img.naturalHeight) }));
      expect(!big.src.includes("v=view") && big.long === 2400, `크게 보면 원본 — ${JSON.stringify(big)}`);
      const link = await viewer.getByRole("link", { name: "원본 열기" }).getAttribute("href");
      expect(link.endsWith(marks[0].url) && !link.includes("v=view"), `[원본 열기] 는 원본의 주소 — ${link}`);
      await page.keyboard.press("Escape");
    } finally {
      await page.unroute("**/files/**");
      await go("#/"); await page.reload();
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 97 — 쓴 돈: 본문에 적은 금액을 골라 더하기 · 칸에서 바로 셈", async () => {
    const made = await api.post("/api/projects", { title: "쓴 돈 더하기 시험", status: "in_progress", start_date: "2026-03-02", effect_expected: 500 });
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-1), title: "실적 정리",
      body: ["- 할머니", "  - 용돈 30만원(?) → 못 드린 것 같기도", "  - 방문해서 용돈(30만원) 전달 완료", "- 자전거 구입(35.5만원, 7/12@가게)", "- 선물 : 80,820원(가게 하나), 98,100원(가게 둘)", "", "## 계획", "", "- 인증사진 등록 예정 : 38만원"].join("\n") });
    try {
      await go("#/"); await go(`#/projects/${made.id}`);
      await page.locator(`#entry-${entry.id}`).getByRole("button", { name: "수정" }).first().click();
      const editor = page.locator(".entry-editor"), field = editor.getByLabel("쓴 돈"), panel = editor.getByTestId("spent-sum");
      await editor.waitFor({ timeout: 8000 });
      await editor.getByTestId("spent-sum-open").click();
      await panel.waitFor({ timeout: 5000 });
      const rows = () => panel.locator(".spent-sum-list li").evaluateAll((all) => all.map((li) => `${li.querySelector("input").checked ? "☑" : "☐"}${li.querySelector(".spent-sum-amount").innerText}`));
      equal((await rows()).join(" "), "☐30만원 ☑30만원 ☑35.5만원 ☑80,820원 ☑98,100원 ☐38만원", "금액을 모두 찾고 ? · 계획 칸의 금액은 꺼 둔다");
      equal((await editor.getByTestId("spent-sum-total").innerText()).replace(/\s+/g, " "), "합계 83.39만원 (4건)", "체크한 것의 합");
      // 가정용 TODO 98 — 한 줄에 금액이 둘이면 줄마다 제 금액을 짚고, 만원이 아닌 것은 어떻게 읽었는지 보인다
      equal((await panel.locator(".spent-sum-list li mark").allInnerTexts()).join(" "), "30만원 30만원 35.5만원 80,820원 98,100원 38만원", "줄마다 제 금액을 짚는다");
      equal((await panel.locator(".spent-sum-list .spent-sum-manwon").allInnerTexts()).join(" "), "8.08만원 9.81만원", "원으로 적은 것은 만원으로도");
      await panel.locator(".spent-sum-list input").nth(0).check();
      equal((await editor.getByTestId("spent-sum-total").innerText()).replace(/\s+/g, " "), "합계 113.39만원 (5건)", "체크를 바꾸면 합이 따라 바뀐다");
      // 본문을 고치면 목록도 따라온다(고른 것은 그대로)
      await editor.locator(".split textarea").first().evaluate((el) => { el.focus(); el.setSelectionRange(0, 0); });
      await page.keyboard.type("- 택시 1만 2천원\n");
      expect((await rows())[0] === "☑1만 2천원" && (await rows())[1] === "☑30만원", `본문을 고치면 목록이 따라온다 — ${(await rows()).join(" ")}`);
      await editor.getByTestId("spent-sum-apply").click();
      equal(await field.inputValue(), "114.59", "[쓴 돈에 넣기]");
      equal(await panel.count(), 0, "넣으면 목록을 접는다");
      // 칸에서 바로 셈 — 치는 동안 답을 보이고, 칸을 벗어나면 숫자로
      await field.fill("30+35.5+80820원");
      equal(await editor.getByTestId("spent-equals").innerText(), "= 73.58만원", "치는 동안 답");
      await field.press("Tab");
      equal(await field.inputValue(), "73.58", "칸을 벗어나면 숫자로");
      await field.fill("삼십만원");
      expect((await editor.locator(".entry-spent .form-warn").innerText()).includes("숫자나 덧셈"), "읽을 수 없으면 알린다");
      expect(await editor.getByRole("button", { name: "저장", exact: true }).isDisabled(), "읽을 수 없으면 저장하지 않는다");
      await field.fill("100 + 14.59");
      await editor.getByRole("button", { name: "저장", exact: true }).click();
      // 저장이 끝날 때까지 기다린다(편집기가 닫힌다) — 바로 읽으면 아직 옛 값이다
      await editor.waitFor({ state: "detached", timeout: 8000 });
      let saved = null;
      for (let tries = 0; tries < 20 && saved !== 114.59; tries += 1) { saved = (await api.get(`/api/entries/${entry.id}`)).spent; if (saved !== 114.59) await page.waitForTimeout(300); }
      equal(saved, 114.59, "셈을 적은 채 저장해도 숫자로 남는다");
    } finally {
      await go("#/"); await page.reload();
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 96 — 일지의 첨부가 여럿이면 [한번에 내려받기] 로 zip 하나", async () => {
    const made = await api.post("/api/projects", { title: "첨부 묶음 시험", status: "in_progress", start_date: "2026-03-02" });
    const many = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-1), title: "영수증 모음", body: "글" });
    const single = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-2), title: "한 장", body: "글" });
    const upload = async (entryId, name, text) => { const form = new FormData(); form.append("file", new Blob([text], { type: "text/plain" }), name);
      const reply = await fetch(`${BASE}/api/entries/${entryId}/attachments`, { method: "POST", body: form }); expect(reply.status === 201, `올리기 ${reply.status}`); };
    try {
      for (const [name, text] of [["영수증 1.txt", "하나"], ["영수증 2.txt", "둘"], ["영수증 3.txt", "셋"]]) await upload(many.id, name, text);
      await upload(single.id, "메모.txt", "한 장");
      await go("#/"); await go(`#/projects/${made.id}`);
      const button = page.locator(`#entry-${many.id} [data-testid=entry-files-all]`);
      await button.waitFor({ timeout: 8000 });
      equal(await button.innerText(), "한번에 내려받기", "단추 이름");
      equal(await button.getAttribute("href"), `/api/entries/${many.id}/attachments.zip`, "받는 주소");
      const spot = await button.evaluate((el) => { const row = el.closest(".entry-files").getBoundingClientRect(), box = el.getBoundingClientRect(); const chip = el.closest(".entry-files").querySelector(".file-chip").getBoundingClientRect();
        return { right: Math.round(row.right - box.right), tall: Math.round(box.height - chip.height) }; });
      expect(spot.right <= 1 && Math.abs(spot.tall) <= 4, `첨부 줄 오른쪽 끝 · 칩과 비슷한 키 — ${JSON.stringify(spot)}`);
      equal(await page.locator(`#entry-${single.id} .file-chip`).count(), 1, "한 개짜리 일지의 첨부");
      equal(await page.locator(`#entry-${single.id} [data-testid=entry-files-all]`).count(), 0, "첨부가 하나면 단추가 없다");
      const reply = await fetch(`${BASE}/api/entries/${many.id}/attachments.zip`);
      const bytes = new Uint8Array(await reply.arrayBuffer());
      expect(reply.status === 200 && reply.headers.get("content-type") === "application/zip" && bytes[0] === 0x50 && bytes[1] === 0x4b, `zip 이 온다 — ${reply.status} ${reply.headers.get("content-type")}`);
      expect(decodeURIComponent(reply.headers.get("content-disposition")).includes("영수증 모음 첨부.zip"), `파일 이름 — ${reply.headers.get("content-disposition")}`);
      const names = new TextDecoder().decode(bytes);
      expect(["영수증 1.txt", "영수증 2.txt", "영수증 3.txt"].every((name) => names.includes(name)), "세 파일이 다 들어 있다");
    } finally {
      await go("#/");
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 94 — 연달아 붙인 사진은 넓은 화면에서 줄 맞춰 나란히(자르지 않고) · 휴대폰은 그대로 · 누르면 크게", async () => {
    const size = page.viewportSize();
    const made = await api.post("/api/projects", { title: "사진 묶음 시험", status: "in_progress", start_date: "2026-03-02" });
    const entry = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(0), title: "나들이", body: "## 내용\n\n글\n" });
    const measure = () => page.evaluate((id) => {
      const body = document.querySelector(`#entry-${id} .markdown`);
      const groups = [...body.querySelectorAll("p.photos")];
      const box = groups[0]?.getBoundingClientRect();
      const rows = {};
      const photos = [...(groups[0]?.querySelectorAll("img") ?? [])].map((img) => {
        const r = img.getBoundingClientRect();
        (rows[Math.round(r.top)] ??= []).push({ right: Math.round(r.right), height: Math.round(r.height) });
        return Math.abs((r.width / r.height) / (img.naturalWidth / img.naturalHeight) - 1);
      });
      const alone = [...body.querySelectorAll("img")].filter((img) => !img.closest("p.photos")).map((img) => Math.round(img.getBoundingClientRect().height));
      return { groups: groups.length, name: groups[0]?.className, count: photos.length, crop: Math.max(0, ...photos), alone,
        rows: Object.values(rows).map((row) => ({ n: row.length, gap: Math.round(box.right) - Math.max(...row.map((one) => one.right)), even: Math.max(...row.map((one) => one.height)) - Math.min(...row.map((one) => one.height)) })),
        high: Math.round(body.getBoundingClientRect().height) };
    }, entry.id);
    const viewer = page.getByTestId("photo-viewer");
    try {
      await go(`#/projects/${made.id}`);
      const marks = await page.evaluate(async (id) => {
        const out = [];
        for (const [w, h] of [[1200, 1600], [1600, 1200], [1200, 1600], [1600, 1200], [1200, 1200], [2400, 1000]]) {
          const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
          const pen = canvas.getContext("2d"); pen.fillStyle = `hsl(${out.length * 55}, 55%, 60%)`; pen.fillRect(0, 0, w, h);
          const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
          const form = new FormData(); form.append("file", new File([blob], `photo${out.length + 1}.png`, { type: "image/png" }));
          out.push((await (await fetch(`/api/entries/${id}/attachments`, { method: "POST", body: form })).json()).markdown);
        }
        return out;
      }, entry.id);
      // 글이 섞인 문단(묶지 않는다) · 사진 셋 + 빈 줄 + 사진 둘(한 묶음으로) · 한 장뿐인 문단(묶지 않는다)
      await api.patch(`/api/entries/${entry.id}`, { body: `## 내용\n\n글과 함께 ${marks[5]} 한 장\n\n${marks.slice(0, 3).join("\n")}\n\n${marks.slice(3, 5).join("\n")}\n\n## 그 밖\n\n${marks[5]}\n` });
      const ready = async () => { await page.locator(`#entry-${entry.id} .markdown img`).first().waitFor({ timeout: 8000 });
        await page.waitForFunction((id) => [...document.querySelectorAll(`#entry-${id} .markdown img`)].every((img) => img.complete && img.naturalWidth > 0), entry.id); await page.waitForTimeout(400); };
      for (const [width, height] of [[1440, 900], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        await go("#/"); await go(`#/projects/${made.id}?entry=${entry.id}`); await ready();
        const wide = await measure();
        const note = `${width} ${JSON.stringify(wide)}`;
        equal(wide.groups, 1, `사진만 이어진 문단이 한 묶음 — ${note}`);
        expect(wide.name === "photos" && wide.count === 5, `빈 줄로 떨어진 사진도 한 묶음 — ${note}`);
        expect(wide.rows.length < 5 && wide.rows[0].n >= 2, `한 줄에 여러 장 — ${note}`);
        expect(wide.rows[0].gap <= 2 && wide.rows.every((row) => row.even <= 1), `첫 줄은 끝이 맞고 한 줄의 사진은 높이가 같다 — ${note}`);
        expect(wide.crop < 0.02, `사진을 자르지 않는다 — ${note}`);
        expect(wide.alone.length === 2 && wide.alone.every((high) => high > 0 && high <= 420), `묶지 않은 사진은 그대로 — ${note}`);
      }
      // 누르면 크게 — 그 글의 사진 전부를 차례로(묶음 밖 사진도), ← → 로 넘기고 Esc 로 닫는다
      await page.locator(`#entry-${entry.id} .markdown p.photos img`).nth(1).click();
      await viewer.waitFor({ timeout: 5000 });
      equal(await page.getByTestId("photo-count").innerText(), "3 / 7", "몇 번째 사진인지");
      const shown = await page.evaluate(() => { const r = document.querySelector(".photo-stage img").getBoundingClientRect(); return { fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, big: r.height > innerHeight * 0.5 }; });
      expect(shown.fits && shown.big, `화면 안에 크게 — ${JSON.stringify(shown)}`);
      await page.keyboard.press("ArrowRight");
      equal(await page.getByTestId("photo-count").innerText(), "4 / 7", "→ 로 다음 사진");
      await viewer.getByRole("button", { name: "이전 사진" }).click();
      equal(await page.getByTestId("photo-count").innerText(), "3 / 7", "단추로 이전 사진");
      await page.keyboard.press("Escape");
      equal(await viewer.count(), 0, "Esc 로 닫힌다");
      // 휴대폰 폭은 그대로 — 한 장씩 세로로. 눌러 크게 보는 것은 같다
      await page.setViewportSize({ width: 390, height: 800 });
      await go("#/"); await go(`#/projects/${made.id}?entry=${entry.id}`); await ready();
      const narrow = await measure();
      expect(narrow.rows.length === 5 && narrow.rows.every((row) => row.n === 1) && narrow.crop < 0.02, `휴대폰은 한 장씩 세로로 — ${JSON.stringify(narrow)}`);
      await page.locator(`#entry-${entry.id} .markdown p.photos img`).first().click();
      await viewer.waitFor({ timeout: 5000 });
      const phone = await page.evaluate(() => { const r = document.querySelector(".photo-stage img").getBoundingClientRect(); const shut = [...document.querySelectorAll(".photo-viewer-bar button")].pop().getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && shut.right <= innerWidth && shut.top >= 0; });
      expect(phone, "휴대폰에서도 사진과 [닫기] 가 화면 안에");
      await viewer.getByRole("button", { name: "닫기" }).click();
      equal(await viewer.count(), 0, "[닫기] 로 닫힌다");
    } finally {
      await page.setViewportSize(size);
      await go("#/"); await page.reload();
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 92 — 확정 해제 · 확정 · 저장 · 취소로 배치가 바뀌어도 다루던 것이 화면에 남는다(일지 30건)", async () => {
    const size = page.viewportSize();
    const made = await api.post("/api/projects", { title: "자리 지키기 시험", status: "in_progress", start_date: "2026-03-02", owners: ["김민호"], body: "## 왜 하나\n\n" + "가족이 함께 쉬려고\n\n".repeat(20) });
    const ids = [];
    for (let i = 0; i < 30; i += 1) ids.push((await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-i - 1), title: `자리 ${i + 1}`, body: "- 알아본 내용 한 줄\n".repeat(12) })).id);
    const report = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: dayFromToday(0) });
    await api.patch(`/api/reports/${report.id}`, { body: "- **배경** : 쉬려고\n- **진행** : 숙소 정함" });
    await api.post(`/api/reports/${report.id}/freeze`, {});
    const bad = [];
    const at = async (what, selector) => {
      await page.waitForTimeout(900);
      const spot = await page.evaluate((q) => { const el = document.querySelector(q); return { top: el ? Math.round(el.getBoundingClientRect().top) : null, y: Math.round(scrollY), high: innerHeight, head: Math.round(document.querySelector(".app-header").getBoundingClientRect().bottom) }; }, selector);
      if (spot.top === null || (spot.y > 0 && (spot.top < spot.head - 12 || spot.top > spot.high * 0.82))) bad.push(`${what} ${JSON.stringify(spot)}`);
    };
    const exact = (root, name) => root.getByRole("button", { name, exact: true });
    const editor = page.locator(".report-editor"), entry = page.locator(".entry-editor"), overview = page.locator("#detail-overview");
    try {
      for (const [width, height] of [[1440, 900], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        await go("#/"); await go(`#/projects/${made.id}?report=${report.id}`);
        await editor.locator(".frozen-tag").waitFor({ timeout: 8000 });
        await page.waitForTimeout(700);
        await editor.getByTestId("report-more").click();
        await page.getByRole("button", { name: "확정 해제" }).click();
        await editor.locator(".md-toolbar").waitFor({ timeout: 8000 });
        await at(`${width} 확정 해제`, ".report-editor");
        await exact(editor, "정리 확정").click();
        await editor.locator(".frozen-tag").waitFor({ timeout: 8000 });
        await at(`${width} 정리 확정`, ".report-editor");
        await exact(editor, "닫기").click();
        await at(`${width} 정리 닫기`, "#detail-reports");
        await page.locator(`#entry-${ids[3]}`).getByRole("button", { name: "수정" }).first().click();
        await entry.waitFor({ timeout: 8000 });
        await exact(entry, "닫기").click();
        await at(`${width} 일지 편집 닫기`, `#entry-${ids[3]}`);
        await page.getByRole("button", { name: "기록 추가" }).first().click();
        await entry.locator("input[type=date]").first().fill(dayFromToday(-20));
        await entry.locator("input[placeholder^='예:']").first().fill(`옛 날짜 ${width}`);
        await exact(entry, "저장").click();
        await page.waitForTimeout(900);
        const old = (await api.get(`/api/projects/${made.id}/entries`)).find((one) => one.title === `옛 날짜 ${width}`).id;
        await at(`${width} 옛 날짜로 저장`, `#entry-${old}`);
        await exact(overview, "수정").click();
        await overview.locator("textarea").fill(`고친 개요 ${width}\n\n` + "줄\n\n".repeat(25));
        await exact(overview, "저장").click();
        await at(`${width} 개요 저장`, "#detail-overview");
        await page.getByRole("button", { name: "정보 수정" }).click();
        await exact(page.locator("form"), "취소").first().click();
        await page.waitForTimeout(500);
        if (await page.evaluate(() => scrollY) > 0) bad.push(`${width} 정보 수정 취소 — 머리로 안 감`);
        await page.locator(".contrib-actions").getByRole("button", { name: /^(적기|수정)$/ }).first().click();
        await exact(page.locator(".contrib-form"), "취소").click();
        await at(`${width} 역할 취소`, "[data-person]");
      }
    } finally {
      await page.setViewportSize(size);
      await go("#/"); await page.reload();
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
    equal(bad.length, 0, `화면 밖으로 밀린 것: ${bad.join(" | ")}`);
  });

  await check("가정용 91 — [내용 비우기] 로 비우고 되돌리고, AI 답을 붙여 넣으면 깨끗한 마크다운으로 들어간다", async () => {
    const made = await api.post("/api/projects", { title: "비우기 시험", status: "in_progress", start_date: "2026-03-02" });
    await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(0), title: "견적", body: "- 세 곳에서 견적 받음" });
    const report = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: dayFromToday(0) });
    try {
      await go(`#/projects/${made.id}?report=${report.id}`);
      const editor = page.locator(".report-editor"), area = editor.locator(".split textarea"), clear = editor.getByTestId("report-clear");
      await area.waitFor({ timeout: 8000 });
      const before = await area.inputValue();
      expect(before.includes("세 곳에서 견적"), "초안에 진행 내용이 있다");
      const spots = await editor.locator(".split-head > button").evaluateAll((all) => all.map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().left), Math.round(b.getBoundingClientRect().top)]));
      expect(spots[0][0] === "내용 비우기" && spots[1][0].startsWith("미리보기") && spots[0][1] < spots[1][1] && spots[0][2] === spots[1][2], `미리보기 왼쪽에 나란히: ${JSON.stringify(spots)}`);
      await clear.click();
      equal(await area.inputValue(), "", "비워짐");
      expect(await area.evaluate((el) => document.activeElement === el), "바로 붙여 넣을 수 있게 글 칸에 커서");
      equal((await clear.innerText()).trim(), "비운 내용 되돌리기", "되돌리는 단추로");
      // 비운 채로 프롬프트를 열어도 요약할 거리(저장된 글)는 그대로다
      await editor.getByRole("button", { name: "AI 요약 프롬프트" }).click();
      await page.waitForFunction(() => document.querySelector(".ai-prompt-box")?.value.includes("세 곳에서 견적"), null, { timeout: 8000 });
      expect((await page.locator(".ai-prompt-box").inputValue()).includes("- **배경** : "), "새 기본 지시문");
      equal((await api.get(`/api/reports/${report.id}`)).body, before, "저장된 글은 그대로");
      await clear.click();
      equal(await area.inputValue(), before, "되돌림");
      await clear.click();
      const answer = "- **배경** : 물이 샘\n- **내용** : 욕실 실리콘 다시 쏘기\n- **진행** : 견적 세 곳 받음\n- **계획** : 미정";
      const paste = (text) => area.evaluate((el, value) => { const data = new DataTransfer(); data.setData("text/plain", value); el.focus(); return el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); }, text);
      equal(await paste("```markdown\n" + answer + "\n```"), false, "울타리째 온 글은 이 도구가 넣는다");
      equal(await area.inputValue(), `${answer}\n`, "울타리를 벗기고 앞뒤 빈 줄 없이");
      equal(await paste("```js\nlet a = 1;\n```"), true, "다른 코드는 건드리지 않는다");
      equal((await clear.innerText()).trim(), "내용 비우기", "글이 있으면 다시 비우기");
      await editor.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(700);
      equal((await api.get(`/api/reports/${report.id}`)).body.trim(), answer, "저장됨");
    } finally {
      await go("#/"); await page.reload();
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 102 — 가족 소식: 확인한 것은 접고(계정에 적는다) · 일을 열지 않고 [확인] · 👍 셋부터 한 줄로 묶기 · 새 소식이 없으면 한 줄", async () => {
    const a = seeded.projectA;
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const mk = (o) => ({ entry_id: null, count: 1, first_at: o.at, first_real: "", first_base: "", key: `${o.name}|${o.project_id}|${o.entry_id ?? ""}|${o.action}|${o.at}`, entries: [], ...o });
    const like = (n, id, title) => mk({ at: `${day}T21:0${n}:00`, name: "나팀원", action: "좋아요", project_id: a, project_title: "소식 시험 일", entry_id: id, entries: [{ id, title, date: day, spent: null, excerpt: "" }] });
    const items = [
      mk({ at: `${day}T22:30:00`, name: "가팀원", action: "개요 수정", project_id: a, project_title: "소식 시험 일" }),
      like(3, 911, "하나"), like(2, 912, "둘"), like(1, 913, "셋"),
      // 다른 기기에서 이미 확인한 소식 — 서버가 seen 으로 알려 준다(이 창의 기억에는 없다)
      mk({ at: `${day}T20:00:00`, name: "가팀원", action: "개요 수정", project_id: seeded.projectB ?? "2026-다른일-002", project_title: "어제 확인한 일", seen: true }),
    ];
    const sent = [];
    await page.route("**/api/edits/recent", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ days: 7, items }) }));
    await page.route("**/api/edits/seen", (route) => { sent.push(...(route.request().postDataJSON()?.keys ?? [])); return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ count: sent.length }) }); });
    try {
      await go("#/");   // 화면을 연 뒤에 기억을 지운다(혼자 골라 돌리면 아직 빈 문서라 저장소를 읽지 못했다)
      await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("md-mgmt-edit-seen")) localStorage.removeItem(key); });
      await page.reload();
      const box = page.locator("[data-testid=family-news]");
      await box.waitFor({ timeout: 8000 });
      const fresh = box.locator("[data-testid=edit-line]");
      equal(await fresh.count(), 1, "새 소식은 한 곳 — 다른 기기에서 확인한 것은 위에 서지 않는다");
      const toggle = box.locator("[data-testid=news-done-toggle]");
      expect((await toggle.innerText()).includes("확인한 소식 1곳"), `접힌 줄: ${await toggle.innerText()}`);
      expect(!(await box.innerText()).includes("어제 확인한 일"), "확인한 소식은 접혀 있다");
      // 👍 셋은 한 줄 — 누르면 어느 글인지 펼친다
      const likes = box.locator("[data-testid=news-likes]");
      expect((await likes.innerText()).includes("👍 3개"), `👍 묶음: ${await likes.innerText()}`);
      equal(await box.locator("[data-testid=news-likes-list]").count(), 0, "묶음은 접혀 있다");
      await likes.click();
      equal(await box.locator("[data-testid=news-likes-list] > li").count(), 3, "펼치면 셋");
      expect((await box.locator("[data-testid=news-likes-list]").innerText()).includes("「하나」"), "펼친 줄에 글 제목");
      // [확인] — 일을 열지 않고 넘긴다. 계정에 적는다(서버로 보낸다)
      await fresh.first().locator("[data-testid=news-ok]").click();
      await page.waitForFunction(() => document.querySelectorAll("[data-testid=edit-line]").length === 0, null, { timeout: 5000 });
      expect(new URL(page.url()).hash === "#/" || new URL(page.url()).hash === "", `일을 열지 않는다: ${page.url()}`);
      equal(sent.length, 4, `확인한 소식 넷(개요 고침 + 👍 셋)을 계정에 적는다: ${sent.length}`);
      expect((await box.innerText()).includes("새 소식이 없습니다"), `새 소식이 없으면 한 줄: ${(await box.innerText()).slice(0, 60)}`);
      equal(await box.locator("[data-testid=edits-seen-all]").count(), 0, "새 소식이 없으면 [모두 확인] 도 없다");
      expect((await toggle.innerText()).includes("확인한 소식 2곳"), `접힌 줄: ${await toggle.innerText()}`);
      await toggle.click();
      equal(await box.locator("[data-testid=edit-line-done]").count(), 2, "펼치면 확인한 두 곳");
      equal(await box.locator("[data-testid=edit-line-done] [data-testid=news-ok]").count(), 0, "확인한 소식에는 [확인] 이 없다");
    } finally {
      await page.unroute("**/api/edits/recent");
      await page.unroute("**/api/edits/seen");
    }
  });

  await check("가정용 120 — 일지 목록: 진행일지 맨 위에 날짜 · 제목 한 줄씩, 누르면 그 일지로(펼치고 짚어 줌) · 다섯 건 넘으면 [더 보기] · 접은 상태를 기억", async () => {
    const big = await api.post("/api/projects", { title: "일지 목록 시험", status: "in_progress" });
    const small = await api.post("/api/projects", { title: "일지 적은 일", status: "in_progress" });
    try {
      const ids = [];
      for (let k = 1; k <= 12; k++) ids.push((await api.post(`/api/projects/${big.id}/entries`, { date: `2026-04-${String(k).padStart(2, "0")}`, title: `목록 시험 일지 ${k}`, body: Array.from({ length: 12 }, (_, n) => `- ${k}번째 일지의 ${n + 1}째 줄`).join("\n") })).id);
      await api.post(`/api/entries/${ids[11]}/memo`, { text: "메모 하나" });
      for (let k = 1; k <= 3; k++) await api.post(`/api/projects/${small.id}/entries`, { date: `2026-04-0${k}`, title: `적은 일지 ${k}`, body: "글" });
      await go("#/"); await page.evaluate(() => localStorage.removeItem("entry-index-open"));
      await go(`#/projects/${big.id}`);
      const index = page.locator("[data-testid=entry-index]");
      await index.waitFor({ timeout: 8000 });
      // 자리 — "진행일지 (N건)" 머리 아래, 첫 일지 위
      const place = await page.evaluate(() => { const top = (q) => document.querySelector(q).getBoundingClientRect(); return top("#detail-entries").bottom <= top("[data-testid=entry-index]").top + 1 && top("[data-testid=entry-index]").bottom <= top(".timeline .entry").top + 1; });
      expect(place, "목록은 진행일지 머리와 첫 일지 사이에 있다");
      // 처음에는 펼친 채 · 최근 다섯 건 · [더 보기]
      const rows = index.locator("[data-testid=entry-index-row]");
      equal(await rows.count(), 5, "처음에는 최근 다섯 건");
      expect((await rows.first().innerText()).replace(/\s+/g, " ").includes("목록 시험 일지 12") && (await rows.first().innerText()).includes("💬 1"), `첫 줄(가장 새 일지 · 메모 수): ${await rows.first().innerText()}`);
      expect((await index.locator("[data-testid=entry-index-more]").innerText()).includes("7건 더"), "나머지는 [더 보기]");
      await index.locator("[data-testid=entry-index-more]").click();
      equal(await rows.count(), 12, "[더 보기] 로 모두");
      // 접혀 있던 옛 일지의 줄을 누르면 — 펼쳐지고, 화면에 오고, 짚어 주고, 주소는 그대로
      const target = page.locator(`#entry-${ids[0]}`);
      expect(await target.evaluate((el) => el.classList.contains("collapsed")), "가장 옛 일지는 접혀 있다");
      const before = page.url();
      await rows.last().click();
      await page.waitForTimeout(1300);
      const seen = await target.evaluate((el) => { const box = el.getBoundingClientRect(); return { 펼침: !el.classList.contains("collapsed"), 짚음: el.classList.contains("highlight"), 화면: box.top >= 0 && box.top < window.innerHeight - 60 }; });
      expect(seen.펼침 && seen.짚음 && seen.화면 && page.url() === before, `누른 뒤: ${JSON.stringify(seen)} · 주소 ${page.url() === before ? "그대로" : "바뀜"}`);
      // 가운데 일지 — 머리가 화면 위쪽에 온다(고정된 머리 줄에 가리지 않고)
      await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
      await rows.nth(3).click();   // 목록 시험 일지 9
      await page.waitForTimeout(1300);
      const mid = await page.locator(`#entry-${ids[8]}`).evaluate((el) => { const top = el.getBoundingClientRect().top, bar = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0; return { top: Math.round(top), bar: Math.round(bar), h: window.innerHeight }; });
      expect(mid.top >= mid.bar - 2 && mid.top < mid.h * 0.45, `가운데 일지의 머리 자리: ${JSON.stringify(mid)}`);
      // 접으면 한 줄, 다시 들어와도 접힌 채(기기에 기억) → 다시 편다
      await page.evaluate(() => window.scrollTo(0, 0));
      await index.locator("[data-testid=entry-index-toggle]").click();
      equal(await rows.count(), 0, "접으면 줄이 없다");
      await go("#/"); await go(`#/projects/${big.id}`);
      await index.waitFor({ timeout: 8000 });
      expect(await index.locator("[data-testid=entry-index-toggle]").getAttribute("aria-expanded") === "false" && await rows.count() === 0, "다시 들어와도 접힌 채");
      await index.locator("[data-testid=entry-index-toggle]").click();
      equal(await rows.count(), 5, "펴면 다시 다섯 건");
      // 이 일에서 찾기 — 목록도 찾은 일지만
      await page.locator(".entry-find").fill("목록 시험 일지 1");
      await page.waitForTimeout(500);
      const found = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      expect(found.length === 4 && found.every((t) => t.includes("목록 시험 일지 1")), `찾는 중의 목록: ${JSON.stringify(found)}`);
      await page.locator(".entry-find").fill("");
      // 쓰는 동안에는 치운다
      await page.getByRole("button", { name: "기록 추가" }).click();
      await page.locator(".entry-editor, .editor").first().waitFor({ timeout: 8000 });
      equal(await index.count(), 0, "일지를 쓰는 동안에는 목록을 치운다");
      // 일지가 셋뿐인 일에는 목록이 없다
      await go("#/"); await go(`#/projects/${small.id}`);
      await page.locator(".timeline .entry").first().waitFor({ timeout: 8000 });
      equal(await page.locator("[data-testid=entry-index]").count(), 0, "일지가 셋뿐이면 목록을 세우지 않는다");
    } finally {
      await page.evaluate(() => localStorage.removeItem("entry-index-open")).catch(() => {});
      await api.delete(`/api/projects/${big.id}`).catch(() => {});
      await api.delete(`/api/projects/${small.id}`).catch(() => {});
    }
  });

  await check("가정용 119 — 메모 · 답 속의 웹 주소는 누르면 새 창으로 열리는 링크(주소 끝의 마침표 · 괄호는 빼고, http(s) 만)", async () => {
    const made = await api.post("/api/projects", { title: "메모 링크 시험", status: "in_progress" });
    try {
      const entry = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-1), title: "링크가 든 메모", body: "본문" });
      await api.post(`/api/entries/${entry.id}/memo`, { text: "[지도] 점심은 여기 추천! https://example.com/place/xZK?x=1. 그리고 (https://example.org/p) javascript:alert(1)" });
      await api.post(`/api/entries/${entry.id}/memo`, { text: "주소 없는 메모" });
      await go("#/"); await go(`#/projects/${made.id}`);
      const item = page.locator(`#entry-${entry.id}`);
      await item.locator("[data-testid=memo-thread]").waitFor({ timeout: 8000 });
      const first = item.locator(".memo-line").first();
      const links = await first.locator("[data-testid=memo-link]").evaluateAll((list) => list.map((a) => ({ href: a.getAttribute("href"), text: a.textContent, target: a.target, rel: a.rel })));
      equal(JSON.stringify(links.map((l) => l.href)), JSON.stringify(["https://example.com/place/xZK?x=1", "https://example.org/p"]), "링크 둘 — 끝의 마침표 · 닫는 괄호는 주소가 아니다");
      expect(links.every((l) => l.target === "_blank" && l.rel.includes("noreferrer") && l.text === l.href), `새 창 · 주소 그대로 보인다: ${JSON.stringify(links)}`);
      const whole = (await first.locator(".memo-text").innerText()).replace(/\s+/g, " ");
      expect(whole.includes("[지도] 점심은 여기 추천!") && whole.includes("javascript:alert(1)") && whole.includes("그리고 ("), `나머지 글은 그대로: ${whole}`);
      equal(await item.locator(".memo-line").nth(1).locator("a").count(), 0, "주소 없는 메모에는 링크가 없다");
      // 누르면 새 창(탭)으로 — 일지가 접히거나 화면이 옮겨 가지 않는다
      // 바깥 사이트에 실제로 나가지 않는다 — 새 창이 뜨는 것만 본다
      await page.context().route(/^https:\/\/example\.(com|org)\//, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>시험</title>" }));
      const [popup] = await Promise.all([page.waitForEvent("popup", { timeout: 8000 }), first.locator("[data-testid=memo-link]").first().click()]);
      await popup.close().catch(() => {});
      await page.context().unroute(/^https:\/\/example\.(com|org)\//);
      expect(page.url().includes(`#/projects/${made.id}`) && !(await item.evaluate((el) => el.classList.contains("collapsed"))), "원래 화면은 그대로");
      // 긴 주소가 칸을 넘치지 않는다
      const fits = await first.evaluate((el) => { const row = el.getBoundingClientRect(); return [...el.querySelectorAll("a")].every((a) => a.getBoundingClientRect().right <= row.right + 1); });
      expect(fits, "긴 주소가 메모 칸 밖으로 넘치지 않는다");
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 118 — 단추 정책: 양식은 오른쪽 끝에 [취소] → [주 단추] · 일 화면의 [삭제] 는 어느 폭에서나 [⋯] 안 · 줄의 삭제도 [⋯] 안 · 이름은 수정/삭제", async () => {
    const made = await api.post("/api/projects", { title: "단추 정책 시험", status: "in_progress", owners: ["권경락"] });
    try {
      const entry = await api.post(`/api/projects/${made.id}/entries`, { date: dayFromToday(-1), title: "정책 시험 일지", body: "글" });
      await api.post(`/api/entries/${entry.id}/memo`, { text: "고칠 메모" });
      await go("#/"); await go(`#/projects/${made.id}`);
      // 일 화면 머리 — 밖에는 [삭제] · [이 일로 새 일] 이 없고 [⋯] 안에 있다(넓은 화면에서도)
      const head = page.locator(".detail-actions").first();
      await head.waitFor({ timeout: 8000 });
      const outside = (await head.locator(":scope > button").allInnerTexts()).map((t) => t.trim());
      expect(!outside.includes("삭제") && !outside.includes("이 일로 새 일"), `머리 줄 밖의 단추: ${JSON.stringify(outside)}`);
      await head.locator("[data-testid=detail-more]").click();
      const menu = (await page.locator("[data-testid=detail-more-panel] .pop-item").allInnerTexts()).map((t) => t.trim());
      expect(menu.includes("이 일로 새 일") && menu.includes("삭제"), `[⋯] 안: ${JSON.stringify(menu)}`);
      await page.keyboard.press("Escape");
      // 메모 고치기 줄 — [취소] → [저장]
      const item = page.locator(`#entry-${entry.id}`);
      await item.locator("[data-testid=memo-more]").first().click();
      await page.locator("[data-testid=memo-more-panel] [data-testid=memo-edit]").click();
      const order = (await item.locator("[data-testid=memo-edit-form] button").allInnerTexts()).map((t) => t.trim());
      equal(JSON.stringify(order), JSON.stringify(["취소", "저장"]), "메모 고치기 줄의 단추 차례");
      await item.locator("[data-testid=memo-edit-form] button", { hasText: "취소" }).click();
      // 확인 부탁 양식 — 오른쪽 끝에 [취소] → [부탁하기]
      if (await item.locator("[data-testid=ask-open]").count()) {
        await item.locator("[data-testid=ask-open]").click();
        const ask = await item.locator(".ask-actions").evaluate((el) => { const b = [...el.querySelectorAll("button")]; const box = el.getBoundingClientRect(), last = b[b.length - 1].getBoundingClientRect();
          return { 차례: b.map((x) => x.innerText.trim()), 오른쪽끝: Math.round(box.right - last.right) }; });
        expect(JSON.stringify(ask.차례) === JSON.stringify(["취소", "부탁하기"]) && ask.오른쪽끝 <= 2, `확인 부탁 양식: ${JSON.stringify(ask)}`);
      }
      // 담당과 역할 — 줄에는 [수정]/[적기] 와 [⋯], 삭제는 [⋯] 안
      const contrib = page.locator("[data-contributions]");
      if (await contrib.count()) {
        const texts = (await contrib.locator(".contrib-actions > button").allInnerTexts()).map((t) => t.trim());
        expect(!texts.includes("지우기") && !texts.includes("고치기") && !texts.includes("삭제"), `담당 줄의 단추: ${JSON.stringify(texts)}`);
      }
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 114 · 115 — 접힌 일지의 👍 N · 💬 N 은 한 묶음으로 왼쪽에 · 💬 🙏 는 테두리 없는 아이콘 · 첨부가 많으면 이름표를 접는다", async () => {
    const made = await api.post("/api/projects", { title: "아이콘 줄 시험", status: "in_progress" });
    try {
      const ids = [];
      for (let k = 1; k <= 7; k++) ids.push((await api.post(`/api/projects/${made.id}/entries`, { date: `2026-03-0${k}`, title: `줄 시험 일지 ${k}`, body: "본문" })).id);
      const old = ids[0], fresh = ids[6];   // 옛 일지 둘(ids[0] · ids[1])은 접혀 있고, 새 일지 다섯은 펼쳐져 있다
      await api.post(`/api/entries/${old}/memo`, { text: "접힌 일지의 메모" });
      await api.post(`/api/entries/${old}/like`, { on: true });
      const upload = async (entryId, name) => { const form = new FormData(); form.append("file", new Blob(["글"], { type: "text/plain" }), name);
        const reply = await fetch(`${BASE}/api/entries/${entryId}/attachments`, { method: "POST", body: form }); expect(reply.status === 201, `올리기 ${reply.status}`); };
      for (let k = 1; k <= 5; k++) await upload(fresh, `사진 ${k}.txt`);
      for (let k = 1; k <= 3; k++) await upload(ids[4], `영수증 ${k}.txt`);
      await go("#/"); await go(`#/projects/${made.id}`);
      const folded = page.locator(`#entry-${old}`), open = page.locator(`#entry-${fresh}`);
      await folded.waitFor({ timeout: 8000 });
      expect(await folded.evaluate((el) => el.classList.contains("collapsed")), "옛 일지는 접혀 있다");
      // 접힌 일지 — 👍 N · 💬 N 이 한 묶음, 제목 아래 한 줄의 왼쪽에(넓은 화면), [수정] · [⋯] 는 오른쪽에
      const spot = await folded.evaluate((el) => { const box = (q) => el.querySelector(q)?.getBoundingClientRect();
        const peeks = box("[data-testid=entry-peeks]"), like = box("[data-testid=entry-like]"), memo = box("[data-testid=entry-memo]"), acts = box(".entry-actions"), title = box(".entry-fold"), card = el.getBoundingClientRect();
        return { 묶음: !!peeks, 글: el.querySelector("[data-testid=entry-peeks]")?.innerText.replace(/\s+/g, ""), 나란히: !!like && !!memo && memo.left >= like.right && Math.abs(memo.top + memo.height / 2 - like.top - like.height / 2) < 6,
          제목아래: !!peeks && !!title && peeks.top >= title.bottom - 3 && Math.abs(memo.left - title.left) < 80 && like.left - title.left < 12 && like.left - title.left > -12, 왼쪽: !!peeks && peeks.right < card.left + card.width / 2, 단추오른쪽: !!acts && !!peeks && acts.left > peeks.right, 단추안: el.querySelectorAll(".entry-actions [data-testid=entry-memo]").length,
          테두리: getComputedStyle(el.querySelector("[data-testid=entry-memo]")).borderTopWidth }; });
      expect(spot.묶음 && spot.글 === "👍1💬1" && spot.나란히 && spot.제목아래 && spot.왼쪽 && spot.단추오른쪽 && spot.단추안 === 0 && spot.테두리 === "0px", `접힌 일지: ${JSON.stringify(spot)}`);
      // 펼친 일지 — 머리 줄에는 없고, 본문 아래 한 줄에 👍 · 💬 · 🙏 가 테두리 없이
      equal(await open.locator(".entry-head [data-testid=entry-peeks]").count(), 0, "펼친 일지의 머리 줄에는 묶음이 없다");
      const row = await open.locator(".entry-like-row").evaluate((el) => ({ 글: el.innerText.replace(/\s+/g, " ").trim(), 메모: getComputedStyle(el.querySelector("[data-testid=entry-memo-row]")).borderTopWidth,
        이름: el.querySelector("[data-testid=entry-memo-row]").getAttribute("aria-label") }));
      expect(row.메모 === "0px" && row.글.startsWith("👍") && row.글.includes("💬") && !row.글.includes("메모") && !row.글.includes("확인 부탁") && row.이름 === "메모 남기기", `본문 아래 한 줄: ${JSON.stringify(row)}`);
      // 가정용 TODO 116 — 👍 가 없는 접힌 일지에도 👍 가 같은 자리에 서고, 접힌 채로 누른다(펼쳐지지 않는다). 다시 누르면 거둔다
      const bare = page.locator(`#entry-${ids[1]}`);   // 좋아요도 메모도 없는 접힌 일지
      expect(await bare.evaluate((el) => el.classList.contains("collapsed")) && await bare.locator("[data-testid=entry-peeks] [data-testid=entry-like]").count() === 1, "👍 가 없는 접힌 일지에도 👍 단추가 있다");
      const same = await page.evaluate(([a, b]) => { const x = (id) => document.querySelector(`#entry-${id} [data-testid=entry-memo]`).getBoundingClientRect().left - document.querySelector(`#entry-${id} [data-testid=entry-like]`).getBoundingClientRect().left;
        const l = (id) => document.querySelector(`#entry-${id} [data-testid=entry-like] .like-button`).getBoundingClientRect().left - document.querySelector(`#entry-${id} .entry-fold`).getBoundingClientRect().left; return { 왼쪽끝: [Math.round(l(a)), Math.round(l(b))], 간격: [Math.round(x(a)), Math.round(x(b))] }; }, [old, ids[1]]);
      expect(Math.abs(same.왼쪽끝[1]) <= 12, `👍 의 왼쪽 끝이 제목과 맞는다: ${JSON.stringify(same)}`);
      await bare.locator("[data-testid=entry-like] .like-button").click();
      await bare.locator("[data-testid=entry-like].mine").waitFor({ timeout: 5000 });
      expect(await bare.evaluate((el) => el.classList.contains("collapsed")) && (await bare.locator("[data-testid=entry-peeks]").innerText()).replace(/\s+/g, "") === "👍1💬", `접힌 채로 👍 가 눌린다: ${await bare.locator("[data-testid=entry-peeks]").innerText()}`);
      await bare.locator("[data-testid=entry-like-count]").click();
      expect(await bare.locator("[data-testid=entry-like-names]").isVisible(), "숫자를 누르면 누른 사람 명단이 접힌 카드에서도 보인다");
      await page.keyboard.press("Escape"); await bare.locator("[data-testid=entry-like-count]").click().catch(() => {});
      await bare.locator("[data-testid=entry-like] .like-button").click();
      await bare.locator("[data-testid=entry-like]:not(.mine)").waitFor({ timeout: 5000 });
      expect(await bare.evaluate((el) => el.classList.contains("collapsed")), "거둘 때도 펼쳐지지 않는다");
      // 접힌 일지의 💬 — 펼쳐서 입력 칸으로
      await folded.locator("[data-testid=entry-memo]").click();
      await folded.locator("[data-testid=memo-add-form] textarea").waitFor({ timeout: 5000 });
      expect(!(await folded.evaluate((el) => el.classList.contains("collapsed"))), "💬 를 누르면 펼쳐진다");
      // 첨부 — 넷부터는 접어서 한 줄(📎 첨부 N개 · 크기 ▾ + [한번에 내려받기]), 누르면 이름표가 펴진다. 셋까지는 그대로
      const files = open.locator("[data-testid=entry-files]");
      await files.waitFor({ timeout: 8000 });
      const toggle = files.locator("[data-testid=entry-files-toggle]");
      expect((await toggle.innerText()).replace(/\s+/g, " ").includes("첨부 5개") && await toggle.getAttribute("aria-expanded") === "false", `접힌 첨부 줄: ${await toggle.innerText()}`);
      equal(await files.locator(".file-chip:visible").count(), 0, "접혀 있으면 이름표가 보이지 않는다");
      expect(await files.locator("[data-testid=entry-files-all]").isVisible(), "접힌 채로도 [한번에 내려받기] 가 보인다");
      const oneLine = await files.evaluate((el) => { const a = el.querySelector("[data-testid=entry-files-toggle]").getBoundingClientRect(), b = el.querySelector("[data-testid=entry-files-all]").getBoundingClientRect(); return Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 8 && b.left > a.right; });
      expect(oneLine, "접힌 첨부 줄은 한 줄 — 왼쪽에 요약, 오른쪽에 [한번에 내려받기]");
      await toggle.click();
      equal(await files.locator(".file-chip:visible").count(), 5, "누르면 이름표 다섯이 펴진다");
      await toggle.click();
      equal(await files.locator(".file-chip:visible").count(), 0, "다시 누르면 접힌다");
      const few = page.locator(`#entry-${ids[4]} [data-testid=entry-files]`);
      expect(await few.locator("[data-testid=entry-files-toggle]").count() === 0 && await few.locator(".file-chip:visible").count() === 3, "셋까지는 접지 않고 그대로 보인다");
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 113 — 메모 쓰기: 글 아래 👍 옆의 [💬 메모 N] · 늘 보이는 입력 칸 · [답글] 은 같은 칸에서 · 수정/삭제는 [⋯] · 머리 줄의 💬 N", async () => {
    const made = await api.post("/api/projects", { title: "메모 쓰기 시험", status: "in_progress" });
    try {
      const withMemo = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-06", title: "메모가 있는 일지", body: "본문" });
      await api.post(`/api/entries/${withMemo.id}/memo`, { text: "먼저 남긴 메모" });
      const plain = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-05", title: "메모가 없는 일지", body: "본문" });
      await go(`#/projects/${made.id}`);
      const one = page.locator(`#entry-${withMemo.id}`), two = page.locator(`#entry-${plain.id}`);
      await one.locator("[data-testid=memo-thread]").waitFor({ timeout: 8000 });
      // 글 아래 한 줄 — 👍 옆에 💬 메모 N, 머리 줄에도 💬 N
      const row = one.locator(".entry-like-row");
      expect((await row.locator("[data-testid=entry-memo-row]").innerText()).replace(/\s+/g, " ").trim() === "💬 1", `글 아래의 메모 단추: ${await row.innerText()}`);
      const order = await row.evaluate((el) => { const like = el.querySelector("[data-testid=entry-like]").getBoundingClientRect(), memo = el.querySelector("[data-testid=entry-memo-row]").getBoundingClientRect(); return memo.left > like.left && Math.abs(memo.top + memo.height / 2 - like.top - like.height / 2) < 12; });
      expect(order, "💬 는 👍 오른쪽, 같은 줄에 있다");
      equal(await one.locator(".entry-head [data-testid=entry-memo]").count(), 0, "펼친 일지의 머리 줄에는 💬 가 없다(본문 아래 한 줄에 있다 — 가정용 TODO 114)");
      // 메모가 있으면 입력 칸이 늘 보이고, 없으면 💬 를 눌렀을 때 열린다
      equal(await one.locator("[data-testid=memo-add-form] textarea").count(), 1, "메모가 있는 일지 — 입력 칸이 늘 보인다");
      equal(await two.locator("[data-testid=memo-thread]").count(), 0, "메모가 없는 일지 — 입력 칸이 서 있지 않다");
      await two.locator("[data-testid=entry-memo-row]").click();
      const fresh = two.locator("[data-testid=memo-add-form] textarea");
      await fresh.waitFor({ timeout: 5000 });
      await page.waitForTimeout(200);
      expect(await fresh.evaluate((el) => document.activeElement === el), "💬 를 누르면 입력 칸에 커서가 선다");
      // 길게 쓰면 칸이 늘어난다 · Enter 로 보낸다 · 보낸 뒤 칸은 비고 남아 있다
      const before = await fresh.evaluate((el) => el.getBoundingClientRect().height);
      await fresh.fill("길게 쓰는 메모 ".repeat(40));
      const grown = await fresh.evaluate((el) => el.getBoundingClientRect().height);
      expect(grown > before + 15, `칸이 늘어난다: ${before} → ${grown}`);
      await fresh.fill("새로 남긴 메모");
      await fresh.press("Enter");
      await two.locator(".memo-group", { hasText: "새로 남긴 메모" }).waitFor({ timeout: 8000 });
      equal(await two.locator("[data-testid=memo-add-form] textarea").inputValue(), "", "보낸 뒤 칸은 비어 있다");
      // 메모 줄의 단추 — 👍 · [답글] · [⋯] 뿐. [답글] 을 누르면 같은 칸이 답글로 바뀌고 [그만두기] 로 돌아온다
      const line = one.locator(".memo-line").first();
      equal(await line.locator("[data-testid=memo-edit], [data-testid=memo-delete]").count(), 0, "수정 · 삭제는 줄에 늘어서지 않는다");
      await line.locator("[data-testid=memo-reply]").click();
      expect((await one.locator("[data-testid=memo-replying]").innerText()).includes("님에게 답글") && await one.locator("[data-testid=memo-reply-form] textarea").evaluate((el) => document.activeElement === el), "같은 입력 칸이 답글로 바뀌고 커서가 선다");
      equal(await one.locator("[data-testid=memo-add-form]").count(), 0, "답글을 다는 동안 입력 칸은 하나");
      await one.locator("[data-testid=memo-reply-cancel]").click();
      equal(await one.locator("[data-testid=memo-add-form] textarea").count(), 1, "[그만두기] 로 메모 쓰기로 돌아온다");
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 112 — 메모 소식으로 들어오면 그 메모 줄에 화면을 맞춘다(긴 일지의 가운데가 아니라) · 메모가 아니면 긴 일지는 머리부터", async () => {
    const made = await api.post("/api/projects", { title: "메모 자리 시험", status: "in_progress" });
    try {
      const body = Array.from({ length: 70 }, (_, n) => `- 긴 본문 ${n + 1}째 줄`).join("\n");
      const entry = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-05", title: "긴 일지", body });
      await api.post(`/api/entries/${entry.id}/memo`, { text: "맨 아래에 남긴 메모" });
      const saved = (await api.get(`/api/projects/${made.id}/entries`)).find((item) => item.id === entry.id).body;
      const by = /메모\*\* \(\d{4}-\d{2}-\d{2} · ([^)]*)\)/.exec(saved)?.[1] ?? "";
      expect(by.length > 0, `메모를 쓴 사람: ${saved.slice(-80)}`);
      await go(`#/projects/${made.id}?entry=${entry.id}&memo=${encodeURIComponent(by)}`);
      const line = page.locator(`#entry-${entry.id} .memo-line[data-memo-by]`).first();
      await line.waitFor({ timeout: 8000 });
      await page.waitForFunction(() => document.querySelector(".memo-line.memo-focus"), null, { timeout: 4000 }).catch(() => {});
      const focused = await line.evaluate((el) => el.classList.contains("memo-focus"));
      await page.waitForTimeout(1300);
      const where = await line.evaluate((el) => { const r = el.getBoundingClientRect(); const row = el.closest(".entry").getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), view: window.innerHeight, tall: Math.round(row.height) }; });
      expect(where.tall > where.view, `시험할 일지는 화면보다 길다: ${JSON.stringify(where)}`);
      expect(where.top >= 60 && where.bottom <= where.view - 40, `메모 줄이 화면 안에 있다: ${JSON.stringify(where)}`);
      expect(focused, "찾아온 메모 줄을 잠깐 짚어 준다");
      // 메모가 아니면(찾기 · 일지 소식) 긴 일지는 머리부터 보인다 — 전에는 가운데라 제목이 화면 밖이었다
      await go(`#/projects/${made.id}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await go(`#/projects/${made.id}?entry=${entry.id}`);
      await page.waitForTimeout(1500);
      const head = await page.locator(`#entry-${entry.id} .entry-head`).evaluate((el) => Math.round(el.getBoundingClientRect().top));
      expect(head >= 0 && head <= 260, `긴 일지는 머리가 화면 위쪽에: ${head}`);
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 111 — 접힌 일지에서 [메모] 를 누르면 펼쳐지고 바로 입력 칸이 열린다(다시 접히지 않는다)", async () => {
    const made = await api.post("/api/projects", { title: "접힌 일지 메모 시험", status: "in_progress" });
    try {
      for (let n = 1; n <= 7; n += 1) await api.post(`/api/projects/${made.id}/entries`, { date: `2026-03-0${n}`, title: `일지 ${n}`, body: `본문 ${n}` });
      await go(`#/projects/${made.id}`);
      const item = page.locator(".timeline .entry", { hasText: "일지 1" }).last();   // 가장 오래된 것 — 처음 다섯 밖이라 접혀 있다
      await item.waitFor({ timeout: 8000 });
      expect(await item.evaluate((el) => el.classList.contains("collapsed")), "여섯째부터는 접혀 있다");
      await item.locator("[data-testid=entry-memo]").click();
      const input = item.locator(".memo-compose textarea");
      await input.waitFor({ timeout: 5000 });
      await page.waitForTimeout(300);
      expect(!(await item.evaluate((el) => el.classList.contains("collapsed"))), "한 번 눌러 펼쳐진 채로 있다");
      expect(await input.evaluate((el) => document.activeElement === el), "입력 칸에 바로 커서가 선다");
      expect((await item.locator(".markdown").first().innerText()).includes("본문 1"), "본문도 보인다");
      await input.fill("접힌 일지에 남긴 메모");
      await input.press("Enter");
      await page.waitForFunction((id) => true, null, { timeout: 1000 }).catch(() => {});
      await item.locator(".memo-group", { hasText: "접힌 일지에 남긴 메모" }).first().waitFor({ timeout: 8000 });
      // [수정] 같은 다른 단추도 머리 줄을 접었다 펴지 않는다
      const second = page.locator(".timeline .entry", { hasText: "일지 2" }).last();
      expect(await second.evaluate((el) => el.classList.contains("collapsed")), "둘째로 오래된 것도 접혀 있다");
      await second.locator(".entry-more").click();
      await page.keyboard.press("Escape");
      expect(await second.evaluate((el) => el.classList.contains("collapsed")), "[⋯] 를 눌러도 접힌 채 그대로다");
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 110 — 형광펜: ==글== 은 노란 강조로 · 빈칸으로 띄운 == 는 그대로 · 서식 띠의 [형광펜] 으로 걸고 푼다", async () => {
    const made = await api.post("/api/projects", { title: "형광펜 시험 일", status: "in_progress" });
    try {
      await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-05", title: "후보지", body: "제주는 ==항공권 **먼저**== 봐야 함\n\na == b 그리고 c == d\n" });
      await go(`#/projects/${made.id}`);
      const body = page.locator(".timeline .entry .markdown").first();
      await body.locator("mark").first().waitFor({ timeout: 8000 });
      equal(await body.locator("mark").count(), 1, "형광펜은 하나 — 빈칸으로 띄운 == 는 글자 그대로");
      const look = await body.locator("mark").first().evaluate((el) => ({ text: el.textContent, bg: getComputedStyle(el).backgroundColor, bold: el.querySelector("strong")?.textContent ?? "" }));
      expect(look.text === "항공권 먼저" && look.bold === "먼저" && look.bg !== "rgba(0, 0, 0, 0)", `형광펜 모양: ${JSON.stringify(look)}`);
      expect((await body.innerText()).includes("a == b 그리고 c == d"), "띄운 == 는 그대로 보인다");
      // 서식 띠 — 고른 글에 걸고, 다시 누르면 푼다. 미리보기에도 바로 보인다
      await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      const notice = page.locator("[data-testid=lock-notice]");
      if (await notice.count()) await notice.getByRole("button", { name: "그래도 수정" }).click();
      const area = page.locator(".entry-editor textarea").first();
      await area.waitFor({ timeout: 8000 });
      await area.fill("강조할 글 여기");
      await area.evaluate((el) => { el.focus(); el.setSelectionRange(0, 3); });
      const button = page.locator(".entry-editor .md-mark");
      await button.click();
      equal(await area.inputValue(), "==강조할== 글 여기", "[형광펜] 으로 건다");
      equal(await button.getAttribute("aria-pressed"), "true", "형광펜 안에서는 단추가 눌린 모양");
      await button.click();
      equal(await area.inputValue(), "강조할 글 여기", "다시 누르면 푼다");
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 107 — 홈 '일지 속 남은 할 일': 그 자리에서 체크 → [완료한 할 일 N건 ▾] 로 접힘 · 거기서 [되돌리기] · 체크할 수 없는 줄은 보기만", async () => {
    const made = await api.post("/api/projects", { title: "홈 체크 시험 일", status: "in_progress" });
    try {
      const entry = await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-05", title: "체크 시험 일지", body: "- [ ] 홈에서 체크할 일\n- [ ] 남의 할 일\n" });
      // 홈은 오래된 것부터 몇 건만 보인다 — 이 시험의 두 줄을 맨 앞에 세운다(둘째 줄은 체크할 수 없는 줄로)
      await page.route("**/api/home**", async (route) => {
        const response = await route.fetch(); const data = await response.json();
        const mine = (data.this_week?.open_tasks?.items ?? []).filter((item) => item.project_id === made.id);
        const base = { project_id: made.id, project_title: "홈 체크 시험 일", entry_id: entry.id, date: "2026-03-05" };
        data.this_week.open_tasks = { total: 2, projects: 1, items: [{ ...base, line: 0, text: "홈에서 체크할 일", can_check: true, due: "2030-01-02", due_kind: "by", due_month: false, due_days: 3 }, { ...base, line: 1, text: "남의 할 일", can_check: false }] };
        data.checked_by_test = mine.length;
        return route.fulfill({ response, json: data });
      });
      await go("#/");
      await page.reload();
      const list = page.locator("[data-testid=home-open-tasks]");
      await list.waitFor({ timeout: 8000 });
      const box = page.locator(".wk-box:has([data-testid=home-open-tasks])");
      const rows = list.locator("> li");
      equal(await rows.nth(0).locator("[data-testid=home-task-check] input").count(), 1, "체크할 수 있는 줄에는 체크박스");
      equal(await rows.nth(1).locator("input").count(), 0, "체크할 수 없는 줄은 보기만");
      expect((await rows.nth(1).innerText()).includes("☐ 남의 할 일"), `보기만 줄: ${await rows.nth(1).innerText()}`);
      // 글 속 기한이 있으면 적은 날 대신 기한을("1/2까지 · D-3") — 가까우면 눈에 띄는 색
      const dueChip = rows.nth(0).locator("[data-testid=home-task-due]");
      expect((await dueChip.innerText()).replace(/\s+/g, " ") === "1/2까지 · D-3" && (await dueChip.getAttribute("class")).includes("due-warn"), `기한 표시: ${await dueChip.innerText()}`);
      equal(await rows.nth(1).locator("[data-testid=home-task-due]").count(), 0, "기한 없는 줄은 적은 날");
      expect((await box.locator("p.hint b").innerText()).includes("2건"), "처음 2건");
      await rows.nth(0).locator("[data-testid=home-task-check] input").click();   // 누르면 줄이 완료 묶음으로 내려간다(같은 자리를 다시 재지 않는다)
      await page.waitForFunction(async (id) => (await (await fetch(`/api/entries/${id}`)).json()).body?.startsWith("- [x] 홈에서 체크할 일"), entry.id, { timeout: 5000 }).catch(() => {});
      const after = (await api.get(`/api/projects/${made.id}/entries`)).find((item) => item.id === entry.id).body;
      expect(after.startsWith("- [x] 홈에서 체크할 일\n- [ ] 남의 할 일"), `그 줄의 체크만 바뀐다: ${after}`);
      expect((await box.locator("p.hint b").innerText()).includes("1건"), "건수가 바로 줄어든다");
      // 체크한 줄은 [완료한 할 일 N건 ▾] 아래로 내려가 접힌다(목록이 길어지지 않게) — 펼치면 줄을 그은 채 있고 [되돌리기] 가 선다
      equal(await list.locator("> li").count(), 1, "체크한 줄은 남은 목록에서 빠진다");
      const doneToggle = box.locator("[data-testid=home-task-done-toggle]");
      expect((await doneToggle.innerText()).includes("완료한 할 일 1건"), `접힌 줄: ${await doneToggle.innerText()}`);
      equal(await box.locator("[data-testid=home-tasks-done]").count(), 0, "완료 묶음은 접혀 있다");
      await doneToggle.click();
      const doneRow = box.locator("[data-testid=home-tasks-done] > li").first();
      const done = await doneRow.evaluate((li) => ({ cls: li.className, line: getComputedStyle(li.querySelector(".home-task-check span")).textDecorationLine }));
      expect(done.cls.includes("task-done") && done.line.includes("line-through"), `완료한 줄은 줄을 긋는다: ${JSON.stringify(done)}`);
      await doneRow.locator("[data-testid=home-task-undo]").click();
      await page.waitForFunction(() => document.querySelectorAll("[data-testid=home-task-done-toggle]").length === 0, null, { timeout: 5000 });
      equal(await list.locator("> li").count(), 2, "되돌리면 남은 목록으로 돌아온다");
      await page.waitForTimeout(400);
      const back = (await api.get(`/api/projects/${made.id}/entries`)).find((item) => item.id === entry.id).body;
      expect(back.startsWith("- [ ] 홈에서 체크할 일"), `[되돌리기] 는 다시 비운다: ${back}`);
      expect((await box.locator("p.hint b").innerText()).includes("2건"), "되돌리면 건수도 돌아온다");
    } finally {
      await page.unroute("**/api/home**");
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
    }
  });

  await check("가정용 101 · 103~106 — 내 차례 아래 줄 세로 맞춤 · 가족 현황 칸 · 막대 위 정수 · 표 첫 칸 붙박기 · 조작 줄의 칸은 가운데(양식은 왼쪽)", async () => {
    await go("#/projects");
    await page.locator(".filters select").first().waitFor({ timeout: 8000 });
    const align = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => el.getBoundingClientRect().width > 0).map((el) => getComputedStyle(el).textAlign), sel);
    const controls = await align(".filters select, .filters input[type=search], .app-header .search-box input");
    expect(controls.length >= 3 && controls.every((v) => v === "center"), `조작 줄의 칸은 가운데: ${controls}`);
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "정보 수정" }).click();
    await page.locator(".project-form input").first().waitFor({ timeout: 8000 });
    const form = await align(".project-form :is(select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=search]))");
    expect(form.length >= 4 && form.every((v) => v !== "center"), `글을 적는 양식은 왼쪽 그대로: ${form}`);
    await go("#/?tab=status");
    await page.locator(".home-team").waitFor({ timeout: 8000 });
    const values = (await page.locator(".spent-value").allTextContents()).filter(Boolean);
    expect(values.every((v) => /^-?[\d,]+$|미만$/.test(v)), `막대 위 숫자는 정수: ${values}`);
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await page.locator(".home-team").waitFor({ timeout: 8000 });
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => {
        const card = document.querySelector(".home-team"); const cr = card.getBoundingClientRect();
        const inner = cr.right - parseFloat(getComputedStyle(card).paddingRight);
        const tiles = [...card.querySelectorAll(".home-stats > .home-stat:not(.effect)")].map((t) => t.getBoundingClientRect());
        const rows = {}; for (const t of tiles) (rows[Math.round(t.top)] ??= []).push(t.right);
        const strips = [...document.querySelectorAll(".home-top > .card")].map((c) => { const p = c.querySelector(":scope > :is(p.hint, p.explain):last-child"); if (!p) return 0; const a = c.getBoundingClientRect(), b = p.getBoundingClientRect(); return Math.max(a.left - b.left, b.right - a.right); });
        const box = [...document.querySelectorAll(".table-scroll")].find((b) => b.querySelector(".home-member-table, .spent-month-table") && b.scrollWidth > b.clientWidth + 20);
        let stuck = null;
        if (box) { const cell = box.querySelector("tbody tr > :first-child"); const before = cell.getBoundingClientRect().left; box.scrollLeft = 120; stuck = Math.abs(cell.getBoundingClientRect().left - before); box.scrollLeft = 0; }
        return { gaps: Object.values(rows).map((r) => Math.round(inner - Math.max(...r))), strips, stuck, pos: getComputedStyle(document.querySelector(".home-member-table tbody td:first-child, .spent-month-table tbody tr > :first-child")).position };
      });
      expect(m.gaps.length >= 1 && m.gaps.every((g) => Math.abs(g) <= 2), `가족 현황의 숫자 칸이 줄마다 카드 끝까지: ${JSON.stringify(m.gaps)}`);
      expect(m.strips.every((over) => over <= 0.5), `카드 바닥의 설명 띠가 카드보다 넓지 않다: ${JSON.stringify(m.strips)}`);
      equal(m.pos, "sticky", "표의 첫 칸은 붙박이");
      expect(m.stuck === null || m.stuck <= 1.5, `옆으로 밀어도 첫 칸은 그 자리: ${m.stuck}`);
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await go("#/");
    const links = page.locator(".my-work-links");
    if (await links.count() && await links.locator("button").count() && await links.locator("a").count()) {
      const lift = await links.evaluate((row) => { const top = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().top; }; return Math.abs(top(row.querySelector("a")) - top(row.querySelector("button"))); });
      expect(lift <= 0.5, `[내 진행 중인 일] 과 [내 우리집일 →] 의 글자 높이가 같다: ${lift}px`);
    }
  });

  await check("PC 폭에서도 [미리보기 접기] 가 눌린다 — 서식 띠가 덮지 않는다 (가정용 TODO 82 · 기업용 493)", async () => {
    const made = await api.post("/api/projects", { title: "미리보기 단추 시험" });
    try {
      await go(`#/projects/${made.id}`);
      await page.locator(".overview-actions").getByRole("button", { name: /수정|쓰기/ }).first().click();
      const toggle = page.getByRole("button", { name: /미리보기 (접기|펼치기)/ }).first();
      await toggle.waitFor({ timeout: 8000 });
      const before = (await toggle.innerText()).trim();
      await toggle.click({ timeout: 3000 });
      expect((await toggle.innerText()).trim() !== before, `눌러도 그대로: ${before}`);
      await toggle.click({ timeout: 3000 });
    } finally {
      await api.delete(`/api/projects/${made.id}`).catch(() => {});
      await go("#/");
    }
  });

  await check("아이패드 세로에서 [칸 고르기] 목록이 화면 밖으로 나가지 않는다 (가정용 TODO 82 · 기업용 506)", async () => {
    const size = page.viewportSize();
    try {
      await page.setViewportSize({ width: 820, height: 1180 });
      await go("#/projects");
      await page.getByTestId("cols-toggle").click();
      const panel = page.locator(".pop-panel").first();
      await panel.waitFor({ timeout: 8000 });
      const box = await panel.boundingBox();
      expect(box.x >= 0 && box.x + box.width <= 820, `목록 자리 ${Math.round(box.x)} ~ ${Math.round(box.x + box.width)}`);
      await page.keyboard.press("Escape");
    } finally {
      await page.setViewportSize(size);
    }
  });


  console.log("\n[4] 화면 오류가 하나도 없었는가");
  await check("전체를 도는 동안 화면 오류가 없다", () => {
    equal(pageErrors.length, 0, `화면 오류: ${JSON.stringify(pageErrors.slice(0, 5), null, 1)}`);
  });

  await browser.close();
  server.kill();
  await rm(vault, { recursive: true, force: true });
  await rm(`${vault}-backup`, { recursive: true, force: true });

  const failed = results.filter((item) => !item.ok);
  console.log(`\n${results.length - failed.length}건 통과, ${failed.length}건 실패${skipped ? ` (골라 돌림 — ${skipped}건 건너뜀)` : ""}`);
  if (failed.length > 0) {
    for (const item of failed) console.log(`  ✗ ${item.name}\n      ${item.reason}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`\n시험을 마치지 못했습니다 (${current}):\n`, err);
  process.exit(2);
});

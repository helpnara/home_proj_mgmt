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
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRAST_HELPERS, AA, AA_LARGE } from "./contrast.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const PORT = Number(process.env.UI_TEST_PORT || 8765);
const BASE = `http://127.0.0.1:${PORT}`;

// ── 오늘을 고정한다 (TODO 219) ──────────────────────────────────────────────
// 보고 날짜 ±365일 · 확정은 1주 앞까지 같은 규칙이 '오늘' 에 기댄다. 실제 오늘을 쓰면 시험에 적은 2026년 날짜가
// 해가 갈수록 규칙 밖으로 밀려 멀쩡한 시험이 깨진다. 서버(MD_MGMT_TODAY) · 브라우저 · 이 파일의 `Date` 가
// 모두 같은 날을 오늘로 본다. 시각은 그날 09:00 에서 실제로 흐른 만큼 흐른다 — 기다림 · 타이머는 그대로.
const FIXED_TODAY = process.env.UI_TODAY || "2026-10-20";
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

async function check(name, fn) {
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
 * 팀원 PC 흉내 — 읽기 전용 공유 시험용 (TODO 191 · 206 ㉖ · 208).
 *
 * 서버는 **자기 인터페이스 주소(LAN IP)에서 온 요청도 주인**으로 본다(206 ㉖: 주인이 안내된 공유 주소로 열어도 쓸 수 있게).
 * 그래서 같은 PC 의 브라우저는 어떤 주소로 열어도 "바깥" 이 될 수 없다. 여기서는 LAN 주소에서 받아 **127.0.0.2 를 보낸 쪽
 * 주소로** 서버에 넘기는 중계를 둔다 — 127.0.0.2 는 루프백이라 어디서나 통하지만 서버 자신의 주소 목록(127.0.0.1 · LAN IP ·
 * PC 이름)에는 없다. 브라우저는 LAN 주소(`http://192.…`)로 열므로 팀원 PC 와 같은 **비보안 컨텍스트**(clipboard API 없음)다.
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
  await api.post("/api/projects", { title: "예정 과제", status: "planned" });
  await api.post("/api/projects", { title: "끝난 과제", status: "done", owners: ["김현우"] });

  await api.post(`/api/projects/${a.id}/entries`, {
    date: "2026-08-20", title: "1차 시제품", body: "## 내용\n\n시제품 1차 제작\n",
  });
  await api.post(`/api/projects/${a.id}/entries`, {
    date: "2026-08-27", title: "측정", body: "## 내용\n\n인장강도 측정\n",
  });
  // 진행일지가 쌓여 화면이 길어진 과제 — [맨 위로]가 필요해지는 바로 그 상황이다.
  for (let day = 1; day <= 14; day += 1) {
    await api.post(`/api/projects/${a.id}/entries`, {
      date: `2026-07-${String(day).padStart(2, "0")}`,
      title: `${day}일차 진행`,
      body: "## 내용\n\n" + "설비 조건을 바꿔 가며 시험했다.\n".repeat(6),
    });
  }

  const first = await api.post(`/api/projects/${a.id}/reports/draft`, {
    report_date: "2026-08-25", audience: "전사 주요업무 보고",
  });
  await api.patch(`/api/reports/${first.id}`, {
    body: "## 보고 요약\n\n- 시제품 1차 제작 완료\n- 협력사 미팅\n\n## 다음 계획\n\n2차 착수\n",
  });
  await api.post(`/api/reports/${first.id}/freeze`);

  const second = await api.post(`/api/projects/${a.id}/reports/draft`, {
    report_date: "2026-09-08", audience: "전사 주요업무 보고",
  });
  await api.patch(`/api/reports/${second.id}`, {
    body: "## 보고 요약\n\n- 시제품 2차 제작 완료\n- 협력사 미팅\n\n## 다음 계획\n\n양산성 검토\n",
  });
  await api.post(`/api/projects/${b.id}/reports/draft`, {
    report_date: "2026-09-01", audience: "팀 주간회의",
  });
  return { projectA: a.id, projectB: b.id, draft: second.id };
}

// ── 본 시험 ──────────────────────────────────────────────────────────────────
async function main() {
  const vault = await mkdtemp(join(tmpdir(), "md-mgmt-ui-"));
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
    return opened;
  };
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // 화면에서 난 오류는 소리 없이 사라진다. 전부 모아 두었다가 시험 끝에 따진다.
  const pageErrors = [];
  page.on("console", (message) => message.type() === "error" && pageErrors.push(message.text()));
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

  const seeded = await seed();

  /** 홈 [할 일] 의 다가오는 팀원 일정을 모두 편다 — 3줄 + "나머지 n건 ▾" (249 ④) */
  const openUpcoming = async () => {
    const more = page.locator(".home-upcoming + .home-more");
    if ((await more.count()) && (await more.getAttribute("aria-expanded")) !== "true") {
      await more.click();
      await page.waitForTimeout(200);
    }
  };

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
    ["과제 목록", "#/projects", ".grid"],
    ["과제 상세", `#/projects/${seeded.projectA}`, ".project-detail, .detail-columns"],
    ["보고 대상", "#/reports", ".candidates .grid"],
    ["보고 이력", "#/history", ".history-list"],
    ["팀원 역량", "#/skills", ".skills"],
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
      equal(listed, counted, `"${label}" 을 눌렀을 때 나오는 과제 수`);
      await chip.click(); // 해제
      await page.waitForTimeout(300);
    }
  });

  await check("보고 이력을 피보고자로 거른다", async () => {
    await go("#/history");
    const all = await page.locator(".history-list li").count();
    await page.fill(".history-filters input[list]", "주간");
    await page.waitForTimeout(600);
    const some = await page.locator(".history-list li").count();
    expect(some > 0 && some < all, `거르기가 듣지 않았습니다 (전체 ${all}, 거른 뒤 ${some})`);
  });

  await check("보고 문서에서 지난 보고 대비 변경분이 나온다", async () => {
    await go(`#/projects/${seeded.projectA}?report=${seeded.draft}`);
    await page.getByRole("button", { name: "지난 보고 대비" }).click();
    await page.waitForTimeout(600);
    expect(await page.locator(".diff-add").count() > 0, "추가된 줄이 없습니다");
    expect(await page.locator(".diff-del").count() > 0, "삭제된 줄이 없습니다");
  });

  await check("홈의 수를 누르면 그 조건의 과제 목록으로 이어진다", async () => {
    // DESIGN 5.8 의 약속 — 이어지지 않는 수는 홈에 두지 않는다.
    await go("#/?tab=status");
    const stat = page.locator(".home-team .home-stat").first();
    const counted = Number((await stat.locator("strong").innerText()).replace(/[^0-9]/g, ""));
    await stat.click();
    await page.waitForTimeout(800);
    const listed = await page.locator(".grid tbody tr:not(.empty-row)").count();
    equal(listed, counted, "홈의 과제 수와 목록에 실제로 선 줄 수");
  });

  await check("홈의 두 표가 상태 여섯 칸을 모두 세운다 — 모든 줄이 빈 상태는 숨기고 '숨긴 열' 로 밝힌다 (75 · 232 ③)", async () => {
    // 줄끼리 세로로 견주는 표라, 칸이 줄마다 달라지면 비교가 안 된다 (TODO 75). 통째로 빈 열은 숨기되 말없이 숨기지 않는다 (232)
    await go("#/?tab=status");
    const labels = (await api.get("/api/meta")).statuses.map((item) => item.label);
    for (const [name, selector] of [
      ["팀원별", ".home-members"],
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

  await check("홈이 팀원별 성과와 담당 중복을 함께 보여 준다", async () => {
    await go("#/?tab=status");
    expect(await page.locator(".home-member-table tbody tr").count() > 0, "팀원 줄이 없습니다");
    // 공동 담당 과제가 있으면 사람별 합이 팀 합계를 넘는다. 그 사실을 숨기면 안 된다.
    const text = await page.locator(".home-members").innerText();
    expect(text.includes("담당 중복 포함"), "담당 중복을 밝히는 문구가 없습니다");
  });

  await check("과제별 보고 표에서 칸을 누르면 그 보고가 열린다", async () => {
    // 홈에 있던 표를 보고 이력으로 옮겼다 — 팀이 크면 줄이 과제 수만큼 늘어난다 (TODO 79).
    await go("#/history");
    const hit = page.locator(".month-grid .month-hit").first();
    expect(await hit.count() > 0, "보고가 찍힌 칸이 없습니다");
    const label = (await hit.innerText()).trim();
    await hit.click();
    await page.waitForTimeout(900);
    expect(page.url().includes("report="), `보고를 열지 않았습니다: ${page.url()}`);
    expect(await page.locator(".report-editor, .snapshot").count() > 0, `보고가 안 열렸습니다 (${label})`);
  });

  await check("보고가 한 번도 없는 과제 — 기본은 숨기고 수를 알리며, [보고 있는 과제만]을 끄면 줄로 선다 (316)", async () => {
    // 한 줄이 통째로 비면 "올해 한 번도 보고하지 않은 과제" 다. 그 사실이 보여야 한다 — 기본은 수(n건 숨김)로, 끄면 줄로.
    await go("#/history");
    await page.locator(".month-grid").waitFor({ timeout: 8000 });
    equal(await page.locator(".month-grid tbody tr.quiet-row").count(), 0, "기본은 보고 있는 과제만");
    expect((await page.locator("[data-testid=month-quiet-count]").innerText()).includes("보고 없는 과제"), "숨긴 수를 알린다");
    await page.locator("[data-testid=month-only-reported]").uncheck();
    const rows = await page.locator(".month-grid tbody tr").count();
    const projects = (await api.get("/api/projects")).filter((p) => !p.no_report).length;
    expect(rows >= projects, `줄이 모자랍니다 (줄 ${rows}, 올해 과제 ${projects})`);
    expect(await page.locator(".month-grid tbody tr.quiet-row").count() > 0,
      "보고 없는 과제 줄이 없습니다");
    await page.locator("[data-testid=month-only-reported]").check();
  });

  await check("효과 금액은 둘째 자리까지 저장되고, 첫째 자리로 보인다", async () => {
    // 저장은 둘째 자리(TODO 76), 표시는 어디서나 첫째 자리(TODO 156) — 1.25 는 1.3 으로 선다.
    // 새 과제를 만들지 않는다 — 과제 수를 세는 다른 시험이 흔들린다.
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 1.25 });
    equal((await api.get(`/api/projects/${seeded.projectA}`)).effect_expected, 1.25, "저장 값");
    await go("#/projects");
    const row = page.locator(".grid tbody tr").filter({ hasText: "고강도 소재 개발" }).first();
    const text = await row.innerText();
    expect(text.includes("1.3") && !text.includes("1.25"), `1.3 으로 안 보입니다: ${text}`);
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 3.5 });
  });

  await check("홈 [팀 현황] 탭이 팀 현황과 연도별 추이를 한 줄로 놓는다", async () => {
    // 세로로 쌓으면 오른쪽이 통째로 빈다 (TODO 78 · 123). 232 부터 [할 일] 은 탭으로 갈렸다 — 나란히 서는 것은 팀 현황 · 추이
    await page.setViewportSize({ width: 1500, height: 900 });
    await go("#/?tab=status");
    // 연도별 추이는 해가 둘 이상일 때만 선다 — 이 시험 자료가 한 해뿐이면 다음 해 과제를 하나 둔다
    const nextYear = await api.post("/api/projects", { title: "이웃 해 과제", status: "planned", start_date: `${new Date().getFullYear() + 1}-02-01` });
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

  await check("별도 보고 불필요 과제는 보고 대상 후보에서 빠진다", async () => {
    // 단순 현황 관리를 과제로 세운 경우. 매주 눈으로 걸러 내지 않아도 되게 한다 (TODO 80).
    // 새 과제를 만들지 않는다 — 과제 수와 보고 대상 순서를 보는 다른 시험이 흔들린다.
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

  await check("과제 정보 화면에서 별도 보고 불필요를 켠다", async () => {
    await go(`#/projects/${seeded.projectB}`);
    await page.getByRole("button", { name: "과제 정보 수정" }).click();
    await page.waitForTimeout(500);
    // 체크 칸이 둘이 됐다(효과성 비대상 · 별도 보고 불필요, TODO 125) — 이름으로 집는다.
    const box = page
      .locator("label.check-label", { hasText: "별도 보고 불필요" })
      .locator("input[type=checkbox]");
    equal(await box.count(), 1, "체크 칸이 없습니다");
    await box.check();
    await page.getByRole("button", { name: "저장" }).first().click();
    await page.waitForTimeout(1000);
    equal((await api.get(`/api/projects/${seeded.projectB}`)).no_report, true, "저장된 값");
    await api.patch(`/api/projects/${seeded.projectB}`, { no_report: false });
  });

  await check("홈은 기대효과와 실증효과를 합치지 않는다", async () => {
    await go("#/?tab=status");
    const text = await page.locator(".home-stat.effect").innerText();
    expect(text.includes("기대") && text.includes("실증"), `둘이 나뉘어 있지 않습니다: ${text}`);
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

  console.log("\n[2-8] 팀원 역량 이력 (TODO 72)");

  // 기본 연도가 올해이므로 기록도 오늘 날짜로 만든다 — 해가 바뀌어도 시험이 흔들리지 않는다.
  const todayStr = new Date().toISOString().slice(0, 10);

  await check("기록 단위는 사람이되, 목록에서는 한 행사가 한 줄이다", async () => {
    // 저장은 사람 수만큼이어야 집계에서 빠지는 사람이 없고 (TODO 74),
    // 화면은 행사 하나로 접혀야 "올해 몇 번 갔나"를 눈으로 셀 수 있다 (TODO 85).
    for (const name of ["권경락", "김현우", "이수민"]) {
      await api.post("/api/activities", {
        person: name, date: todayStr, kind: "expo", title: "스마트제조 박람회",
      });
    }
    equal(
      (await api.get("/api/activities")).filter((row) => row.title === "스마트제조 박람회").length,
      3,
      "저장된 기록 수",
    );
    await go("#/skills?tab=records");
    const row = page.locator(".activity-list > li").filter({ hasText: "스마트제조 박람회" });
    equal(await row.count(), 1, "화면에 선 행사 줄 수");
    equal(await row.locator(".activity-person").count(), 3, "그 줄에 붙은 사람 수");
    // 고치고 지우는 일은 사람마다 따로다.
    equal(await row.locator(".activity-person-row").count(), 3, "사람마다 붙는 수정·삭제");
  });

  await check("시간·비용은 비워 두어도 되고, 채운 것만 합계에 들어간다", async () => {
    await api.post("/api/activities", {
      person: "권경락", date: todayStr, kind: "education",
      title: "열처리 공정 심화 과정", hours: 16, cost: 350000,
      takeaway: "소입 조건 설계 기준을 정리해 옴",
    });
    await go("#/skills?tab=people");
    const text = await page.locator(".skills-top .card").first().innerText();
    // 앞서 넣은 세 건은 시간·비용이 비어 있다. 그것이 0 으로 굳으면 합계가 흔들린다.
    expect(text.includes("16h"), `교육 시간 합계가 16h 가 아닙니다: ${text}`);
    expect(text.includes("350,000원"), `비용 합계가 안 맞습니다: ${text}`);
  });

  await check("기록이 없는 사람이 면담 대상으로 먼저 뜬다", async () => {
    await api.post("/api/people", { name: "박지훈" });
    await go("#/skills?tab=people");
    const quiet = await page.locator(".skills-quiet").innerText();
    expect(quiet.includes("박지훈"), `기록 없는 사람이 안 뜹니다: ${quiet}`);
  });

  await check("사람을 누르면 그 사람의 기록만 남는다", async () => {
    await go("#/skills?tab=records");
    // 행사 줄은 접히므로 사람 칩 수(= 참여 기록 수)로 본다.
    const before = await page.locator(".activity-list .activity-person").count();
    // 사람별 표의 이름을 누르면 [기록] 탭으로 그 사람의 기록이 선다 (TODO 232 ②)
    await go("#/skills?tab=people");
    await page.locator(".skills-table tbody .linkish").first().click();
    await page.waitForTimeout(800);
    expect(page.url().includes("tab=records"), `기록 탭으로 가지 않았습니다: ${page.url()}`);
    const after = await page.locator(".activity-list .activity-person").count();
    expect(after > 0 && after < before, `걸러지지 않았습니다 (전체 ${before}, 거른 뒤 ${after})`);
    expect(page.url().includes("person="), `조건이 주소에 없습니다: ${page.url()}`);
  });

  await check("역량 기록을 화면에서 추가한다", async () => {
    await go("#/skills?tab=records");
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    await page.fill('.activity-form input[placeholder^="예: 권경락, 김현우"]', "이수민");
    await page.fill('.activity-form input[placeholder^="예: 열처리"]', "화면에서 넣은 기록");
    await page.locator(".activity-form").getByRole("button", { name: "저장" }).click();
    await page.waitForTimeout(1200);
    const list = await page.locator(".activity-list").innerText();
    expect(list.includes("화면에서 넣은 기록"), `추가한 기록이 안 보입니다: ${list}`);
  });

  await check("여러 명을 한 번에 넣으면 사람 수만큼 나뉜다", async () => {
    // 실사용에서 "A,B" 한 덩이가 사람 하나로 굳었던 사고를 막는 자리다 (TODO 74).
    await go("#/skills?tab=records");
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    await page.fill('.activity-form input[placeholder^="예: 권경락, 김현우"]', "권경락, 김현우");
    await page.fill('.activity-form input[placeholder^="예: 열처리"]', "둘이 같이 간 교육");
    // 저장 전에 무엇이 만들어질지 화면이 미리 말해 준다.
    const hint = await page.locator(".activity-form").innerText();
    expect(hint.includes("2건"), `나뉠 건수를 미리 알려 주지 않습니다: ${hint}`);
    await page.locator(".activity-form").getByRole("button", { name: /저장/ }).click();
    await page.waitForTimeout(1400);

    equal(
      (await api.get("/api/activities")).filter((row) => row.title === "둘이 같이 간 교육").length,
      2,
      "나뉜 기록 수",
    );
    const rows = page.locator(".activity-list > li").filter({ hasText: "둘이 같이 간 교육" });
    equal(await rows.count(), 1, "화면에 선 행사 줄 수");
    equal(await rows.locator(".activity-person").count(), 2, "그 줄에 붙은 사람 수");
    // 사람별 표에 "권경락, 김현우" 같은 없는 사람이 생기면 안 된다.
    await go("#/skills?tab=people");
    const table = await page.locator(".skills-table").innerText();
    expect(!table.includes("권경락,"), `붙은 이름이 표에 남았습니다: ${table}`);
  });

  await check("명부에서 이름을 눌러 넣는다", async () => {
    await go("#/skills?tab=records");
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    const chip = page.locator(".activity-form .tag-pick").first();
    const name = (await chip.innerText()).trim();
    await chip.click();
    await page.waitForTimeout(250);
    equal(
      await page.locator('.activity-form input[placeholder^="예: 권경락, 김현우"]').inputValue(),
      name,
      "명부를 눌러 넣은 이름",
    );
    await page.locator(".activity-form").getByRole("button", { name: "취소" }).click();
  });

  await check("수정 폼은 누른 기록 바로 아래에서 열린다", async () => {
    // 화면 맨 위에서 열면 방금 누른 자리가 밀려나 무엇을 고치는 중인지 알 수 없다.
    await go("#/skills?tab=records");
    // 여럿이 간 행사는 사람마다 단추가 있으므로, 혼자 간 기록으로 확인한다.
    const row = page.locator(".activity-list > li").filter({ hasText: "열처리 공정 심화 과정" }).first();
    await row.getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(500);
    equal(await row.locator(".activity-form").count(), 1, "누른 줄 안에 열린 수정 폼");
    equal(await page.locator(".activity-form").count(), 1, "화면 전체의 수정 폼 수");
    await row.locator(".activity-form").getByRole("button", { name: "취소" }).click();
  });

  await check("여러 날에 걸친 교육은 기간으로 보인다", async () => {
    // 그저께부터 오늘까지 — 지난 기록 (미래면 예정이다, TODO 221)
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    await api.post("/api/activities", {
      person: "권경락", kind: "education", title: "사흘짜리 교육",
      date: twoDaysAgo, end_date: todayStr,
    });
    await go("#/skills?tab=records");
    const row = page.locator(".activity-list > li").filter({ hasText: "사흘짜리 교육" }).first();
    const text = await row.locator(".activity-date").innerText();
    expect(text.includes("~"), `기간으로 보이지 않습니다: ${text}`);
  });

  await check("과제 번호 일괄 변경 미리보기가 바뀔 목록을 보여 준다", async () => {
    await go("#/settings");
    await page.fill('input[placeholder^="예: 소재"]', "소재");
    await page.getByRole("button", { name: "기존 과제 번호도 맞추기…" }).click();
    await page.waitForTimeout(600);
    const rows = await page.locator(".renumber-list li").count();
    equal(rows, 4, "바뀔 과제 수");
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

  await check("보고 대상에서 연 과제는 보고 대상으로 돌아간다", async () => {
    await go("#/reports");
    await page.locator(".grid tbody tr .plain-link").first().click();
    await page.waitForTimeout(700);
    equal((await backLabel()).trim(), "← 보고대상", "뒤로 가기 문구");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/reports"), `보고 대상으로 안 갔습니다: ${page.url()}`);
  });

  await check("보고 이력에서 연 보고는 보고 이력으로 돌아간다", async () => {
    await go("#/history");
    await page.locator(".history-list a").first().click();
    await page.waitForTimeout(900);
    equal((await backLabel()).trim(), "← 보고이력", "뒤로 가기 문구");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/history"), `보고 이력으로 안 갔습니다: ${page.url()}`);
  });

  await check("검색 결과에서 연 과제는 검색 결과로 돌아간다", async () => {
    await go("#/search?q=시제품");
    await page.locator("main a[href*='#/projects/']").first().click();
    await page.waitForTimeout(700);
    equal((await backLabel()).trim(), "← 검색 결과", "뒤로 가기 문구");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("q=") && page.url().includes("search"), `검색 결과로 안 갔습니다: ${page.url()}`);
  });

  await check("과제 목록에서 연 과제는 지금까지처럼 과제 목록으로 돌아간다", async () => {
    await go("#/projects");
    await page.locator(".grid tbody tr").first().click();
    await page.waitForTimeout(700);
    equal((await backLabel()).trim(), "← 과제목록", "뒤로 가기 문구");
  });

  await check("거른 조건이 주소에 남고, 돌아왔을 때 그대로 살아난다", async () => {
    await go("#/history");
    await page.fill(".history-filters input[list]", "주간");
    await page.waitForTimeout(700);
    const filtered = await page.locator(".history-list li").count();
    expect(page.url().includes("audience="), `조건이 주소에 없습니다: ${page.url()}`);

    // 보고를 열었다가 뒤로 가기 — 조건이 살아 있어야 한다
    await page.locator(".history-list a").first().click();
    await page.waitForTimeout(900);
    await page.locator(".back").first().click();
    await page.waitForTimeout(900);
    equal(await page.locator(".history-filters input[list]").inputValue(), "주간", "되돌아온 뒤 피보고자 조건");
    equal(await page.locator(".history-list li").count(), filtered, "되돌아온 뒤 걸러진 건수");
  });

  await check("과제 목록의 조건도 주소에 남는다", async () => {
    await go("#/projects");
    await page.selectOption(".filters select", { index: 1 }); // 상태 하나 고르기
    await page.waitForTimeout(600);
    expect(page.url().includes("status="), `조건이 주소에 없습니다: ${page.url()}`);
  });

  await check("주소만으로도 걸러진 화면을 열 수 있다 (즐겨찾기)", async () => {
    await go("#/history?audience=" + encodeURIComponent("팀 주간회의"));
    equal(await page.locator(".history-filters input[list]").inputValue(), "팀 주간회의", "주소로 연 조건");
    expect(await page.locator(".history-list li").count() > 0, "걸러진 결과가 없습니다");
  });

  await check("상단 메뉴를 누르면 조건이 풀리고 주소도 그에 맞는다", async () => {
    // 주소가 화면을 속이면 안 된다 — #/projects 인데 걸러진 채로 남아 있으면 안 된다.
    await go("#/projects?status=done");
    expect(await page.locator(".filters select").first().inputValue() === "done", "주소의 조건이 안 걸렸습니다");
    await page.locator("nav a[href='#/projects']").click();
    await page.waitForTimeout(700);
    equal(await page.locator(".filters select").first().inputValue(), "", "메뉴를 누른 뒤 상태 조건");
  });

  await check("상세 안에서 보고를 열고 닫아도 온 곳을 잃지 않는다", async () => {
    await go("#/reports");
    await page.locator(".grid tbody tr .plain-link").first().click();
    await page.waitForTimeout(700);

    const report = page.locator(".report-open").first();
    expect(await report.count() > 0, "상세에 열어 볼 보고가 없습니다 (시험 자료 문제)");
    await report.click();
    await page.waitForTimeout(800);
    expect(await page.locator(".report-editor").count() > 0, "보고가 열리지 않았습니다");

    equal((await backLabel()).trim(), "← 보고대상", "보고를 연 뒤 뒤로 가기");
    await page.locator(".back").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/reports"), `보고 대상으로 안 갔습니다: ${page.url()}`);
  });

  console.log("\n[2-3] 이번에 넣은 것 (TODO 50·51·54·55)");

  await check("주간 보고 요일을 바꾸면 보고 예정일이 따라온다", async () => {
    await go("#/settings?tab=report");
    const card = page.locator(".card").filter({ hasText: "주간 보고 요일" });
    expect(await card.count() > 0, "요일 설정 칸이 없습니다");
    await card.locator("select").selectOption("4"); // 금요일
    await card.getByRole("button", { name: /저장/ }).click();
    await page.waitForTimeout(800);

    const meta = await api.get("/api/meta");
    equal(meta.report_weekday, 4, "설정에 저장된 요일");
    // 보고 대상 화면의 기본 보고 예정일이 금요일이어야 한다.
    const candidates = await api.get("/api/report-candidates");
    const day = new Date(candidates.default_report_date + "T00:00:00").getDay();
    equal(day, 5, `보고 예정일의 요일 (${candidates.default_report_date})`);

    await go("#/settings?tab=report");
    await page.locator(".card").filter({ hasText: "주간 보고 요일" }).locator("select").selectOption("1");
    await page.locator(".card").filter({ hasText: "주간 보고 요일" }).getByRole("button", { name: /저장/ }).click();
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

  await check("보고 편집기에서 쓰던 피보고자를 눌러 넣는다", async () => {
    await go(`#/projects/${seeded.projectA}?report=${seeded.draft}`);
    const chip = page.locator(".audience-suggest .tag-pick").first();
    expect(await chip.count() > 0, "쓰던 피보고자 칩이 없습니다");
    const name = (await chip.innerText()).trim();
    await chip.click();
    await page.waitForTimeout(300);
    equal(await page.locator(".report-meta input[list]").inputValue(), name, "눌러서 들어간 피보고자");
  });

  await check("보고 초안을 만든 자리에서 바로 지운다", async () => {
    const draft = await api.post(`/api/projects/${seeded.projectB}/reports/draft`, {
      report_date: "2026-10-06", audience: "지울 것",
    });
    await go(`#/projects/${seeded.projectB}?report=${draft.id}`);
    await page.locator(".report-editor").getByRole("button", { name: "삭제" }).click();
    await page.waitForTimeout(1200);

    const left = await api.get("/api/reports");
    expect(!left.some((row) => row.id === draft.id), "보고가 지워지지 않았습니다");
  });

  await check("확정된 보고에는 삭제가 없다", async () => {
    const rows = await api.get("/api/reports?state=frozen");
    expect(rows.length > 0, "확정된 보고가 없습니다 (시험 자료 문제)");
    await go(`#/projects/${rows[0].project_id}?report=${rows[0].id}`);
    equal(
      await page.locator(".report-editor").getByRole("button", { name: "삭제" }).count(),
      0,
      "확정된 보고 편집기의 삭제 단추 수",
    );
  });

  await check("화면을 옮기면 맨 위에서 시작한다", async () => {
    // 해시 이동은 같은 문서 안에서 일어나 스크롤이 그대로 남는다.
    // 목록을 한참 내려보다 과제를 열면 상세가 중간부터 보이던 문제.
    await go("#/projects");
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.waitForTimeout(300);
    await page.locator(".grid tbody tr").first().click();
    await page.waitForTimeout(800);
    equal(await page.evaluate(() => Math.round(window.scrollY)), 0, "과제를 연 뒤 스크롤 위치");
  });

  await check("보고를 지정해 열면 그 자리로 데려간다 (맨 위로 덮어쓰지 않는다)", async () => {
    await go("#/history");
    await page.locator(".history-list a").first().click();
    await page.waitForTimeout(1200);
    expect(await page.locator(".report-editor").count() > 0, "보고가 열리지 않았습니다");
    // 문서 자리로 데려가는 동작이 살아 있어야 한다 — 맨 위로 올려 버리면 안 된다.
    const box = await page.locator(".report-editor").boundingBox();
    expect(box.y < 400, `보고가 화면 안에 들어오지 않았습니다 (y=${Math.round(box.y)})`);
  });

  await check("맨 위로 단추가 내렸을 때만 나타난다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    // 앞선 시험이 보고를 열어 놓았을 수 있다. 맨 위에서 시작하는지부터 맞춰 둔다.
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

  await check("맨 위로 단추가 모든 화면에서 같은 자리에 있다", async () => {
    // 요청의 핵심이 "동일한 위치"다. 스크롤이 실제로 생기는 긴 화면들로 견준다.
    const spots = [];
    for (const hash of [`#/projects/${seeded.projectA}`, "#/settings", "#/", "#/projects", "#/reports", "#/history", "#/skills"]) {
      await go(hash);
      await page.evaluate(() => window.scrollTo(0, 4000));
      await page.waitForTimeout(400);
      const button = page.locator(".scroll-top");
      if ((await button.count()) === 0) continue; // 내용이 짧아 스크롤이 안 생기는 화면
      const box = await button.boundingBox();
      spots.push({ hash, x: Math.round(box.x), y: Math.round(box.y) });
    }
    expect(spots.length >= 2, `단추가 뜬 화면이 너무 적습니다: ${JSON.stringify(spots)}`);
    const first = spots[0];
    for (const spot of spots) {
      expect(spot.x === first.x && spot.y === first.y,
        `자리가 다릅니다: ${JSON.stringify(spots)}`);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  });

  console.log("\n[2-4] 거르기·정렬·검색 (TODO 49·52·53·57)");

  await check("보고 대상이 기본 순서로 선다 (보고 이력 없음 먼저)", async () => {
    await go("#/reports");
    const first = await page.locator(".grid tbody tr").first().innerText();
    expect(first.includes("보고 이력 없음"), `맨 위가 보고 이력 없음이 아닙니다: ${first}`);
    expect(await page.locator(".sort-note").count() > 0, "기본 순서 표시가 없습니다");
    // 점수 열은 없앴다 — 기본 순서가 더는 점수순이 아니라 쓰이지 않는 숫자가 된다.
    expect(!(await page.locator(".grid thead").innerText()).includes("점수"), "점수 열이 남아 있습니다");
  });

  await check("보고 대상을 담당자로 거른다", async () => {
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

    await page.locator(".grid thead th.sortable button", { hasText: "과제" }).click();
    await page.waitForTimeout(700);
    const up = await title();
    expect(page.url().includes("sort=title"), `정렬이 주소에 없습니다: ${page.url()}`);

    await page.locator(".grid thead th.sortable button", { hasText: "과제" }).click();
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

    await page.locator(".grid thead th.sortable button", { hasText: "과제" }).click();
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

  await check("과제 목록도 열 이름으로 정렬된다", async () => {
    await go("#/projects");
    await page.locator(".grid thead th.sortable button", { hasText: "과제" }).click();
    await page.waitForTimeout(700);
    const up = await page.locator(".grid tbody tr .project-title").allInnerTexts();
    expect(page.url().includes("sort=title"), `정렬이 주소에 없습니다: ${page.url()}`);

    await page.locator(".grid thead th.sortable button", { hasText: "과제" }).click();
    await page.waitForTimeout(700);
    const down = await page.locator(".grid tbody tr .project-title").allInnerTexts();
    equal(down.join("|"), [...up].reverse().join("|"), "다시 눌렀을 때의 순서");
  });

  await check("정렬 선택 상자와 열 머리글이 같은 값을 본다", async () => {
    await go("#/projects");
    await page.locator(".grid thead th.sortable button", { hasText: "마감" }).click();
    await page.waitForTimeout(700);
    // 상자가 머리글을 따라와야 한다 — 둘이 따로 놀면 무엇이 이기는지 알 수 없다.
    equal(await page.locator(".filters select").last().inputValue(), "due", "정렬 상자의 값");
  });

  await check("상단 검색으로 보고를 찾는다 (피보고자)", async () => {
    await go("#/search?q=" + encodeURIComponent("주요업무"));
    const cards = await page.locator(".search-results .card h2").allInnerTexts();
    expect(cards.some((text) => text.startsWith("보고")), `보고 갈래가 없습니다: ${cards}`);
    // 눌러서 그 보고 문서로 바로 갈 수 있어야 한다.
    const link = page.locator(".search-results .card", { hasText: "보고 " }).locator("a").first();
    await link.click();
    await page.waitForTimeout(1200);
    expect(await page.locator(".report-editor").count() > 0, "보고 문서가 열리지 않았습니다");
  });

  await check("상단 검색으로 담당자와 태그도 찾는다", async () => {
    await go("#/search?q=" + encodeURIComponent("김현우"));
    expect(await page.locator(".search-results .card").count() > 0, "담당자로 찾지 못했습니다");
    const text = await page.locator(".search-results").innerText();
    expect(text.includes("공정 자동화"), `담당 과제가 안 나옵니다: ${text.slice(0, 200)}`);
  });

  await check("대시보드는 보고 대상 목록 대신 길만 열어 둔다", async () => {
    await go("#/projects");
    equal(await page.locator(".dash-list").count(), 0, "대시보드에 남은 보고 대상 목록");
    const link = page.locator(".dash-mini.go");
    expect(await link.count() > 0, "보고 대상으로 가는 길이 없습니다");
    await link.click();
    await page.waitForTimeout(700);
    expect(page.url().includes("#/reports"), `보고 대상으로 가지 않았습니다: ${page.url()}`);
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
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(600);
    const box = page.locator(".card").filter({ hasText: "과제 개요" }).locator("textarea").first();
    await box.fill("## 배경\n\n한 번 고친 개요\n");
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: /^저장/ }).click();
    await page.waitForTimeout(1200);
    const once = (await api.get(`/api/versions?path=${encodeURIComponent(path)}`)).items.length;

    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(600);
    await page.locator(".card").filter({ hasText: "과제 개요" }).locator("textarea").first()
      .fill("## 배경\n\n한 번 고친 개요\n");
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: /^저장/ }).click();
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

  await check("없는 과제를 열면 번호가 바뀌었을 수 있다고 알려 준다", async () => {
    // 이 시험은 일부러 없는 과제를 연다 — 404 는 예상한 실패다.
    await expectingFailures(["2099"], async () => {
      await go("#/projects/2099-없는-999");
    });
    const text = await page.locator("main").innerText();
    expect(text.includes("찾을 수 없습니다"), `안내가 없습니다: ${text.slice(0, 150)}`);
    expect(text.includes("번호가 바뀌었거나"), "번호 변경 안내가 없습니다");
    await page.getByRole("link", { name: "과제목록으로" }).click();
    await page.waitForTimeout(700);
    expect(await page.locator(".grid").count() > 0, "과제 목록으로 가지 않았습니다");
  });

  console.log("\n[2-6] 보고 마커 (TODO 35)");

  await check("보고 뒤에 지난 날짜로 쓴 기록도 미보고로 보인다", async () => {
    // 선만으로는 표현할 수 없던 경우다 — 날짜순으로는 선 아래에 놓이는데 실제로는 미보고다.
    const project = seeded.projectA;
    await api.post(`/api/projects/${project}/entries`, {
      date: "2026-08-21", title: "뒤늦게 쓴 시험", body: "## 내용\n\n깜빡했던 기록\n",
    });
    await go(`#/projects/${project}`);

    const row = page.locator(".timeline .entry").filter({ hasText: "뒤늦게 쓴 시험" });
    expect(await row.count() > 0, "뒤늦게 쓴 기록이 안 보입니다");
    expect((await row.innerText()).includes("미보고"), "미보고 딱지가 없습니다");
  });

  await check("이미 보고한 기록에는 미보고 딱지가 없다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const reported = page.locator(".timeline .entry").filter({ hasText: "1차 시제품" });
    if (await reported.count() > 0) {
      expect(!(await reported.innerText()).includes("미보고"), "보고한 기록에 딱지가 붙었습니다");
    }
  });

  await check("보고가 여러 건이어도 선은 하나만 긋는다", async () => {
    // 보고마다 그으면 이력이 쌓일수록 선이 늘어 정작 경계가 안 보인다.
    await go(`#/projects/${seeded.projectA}`);
    const markers = await page.locator(".timeline .report-marker").count();
    expect(markers <= 1, `선이 ${markers}개 그어졌습니다`);
  });

  console.log("\n[2-7] 연도·검색 상한·과제 안 찾기 (TODO 66·67·68)");

  await check("첫 화면은 올해 과제만 보여 준다", async () => {
    await go("#/projects");
    const year = String(new Date().getFullYear());
    equal(await page.locator('.filters select[aria-label="연도"]').inputValue(), year, "연도 칸의 기본값");
    // 기본값은 주소에 적지 않는다 — 주소가 짧게 유지되고, 해가 바뀌면 저절로 따라간다.
    expect(!page.url().includes("year="), `기본값이 주소에 적혔습니다: ${page.url()}`);
  });

  await check("연도를 [전체]로 바꾸면 지난해 과제도 나온다", async () => {
    // 지난해 번호를 가진 과제를 만들어 둔다.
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

  await check("과제 안에서 찾으면 걸린 기록만 펼쳐 보인다", async () => {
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

  await check("과제 안에서 못 찾으면 그렇다고 말한다", async () => {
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

  await check("보고 리마인더 배너의 글자가 읽힌다", async () => {
    await go("#/projects");
    // 배너는 월·화에만 뜬다. 요일에 따라 시험이 되었다 말았다 하면 안 되므로
    // 같은 클래스로 만든 요소를 넣어 색만 잰다.
    await page.evaluate(() => {
      for (const phase of ["select", "report"]) {
        const box = document.createElement("div");
        box.className = `report-reminder ${phase} probe-${phase}`;
        box.innerHTML =
          '<span class="reminder-mark">오늘 보고</span>' +
          '<span class="reminder-text">보고할 진행이 쌓인 과제 3건</span>' +
          '<a class="reminder-go" href="#/reports">보고 대상 보기</a>';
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
    await page.getByRole("button", { name: "지난 보고 대비" }).click();
    await page.waitForTimeout(600);
    for (const [label, selector] of [["추가", ".diff-add"], ["삭제", ".diff-del"], ["같음", ".diff-same"]]) {
      const value = await contrastOf(`${selector} .diff-text`);
      expect(value >= AA, `변경분 ${label} 줄 ${value} < ${AA}`);
    }
  });

  await check("보고 이력·오류 기록의 글자가 읽힌다", async () => {
    await go("#/history");
    for (const [label, selector] of [
      ["날짜", ".history-date"],
      ["과제", ".history-project"],
      ["발췌", ".history-excerpt"],
      ["보고처", ".history-audience"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA, `보고 이력 ${label} ${value} < ${AA}`);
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
    // 대시보드에서 보고 대상으로 가는 길 — 연한 파랑 위의 파란 글씨라 위험한 조합이다.
    if (await page.locator(".dash-mini.go").count()) {
      const value = await contrastOf(".dash-mini.go");
      expect(value >= AA, `[보고 대상 보기] ${value} < ${AA}`);
    }
    // 연도로 걸러 숨은 과제 안내 — 화면에 없을 수 있으므로 같은 모양을 만들어 잰다.
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.className = "dash-row hidden-note probe-hidden";
      box.innerHTML =
        '<span class="dash-note">2026년 밖에 있지만 <b>아직 진행 중인 과제 1건</b>이 빠져 있습니다.</span>' +
        '<button class="dash-mini go">연도 전체로 보기 →</button>';
      (document.querySelector(".dashboard") || document.querySelector("main")).prepend(box);
    });
    for (const [label, selector] of [
      ["안내 문구", ".probe-hidden .dash-note"],
      ["전체로 보기", ".probe-hidden .dash-mini.go"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA, `숨은 과제 ${label} ${value} < ${AA}`);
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
    equal(look.body, "rgb(246, 246, 246)", "바탕은 연회색 (251 — 예시 영상)");
    equal(look.card, "rgb(255, 255, 255)", "카드는 흰색 + 테두리");
  });

  await check("팀원 역량 화면의 글자가 읽힌다", async () => {
    for (const [label, selector, floor, hash] of [
      ["면담 대상 칩", ".skills-quiet-chip", AA, "#/skills?tab=people"],
      ["사람 이름", ".skills-table .linkish", AA, "#/skills?tab=people"],
      ["0 인 칸", ".skills-table td.zero", AA_LARGE, "#/skills?tab=people"],
      ["얻은 것", ".activity-takeaway", AA, "#/skills?tab=records"],
      ["탭", ".view-tab", AA, "#/skills?tab=people"],
      ["설명 펼치기", ".explain-toggle", AA, "#/skills?tab=people"],
      ["한 줄 기록의 주관", ".activity-meta-inline", AA, "#/skills?tab=records"],
      // 사람 줄 (TODO 248) — 보통 · 고른 알약
      ["사람 줄", ".people-pill:not(.on)", AA, "#/skills?tab=people"],
      ["고른 사람", ".people-pill.on", AA, `#/skills?tab=records&person=${encodeURIComponent("권경락")}`],
    ]) {
      await go(hash);
      if (!(await page.locator(selector).count())) continue;
      const value = await contrastOf(selector);
      expect(value >= floor, `역량 ${label} ${value} < ${floor}`);
    }
  });

  await check("표의 흐린 글자도 최소 기준은 넘는다", async () => {
    await go("#/reports");
    for (const [label, selector] of [
      ["보고처 링크", ".audience-link"],
      ["보고 경과", ".due"],
      ["과제 번호", ".project-id"],
    ]) {
      const value = await contrastOf(selector);
      expect(value >= AA_LARGE, `${label} ${value} < ${AA_LARGE}`);
    }
  });

  console.log("\n[5] 사용자 관점 점검에서 고친 것 (TODO 81~90)");

  await check("대시보드가 적은 보고 대상 수와 누른 뒤 나오는 수가 같다", async () => {
    // 화면에 세우는 줄은 상위 몇 건으로 잘리지만, 글자로 적는 수는 전체여야 한다 (TODO 82).
    await go("#/projects");
    const label = await page.locator(".dash-candidates .dash-mini").first().innerText();
    const said = Number(label.match(/(\d+)건/)[1]);
    await go("#/reports");
    const listed = await page.locator(".grid tbody tr").count();
    equal(said, listed, "대시보드가 적은 수와 보고 대상 목록의 줄 수");
  });

  await check("좁은 화면에서도 목록이 옆으로 밀리지 않는다", async () => {
    // 1366×768 에 윈도우 125% 배율이면 뷰포트가 1093px 다 — 사내 노트북의 표준 (TODO 83).
    await page.setViewportSize({ width: 1093, height: 900 });
    for (const hash of ["#/", "#/projects", "#/reports", "#/history", "#/skills", "#/settings"]) {
      await go(hash);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      equal(over, 0, `${hash} 에서 가로로 ${over}px 넘침`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("긴 vault 경로가 머리글을 무너뜨리지 않는다", async () => {
    await go("#/");
    const before = await page.evaluate(() => document.querySelector(".app-header").offsetHeight);
    await page.evaluate(() => {
      document.querySelector(".vault-path").textContent =
        "\\\\사내서버\\연구소\\소재개발팀\\권경락\\문서\\느린나이테\\vault\\2026";
    });
    const after = await page.evaluate(() => document.querySelector(".app-header").offsetHeight);
    equal(after, before, "경로가 길어지자 머리글이 줄바꿈됐다");
  });

  await check("홈이 효과 금액의 분모를 함께 적는다", async () => {
    // 화살표만 있으면 "기대 대비 달성률" 로 읽힌다 (TODO 86).
    await go("#/?tab=status");
    // 완료했는데 실증효과가 없는 과제로 가는 링크도 같은 자리에 선다 (TODO 106-F) — 문구 줄만 본다.
    const note = await page.locator(".home-stat.effect span.home-stat-note").innerText();
    expect(/기대 \d+건 · 실증 \d+건/.test(note), `분모가 안 보인다: ${note}`);
  });

  await check("팀원별 표에 역량 이력 열이 있다", async () => {
    await go("#/?tab=status");
    const heads = await page.locator(".home-members thead th").allInnerTexts().then((all) => all.map((h) => h.replace(/[⇅▲▼]/g, "").trim()));
    expect(heads.includes("역량 강화 활동"), `열이 없다: ${heads.join("|")}`);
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

  await check("한 행사에 여러 명이 가도 목록에서는 한 줄이다", async () => {
    // 집계를 위해 기록은 사람 수만큼 만들되, 눈으로 세는 자리에서는 한 행사다 (TODO 85).
    await api.post("/api/activities", {
      date: "2026-05-21", end_date: "2026-05-23", kind: "expo",
      person: "권경락, 김현우, 박서연", title: "InterBattery 2026",
    });
    await go("#/skills?tab=records");
    // 앞선 시험들이 남긴 행사도 함께 서 있으므로, **이 행사 하나**만 골라서 본다.
    const row = page.locator(".activity-list > li").filter({ hasText: "InterBattery 2026" });
    equal(await row.count(), 1, "화면에 선 행사 줄 수");
    equal(await row.locator(".activity-person").count(), 3, "그 줄에 붙은 사람 수");
    equal(await row.locator(".activity-person-row").count(), 3, "사람마다 붙는 수정·삭제");
    // 제목은 행사 수와 참여 기록 수를 **따로** 적는다. 둘이 같으면 잘못 센 것이다.
    const heading = await page.locator(".card-head h2").last().innerText();
    const events = Number(heading.match(/활동 (\d+)건/)[1]);
    const records = Number(heading.match(/참여 기록 (\d+)건/)[1]);
    expect(records > events, `참여 기록이 행사보다 많아야 한다: ${heading}`);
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
      // [과제 만들기] 를 누르면 바로 입력 칸이 열려야 한다 — 메뉴를 뒤지게 하지 않는다.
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

  // 오늘을 보고일로 만들어 배너를 띄운다. (JS 는 일=0, 파이썬은 월=0)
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
      expect((await link.innerText()).includes("공정 자동화"), "어느 과제인지 이름이 없다");
      await link.click();
      await page.waitForTimeout(900);
      // 보고 편집기가 열려 있어야 한다 — 후보 목록이 아니다.
      equal(await page.locator(".report-editor").count(), 1, "열린 보고 편집기");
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

  await check("초안이 없으면 보고 대상으로 보내고 무엇을 할지 알려 준다", async () => {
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

  await check("확정을 기다리는 초안이 보고 대상 화면 맨 위에 선다", async () => {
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

  console.log("\n[7] 유관부서 (TODO 92)");

  await check("화면에서 부서를 여럿 넣고, 팀·사람으로 찾는다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "과제 정보 수정" }).click();
    await page.waitForSelector(".partner-field");

    // 두 팀을 넣는다 — 한 팀에는 담당자 둘, 다른 팀은 담당자 미정.
    for (const [team, people] of [["설비기술팀", "김철수, 박민수"], ["구매팀", ""]]) {
      await page.getByRole("button", { name: "+ 부서 추가" }).click();
      const rows = page.locator(".partner-rows li");
      const last = rows.nth((await rows.count()) - 1);
      await last.locator("input").first().fill(team);
      if (people) await last.locator("input").nth(1).fill(people);
    }
    await page.locator("form").getByRole("button", { name: /저장|수정/ }).first().click();
    await page.waitForTimeout(1400);

    // 저장은 (팀, 사람) 쌍으로 나뉘어야 한다 — 한 덩이로 굳으면 안 된다 (TODO 74).
    const saved = await api.get(`/api/projects/${seeded.projectA}`);
    const 설비 = saved.partners.find((row) => row.team === "설비기술팀");
    equal(설비.people.join(","), "김철수,박민수", "나뉜 담당자");
    equal(saved.partners.find((row) => row.team === "구매팀").people.length, 0, "담당자 미정 팀");

    // 상세 화면에 팀과 사람이 보인다.
    await go(`#/projects/${seeded.projectA}`);
    const line = await page.locator(".partner-line").innerText();
    for (const word of ["설비기술팀", "김철수", "박민수", "구매팀"]) {
      expect(line.includes(word), `유관부서 줄에 "${word}" 가 없다: ${line}`);
    }

    // 팀 이름을 누르면 그 팀과 일하는 과제만 남는다 (세는 수 = 거르는 수).
    await page.locator(".partner-line a", { hasText: "설비기술팀" }).first().click();
    await page.waitForTimeout(900);
    expect(page.url().includes("partner="), `조건이 주소에 없다: ${page.url()}`);
    equal(await page.locator(".grid tbody tr").count(), 1, "설비기술팀으로 거른 과제 수");

    // 사람 이름으로도 걸린다.
    await go("#/projects?partner=" + encodeURIComponent("박민수"));
    equal(await page.locator(".grid tbody tr").count(), 1, "박민수로 거른 과제 수");
  });

  await check("유관부서·담당자로 통합 검색이 된다", async () => {
    for (const query of ["설비기술팀", "박민수"]) {
      await go("#/search?q=" + encodeURIComponent(query));
      const text = await page.locator(".search-results, main").first().innerText();
      expect(text.includes("고강도 소재 개발"), `"${query}" 로 과제를 찾지 못했다`);
    }
  });

  await check("유관부서 거르기 상자가 목록에 선다", async () => {
    await go("#/projects");
    const select = page.locator(".filters select").filter({ hasText: "유관부서 전체" });
    equal(await select.count(), 1, "유관부서 선택 상자");
    // 부서와 담당자를 나눠 담는다 — 어느 쪽을 기억하든 고를 수 있게.
    const groups = await select.locator("optgroup").allTextContents();
    equal(groups.length, 2, "부서·담당자 두 묶음");
  });

  console.log("\n[8] 기간에 든 보고를 표에서 알아본다 (TODO 93)");

  /** 그 날짜에 **확정된** 보고를 하나 만든다 — 과제별 보고 표는 확정된 것만 센다. */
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

  await check("기간에 든 보고만 다른 색으로 선다", async () => {
    await go("#/history?from=2026-06-19&to=2026-06-19");
    await openGrid();
    const marked = page.locator(".month-grid .month-hit.marked");
    equal(await marked.count(), 1, "표시된 칸 수");
    expect((await marked.innerText()).includes("06-19"), "표시된 것이 그날의 보고가 아니다");
    // 표를 펼치기 전에도 몇 건이 걸렸는지 알 수 있어야 한다.
    equal((await page.locator(".month-marked-count").innerText()).trim(),
      "기간에 든 보고 1건", "머리글 옆 건수");
    // 나머지는 그대로 파랗다 — 다 붉으면 표시가 아니다.
    expect(await page.locator(".month-grid .month-hit:not(.marked)").count() > 0,
      "견줄 파란 칸이 없습니다 (시험 자료 문제)");
  });

  await check("한 달에 세 번 넘게 보고해도 칸에 모두 선다 — +N 으로 접지 않는다 (326)", async () => {
    await go("#/history?from=2026-06-19&to=2026-06-19");
    await openGrid();
    const cell = page.locator(".month-grid td.month-cell.marked").first();
    equal(await cell.locator(".month-hit").count(), 3, "칸에 세운 수(모두)");
    equal(await cell.locator(".month-more").count(), 0, "+N 없음");
    const dates = await cell.locator(".month-date").allInnerTexts();
    equal(JSON.stringify(dates.map((d) => d.replace("●", "").trim())), JSON.stringify([...dates.map((d) => d.replace("●", "").trim())].sort()), "날짜 순");
    expect(dates.some((d) => d.includes("06-19")), "찾는 건도 칸 안에(붉게)");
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

  await check("오늘 보고한 건도 같은 길로 찾아진다", async () => {
    // 배너의 [오늘 보고한 N건 보기] 는 결국 from=to=오늘인 기간 조건이다 (TODO 93).
    const date = await clearDrafts();
    // projectB 는 앞 시험에서 [별도 보고 불필요] 가 되어 이 표에서 빠진다.
    await frozenReport(seeded.projectA, date);
    await go("#/projects");
    const link = page.locator(".report-reminder .reminder-go");
    const href = await link.getAttribute("href");
    expect(href.includes(`from=${date}`) && href.includes(`to=${date}`),
      `오늘로 거르지 않는다: ${href}`);
    await link.click();
    await page.waitForTimeout(900);
    await openGrid();
    expect(await page.locator(".month-hit.marked").count() >= 1, "오늘 보고한 건이 표시되지 않았습니다");
  });

  await check("가로로 밀어도 과제명 열은 왼쪽에 남는다", async () => {
    // 열두 달이 좁은 화면에 다 안 들어간다. 밀었을 때 어느 과제 줄인지 안 보이면 표를 못 읽는다.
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
    expect(Math.abs(moved.gap) < 4, `과제명 열이 같이 밀려 나갔습니다 (${moved.gap}px)`);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await check("표시한 칸이 화면 밖이면 가로로 밀어 준다", async () => {
    // 12월 것을 붉게 칠해 놓아도 그 열이 오른쪽 밖이면 여전히 찾아야 한다.
    // 확정은 보고일이 1주 넘게 남으면 안 된다 (TODO 214 D5) — 가장 가까운 **지난** 12월 8일을 쓴다(오늘에서 1년 안)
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

  await check("메뉴 이름은 붙여 쓴다", async () => {
    // 한 줄에 여섯 칸이라, 이름 안에 띄어쓰기가 있으면 좁은 화면에서 그 자리에서 줄이 꺾인다.
    await go("#/");
    const names = await page.locator(".nav a").allInnerTexts();
    equal(names.map((name) => name.trim()).join("|"),
      "홈|과제접수|과제목록|로드맵|보고대상|보고이력|팀원역량|설정|도움말", "메뉴 이름");
  });

  console.log("\n[10] 과제 번호의 연도는 착수년도 (TODO 95)");

  /** 과제 만들기 폼을 열고 과제명·시작일을 채운다. */
  async function fillNew(title, startDate) {
    await go("#/projects?new=1");
    await page.waitForSelector("form .next-id-hint");
    await page.getByLabel("과제명").fill(title);
    if (startDate) await page.getByLabel("시작일").fill(startDate);
    // 미리보기는 서버에 물어 오므로 잠깐 기다린다.
    await page.waitForTimeout(600);
  }

  await check("저장하기 전에 붙을 번호를 보여 준다", async () => {
    await fillNew("2025년에 한 과제", "2025-04-01");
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
    await fillNew("지난해에 수행한 과제", "2025-01-01");
    const preview = (await page.locator("form .next-id").innerText()).trim();
    // 이름을 정확히 짚는다 — 폼 안에는 [+ 부서 추가] 도 있어서 느슨하게 고르면 그쪽이 걸린다.
    await page.locator("form").getByRole("button", { name: "만들기", exact: true }).click();
    await page.waitForTimeout(1400);
    // 만든 과제가 그 번호로 열려야 한다.
    const made = (await api.get("/api/projects")).find((row) => row.title === "지난해에 수행한 과제");
    expect(made !== undefined, "만든 과제를 찾지 못했습니다");
    equal(made.id, preview, "미리보기와 실제로 붙은 번호");
    expect(made.id.startsWith("2025-"), `지난해 번호가 아니다: ${made.id}`);
    // 연도를 가르는 기준은 번호 앞 네 자리다 — 2025 목록에 선다.
    const listed = await api.get("/api/projects?year=2025");
    expect(listed.some((row) => row.id === made.id), "2025년 목록에 없습니다");
  });

  await check("시작일을 고쳐도 번호는 저절로 움직이지 않고, 어긋난 것을 알려 준다", async () => {
    const late = await api.post("/api/projects", { title: "뒤늦게 등록한 지난해 과제" });
    const thisYear = String(new Date().getFullYear());
    expect(late.id.startsWith(`${thisYear}-`), `올해 번호가 아니다: ${late.id}`);

    await api.patch(`/api/projects/${late.id}`, { start_date: "2025-02-02" });
    await go(`#/projects/${late.id}`);
    // 번호는 그대로다 — 이미 보고 자리에서 불린 이름을 소리 없이 바꾸지 않는다.
    equal((await api.get(`/api/projects/${late.id}`)).id, late.id, "고친 뒤의 번호");

    const note = page.locator(".year-fix");
    equal(await note.count(), 1, "어긋났다는 안내");
    const text = await note.innerText();
    expect(text.includes("2025"), `안내에 옮겨 갈 해가 없다: ${text}`);
  });

  await check("누르면 그 번호로 옮겨 가고 진행일지도 따라온다", async () => {
    const late = await api.post("/api/projects", { title: "옮길 지난해 과제" });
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

  /** 과제 목록의 거르기 상자 하나를 골라, 그 안의 선택지 글자를 모두 읽는다. */
  async function optionsOf(label) {
    const select = page.locator(".filters select").filter({ hasText: label });
    expect(await select.count() === 1, `"${label}" 상자를 찾지 못했습니다`);
    return (await select.first().locator("option").allInnerTexts()).map((text) => text.trim());
  }

  await check("연도 상자에 과제가 없는 해는 서지 않는다", async () => {
    await go("#/projects");
    const listed = await optionsOf("연도 전체");
    const real = new Set((await api.get("/api/projects")).map((row) => row.id.slice(0, 4)));
    const thisYear = String(new Date().getFullYear());
    for (const text of listed) {
      if (text === "연도 전체") continue;
      const year = text.replace("년", "");
      // 올해는 과제가 없어도 남는다 — 기본값이고, "올해만 보기" 는 뜻이 통해야 한다.
      expect(real.has(year) || year === thisYear, `과제가 없는 ${year}년이 서 있습니다`);
    }
    // 자료에 있는 해는 빠짐없이 서야 한다.
    for (const year of real) {
      expect(listed.includes(`${year}년`), `${year}년이 빠졌습니다: ${listed.join(", ")}`);
    }
  });

  await check("주소가 가리키는 해는 과제가 없어도 남는다", async () => {
    // 즐겨찾기해 둔 ?year=2019 가 빈칸으로 보이면 지금 무엇으로 걸렀는지 알 수 없다.
    await go("#/projects?year=2019");
    const listed = await optionsOf("연도 전체");
    expect(listed.includes("2019년"), `주소의 해가 빠졌습니다: ${listed.join(", ")}`);
    const select = page.locator(".filters select").filter({ hasText: "연도 전체" }).first();
    equal(await select.inputValue(), "2019", "고른 값");
  });

  await check("태그 상자에는 과제에 붙은 태그만 선다", async () => {
    // 진행일지에만 붙인 태그로 과제를 거르면 늘 0건이다.
    const project = await api.post("/api/projects", { title: "태그 시험 과제", tags: ["과제태그"] });
    await api.post(`/api/projects/${project.id}/entries`, {
      date: "2026-04-01", title: "기록", body: "## 내용\n\n적었다\n", tags: ["일지태그"],
    });
    await go("#/projects");
    const listed = await optionsOf("태그 전체");
    expect(listed.includes("과제태그"), `과제 태그가 빠졌습니다: ${listed.join(", ")}`);
    expect(!listed.includes("일지태그"), `진행일지 태그가 서 있습니다: ${listed.join(", ")}`);

    // 떼어 낸 태그도 사라져야 한다 — `tag` 표에는 남아 있다.
    await api.patch(`/api/projects/${project.id}`, { tags: [] });
    await go("#/projects");
    expect(!(await optionsOf("태그 전체")).includes("과제태그"), "떼어 낸 태그가 남아 있습니다");
  });

  await check("그룹을 안 적은 과제가 있으면 [미지정]으로 고를 수 있다", async () => {
    await go("#/projects?year=all");
    const listed = await optionsOf("그룹 전체");
    expect(listed.includes("미지정"), `[미지정] 이 없습니다: ${listed.join(", ")}`);
    // 상자에만 있고 걸리지 않으면 더 나쁘다 — 홈의 그룹별 표가 이리로 이어 준다.
    const select = page.locator(".filters select").filter({ hasText: "그룹 전체" }).first();
    await select.selectOption("none");
    await page.waitForTimeout(800);
    const rows = await page.locator(".grid tbody tr").count();
    const api_rows = (await api.get("/api/projects?group=none")).length;
    equal(rows, api_rows, "미지정으로 거른 과제 수");
  });

  await check("상태·속성처럼 고르는 말은 좁히지 않는다", async () => {
    await go("#/projects");
    // "보류인 게 있나?" 에 없다고 답하는 것도 거르기의 쓸모다.
    const listed = await optionsOf("상태 전체");
    const known = await api.get("/api/meta");
    equal(listed.length, known.statuses.length + 1, "상태 선택지 수");
  });

  console.log("\n[12] 설정 화면 — 묶음과 폴더 고르기 (TODO 97 · 98)");

  await check("설정이 기능별로 묶여 있다 — 묶음 탭, 한 번에 한 묶음 (97 → 249 ⑤)", async () => {
    await go("#/settings");
    const names = (await page.locator(".settings-tabs .view-tab").allInnerTexts()).map((text) => text.trim());
    // 375 — 서버 PC(관리자)에는 [접속 현황] 이 하나 더(카드가 아니라 현황판)
    equal(names.join("|"), "기본|분류 · 접수|보고|서식|보관과 백업|점검|접속 현황", "묶음 탭 이름");
    // 묶음마다 카드가 하나 이상 — 빈 묶음은 어수선함만 늘린다
    for (const name of names.filter((n) => n !== "접속 현황")) {
      await page.locator(".settings-tabs .view-tab", { hasText: name }).click();
      await page.waitForTimeout(300);
      expect(await page.locator(".settings-grid > .card").count() > 0, `카드가 없는 묶음: ${name}`);
    }
    // 백업 관련은 한 묶음에 모여 있다
    await go("#/settings?tab=backup");
    const cards = (await page.locator(".settings-grid > .card > h2").allInnerTexts()).map((t) => t.trim());
    for (const name of ["데이터 위치", "전체 백업", "자동 백업"]) {
      expect(cards.includes(name), `"${name}" 이 보관과 백업 묶음에 없습니다: ${cards.join(", ")}`);
    }
  });

  /**
   * 자동 백업 카드에서 폴더 고르기를 펼치고 **처음 자리(드라이브·내 폴더)** 까지 올라간다.
   * 앞선 시험이 백업 폴더를 정해 둔 채라 그 자리에서 열리는데, 그 안에 하위 폴더가
   * 없으면 세울 줄도 없다 — 어디서 열리든 같은 자리에서 시작하게 맞춘다.
   */
  async function openPicker() {
    const card = page.locator(".card").filter({ hasText: "자동 백업" }).first();
    await card.getByRole("button", { name: "폴더 고르기" }).click();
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
    equal((await card.locator(".input-with-button input").inputValue()).trim(), at, "칸에 들어간 값");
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
    await page.getByLabel("과제명").fill("설비 제어 SW 유지보수");
    await page.getByLabel("속성").selectOption({ label: "유지보수" });
    await page.locator("form").getByRole("button", { name: "만들기", exact: true }).click();
    await page.waitForTimeout(1400);

    const made = (await api.get("/api/projects")).find((row) => row.title === "설비 제어 SW 유지보수");
    expect(made !== undefined, "만든 과제를 찾지 못했습니다");
    equal(made.type, "maintenance", "저장된 속성");

    // 거르기 상자에도 서고, 골라서 걸러야 한다 — 목록에만 있고 안 걸리면 더 나쁘다.
    await go("#/projects");
    const select = page.locator(".filters select").filter({ hasText: "속성 전체" }).first();
    expect((await select.locator("option").allInnerTexts()).some((text) => text.trim() === "유지보수"),
      "속성 상자에 유지보수가 없습니다");
    await select.selectOption("maintenance");
    await page.waitForTimeout(800);
    equal(await page.locator(".grid tbody tr").count(),
      (await api.get("/api/projects?type=maintenance")).length, "유지보수로 거른 과제 수");
  });

  await check("유지보수 딱지의 글자가 읽힌다", async () => {
    await go("#/projects?type=maintenance");
    const value = await contrastOf(".type-maintenance");
    expect(value >= AA, `유지보수 딱지 ${value} < ${AA}`);
  });

  console.log("\n[14] 과제 속성을 설정에서 다룬다 (TODO 100)");

  /** 설정의 [과제 속성] 카드. */
  function typeCard() {
    return page.locator(".card").filter({ hasText: "과제 속성" }).first();
  }

  /** 줄 하나를 더하고 이름을 적는다. 저장은 하지 않는다. */
  async function addType(label) {
    const card = typeCard();
    await card.getByRole("button", { name: "+ 속성 추가" }).click();
    await card.locator(".type-rows li input").last().fill(label);
    return card;
  }

  await check("속성을 더하면 과제 만들기 화면에 곧바로 선다", async () => {
    await go("#/settings");
    const card = await addType("설비투자");
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);

    // 서버가 이름에서 열쇠를 지어 붙인다.
    const saved = (await api.get("/api/settings/project-types")).types;
    const made = saved.find((row) => row.label === "설비투자");
    expect(made !== undefined, `저장되지 않았습니다: ${saved.map((r) => r.label).join(", ")}`);
    expect(made.key.length > 0, "열쇠가 비어 있습니다");

    // 과제 만들기 화면의 속성 상자에 선다 — 같은 목록을 보기 때문이다.
    await go("#/projects?new=1");
    await page.waitForSelector("form .next-id-hint");
    const options = await page.getByLabel("속성").locator("option").allInnerTexts();
    expect(options.map((t) => t.trim()).includes("설비투자"), `상자에 없습니다: ${options.join(", ")}`);

    // 골라서 만들면 그 속성으로 저장되고 딱지가 선다.
    await page.getByLabel("과제명").fill("압연기 교체");
    await page.getByLabel("속성").selectOption({ label: "설비투자" });
    await page.locator("form").getByRole("button", { name: "만들기", exact: true }).click();
    await page.waitForTimeout(1400);
    const project = (await api.get("/api/projects")).find((row) => row.title === "압연기 교체");
    equal(project.type, made.key, "저장된 속성");
    await go(`#/projects/${project.id}`);
    equal((await page.locator(".type-badge").first().innerText()).trim(), "설비투자", "딱지 글자");
  });

  await check("이름을 고쳐도 그 속성을 쓰던 과제는 속성을 잃지 않는다", async () => {
    const before = (await api.get("/api/projects")).find((row) => row.title === "압연기 교체");
    await go("#/settings");
    const card = typeCard();
    const row = card.locator(".type-rows li").filter({ hasText: "설비투자" }).first();
    await row.locator("input").fill("설비 투자·개선");
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForTimeout(1200);

    const after = (await api.get("/api/projects")).find((row) => row.title === "압연기 교체");
    // 과제 파일에 남는 것은 이름이 아니라 열쇠다.
    equal(after.type, before.type, "이름을 고친 뒤의 속성");
    // 화면에 보이는 이름만 바뀐다.
    await go(`#/projects/${after.id}`);
    equal((await page.locator(".type-badge").first().innerText()).trim(), "설비 투자·개선", "딱지 글자");
  });

  await check("쓰고 있는 속성은 빼지 못하게 잠겨 있다", async () => {
    await go("#/settings");
    const used = typeCard().locator(".type-rows li").filter({ hasText: "설비 투자·개선" }).first();
    expect((await used.innerText()).includes("1건"), `쓰는 과제 수가 없습니다: ${await used.innerText()}`);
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

  console.log("\n[15] 쓰다 만 보고를 홈이 들고 있는다 (TODO 101)");

  /** 확정하지 않은 보고를 **전부** 치운다 — 앞 시험이 남긴 것이 섞이면 건수를 못 본다. */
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

  await check("확정 안 한 보고가 이번 주 할 일에 선다", async () => {
    await clearAllDrafts();
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(2), audience: "전사 주요업무 보고",
    });
    try {
      await go("#/");
      const card = page.locator(".home-week");
      const tile = card.locator(".home-stat").filter({ hasText: "작성 중인 보고" });
      equal(await tile.count(), 1, "작성 중인 보고 칸");
      expect((await tile.innerText()).includes("1건"), `건수가 다릅니다: ${await tile.innerText()}`);

      // 개수만 적어 놓으면 그 한 건을 다시 찾아야 한다 — 이름과 갈 곳을 함께 준다.
      const rows = card.locator(".home-drafts li");
      equal(await rows.count(), 1, "세운 줄 수");
      const href = await rows.first().locator("a").getAttribute("href");
      expect(href.includes(`report=${made.id}`), `그 초안으로 가지 않습니다: ${href}`);
      await rows.first().locator("a").click();
      await page.waitForTimeout(1000);
      equal(await page.locator(".report-editor").count(), 1, "열린 보고 편집기");
    } finally {
      await api.delete(`/api/reports/${made.id}`);
    }
  });

  await check("여러 건이면 여러 줄로 서고, 지난 보고일은 붉게 센다", async () => {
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
      expect((await card.locator(".home-stat").filter({ hasText: "작성 중인 보고" }).innerText())
        .includes("3건"), "건수가 3건이 아닙니다");
      equal(await card.locator(".home-drafts li").count(), 3, "세운 줄 수");

      // 보고일이 지난 것만 붉다 — 아직 안 온 것은 지금 하는 일이지 밀린 일이 아니다.
      equal(await card.locator(".home-drafts .due-danger").count(), 2, "붉게 선 줄 수");
      const text = await card.innerText();
      expect(text.includes("2건은 보고일이 이미 지났습니다"), `안내가 없습니다: ${text}`);

      // 오래된 것이 맨 앞이다.
      const first = await card.locator(".home-drafts li").first().innerText();
      expect(first.includes(dayFromToday(-9)), `오래된 것이 앞에 없습니다: ${first}`);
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

  await check("연도를 바꿔도 쓰다 만 보고는 그대로 보인다", async () => {
    // 연도는 과제를 가르는 조건이지, 지금 손에 쥔 일을 가리는 조건이 아니다.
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
  await check("메뉴 끝에 [도움말]이 있고 다섯 묶음이 선다 (TODO 111 · 136 · 304 검색 사용법)", async () => {
    await go("#/help");
    equal(await page.locator(".help .settings-group").count(), 5, "묶음 수");
    expect(await page.locator(".help-steps li").count() >= 4, "주간 흐름 단계");
    expect(await page.locator(".help-faq dt").count() >= 5, "자주 묻는 것");
    equal(await page.locator(".nav a.active").innerText(), "도움말", "활성 메뉴");
  });

  await check("확정된 보고에만 [보고 결과 · 지시사항] 칸이 있다 (TODO 107)", async () => {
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
    equal(await page.locator('[data-testid="report-feedback"]').count(), 1, "확정 보고에는 있다");
    await page.locator(".feedback-text").fill("원가 근거 자료를 다음 주까지 보완할 것");
    await page.getByRole("button", { name: "지시사항 저장" }).click();
    await page.waitForTimeout(600);
    const saved = await api.get(`/api/reports/${frozen.id}`);
    equal(saved.feedback, "원가 근거 자료를 다음 주까지 보완할 것", "저장된 지시");
    expect((await page.locator(".feedback-state.open").count()) === 1, "답하지 않음 표시");
  });

  await check("답하지 않은 지시가 과제 위쪽 띠와 보고이력 필터에 선다", async () => {
    await go(`#/projects/${seeded.projectA}`);
    equal(await page.locator('[data-testid="open-feedback"]').count(), 1, "과제 위쪽 띠");
    expect((await page.locator('[data-testid="open-feedback"]').innerText()).includes("1건"), "건수");
    await go("#/history?feedback=open");
    equal(await page.locator(".history-list li").count(), 1, "답하지 않은 지시만");
    equal(await page.locator(".feedback-tag").count(), 1, "지시 표");
    expect(await page.getByRole("checkbox", { name: "답하지 않은 지시만" }).isChecked(), "체크 상태가 주소를 따른다");
  });

  await check("새 초안이 지시를 맨 위에 물고 오고, [답변함]이면 띠가 사라진다", async () => {
    const made = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, {
      report_date: dayFromToday(1),
    });
    try {
      expect(made.body.startsWith("## 지난 보고 지시사항"), `초안 머리: ${made.body.slice(0, 40)}`);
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

  await check("[이 과제로 새 과제]는 미리 채운 칸만 열고, [만들기]를 눌러야 생긴다 (TODO 109 · 173)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const before = (await api.get("/api/projects")).length;
    await page.getByRole("button", { name: "이 과제로 새 과제" }).click();
    await page.waitForTimeout(700);
    const panel = page.locator(".clone-panel");
    equal(await panel.count(), 1, "새 과제 칸");
    equal(await panel.locator("input").first().inputValue(), "고강도 소재 개발", "과제명이 채워진다");
    equal(await panel.locator(".predecessor-chip").count(), 1, "선행 과제 칩");
    equal((await api.get("/api/projects")).length, before, "열기만 해서는 안 생긴다");
    // [취소] — 아무것도 남지 않는다 (v9 C-1)
    await panel.getByRole("button", { name: "취소" }).click();
    await page.waitForTimeout(400);
    equal(await page.locator(".clone-panel").count(), 0, "칸이 닫힌다");
    equal((await api.get("/api/projects")).length, before, "취소하면 과제 수 그대로");
    // 다시 열어 [만들기]
    await page.getByRole("button", { name: "이 과제로 새 과제" }).click();
    await page.waitForTimeout(700);
    await page.locator(".clone-panel").getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(1200);
    const hash = page.url().split("#")[1] ?? "";
    const newId = decodeURIComponent(hash.slice("/projects/".length).split("?")[0]);
    expect(hash.startsWith("/projects/") && newId !== seeded.projectA, `주소: ${hash}`);
    const created = await api.get(`/api/projects/${newId}`);
    equal(created.status, "planned", "상태는 예정");
    expect(created.owners.includes("권경락"), "담당자가 넘어온다");
    expect((created.predecessors ?? []).includes(seeded.projectA), "선행 과제로 이어짐");
    expect((created.body ?? "").length > 0, "개요가 넘어온다");
    equal(created.stage, 2, "2단계");
    // 보관은 204 라 본문이 없다.
    await fetch(`${BASE}/api/projects/${newId}/archive`, { method: "POST" });
  });

  await check("[표 복사]가 과제목록·보고대상·홈 표에 있다 (TODO 108)", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await go("#/projects");
    equal(await page.locator(".toolbar .copy-table").count(), 1, "과제목록");
    await page.locator(".toolbar .copy-table").click();
    await page.waitForTimeout(200);
    const text = await page.evaluate(() => navigator.clipboard.readText());
    const lines = text.trim().split("\n");
    expect(lines[0].startsWith("번호\t과제\t상태"), `머리글: ${lines[0]}`);
    equal(lines.length - 1, await page.locator("table.grid tbody tr").count(), "줄 수가 표와 같다");
    equal(await page.locator(".toolbar .copy-table").innerText(), "복사됨 ✓", "눌린 표시");
    await go("#/reports");
    equal(await page.locator(".toolbar .copy-table").count(), 1, "보고대상");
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
    await page.locator(".home-year select").first().selectOption("all");
    await page.waitForTimeout(700);
    equal(await page.locator(".home-period select").count(), 0, "연도 전체에서는 뜻이 없다");
  });

  await check("진행일지의 ## 계획이 과제 위쪽과 홈의 다음 할 일에 선다 (TODO 112)", async () => {
    const entry = await api.post(`/api/projects/${seeded.projectB}/entries`, {
      date: dayFromToday(0), title: "설비 점검",
      body: "## 내용\n\n점검 완료\n\n## 계획\n\n- 다음 주 2차 점검\n- 보고서 초안 작성\n",
    });
    try {
      await go(`#/projects/${seeded.projectB}`);
      equal(await page.locator('[data-testid="next-plan"]').count(), 1, "과제 위쪽 한 줄");
      expect((await page.locator('[data-testid="next-plan"]').innerText()).includes("다음 주 2차 점검"), "계획 본문");
      await go("#/");
      expect((await page.locator('[data-testid="home-plans"] li').count()) >= 1, "홈 목록");
      expect((await page.locator('[data-testid="home-plans"]').innerText()).includes("공정 자동화"), "과제 이름");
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
    expect(line.includes("저장소에서 바로 실행") || line.includes("지금 실행 중인 배포본"), `줄: ${line}`);
    const html = await (await fetch(`${BASE}/`)).headers.get("cache-control");
    expect(String(html).includes("no-cache"), `index.html 의 Cache-Control: ${html}`);
  });

  console.log("\n[18] 전배·퇴사한 담당자 (TODO 122)");
  await check("떠난 날을 적으면 홈이 대체 담당자를 찾으라고 알린다", async () => {
    const made = await api.post("/api/projects", {
      title: "담당자 공백 과제", status: "in_progress", owners: ["홍길동"],
    });
    const before = await api.get("/api/people");
    try {
      await api.put("/api/people", {
        people: [...before.people, { name: "홍길동", left_on: "2026-09-30", left_reason: "전배" }],
      });
      // 명부를 API 로 바꿨으므로 meta 를 다시 읽게 한다
      // (실제로는 설정 화면이 저장하면서 다시 읽는다).
      await page.reload({ waitUntil: "networkidle" });
      await go("#/");
      const band = page.locator('[data-testid="owner-gaps"]');
      equal(await band.count(), 1, "홈의 대체 담당자 줄");
      expect((await band.innerText()).includes("담당자 공백 과제"), "과제 이름");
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

  await check("명부에서 넘기면 끝난 과제는 그대로 두고 홈의 알림이 사라진다", async () => {
    const live = await api.post("/api/projects", {
      title: "넘길 과제", status: "in_progress", owners: ["홍길동"],
    });
    const done = await api.post("/api/projects", {
      title: "이미 끝난 과제", status: "done", owners: ["홍길동"],
    });
    const before = await api.get("/api/people");
    try {
      await api.put("/api/people", {
        people: [...before.people.filter((p) => p.name !== "김현우"), { name: "김현우" }, { name: "홍길동", left_on: "2026-09-30", left_reason: "퇴사" }],
      });
      await page.reload({ waitUntil: "networkidle" });
      await go("#/settings");
      const card = page.locator(".card", { hasText: "담당자 명부" }).first();
      // 이름은 input 안에 있어 글자로는 찾히지 않는다 — 줄에 붙여 둔 이름으로 찾는다.
      const row = card.locator('tr[data-name="홍길동"]').first();
      expect((await row.innerText()).includes("남은 1건"), `남은 건수: ${await row.innerText()}`);
      // 넘기기는 이름 창(받을 사람)에서 — 브라우저 prompt() 는 쓰지 않는다 (TODO 214 F6)
      await row.getByRole("button", { name: "넘기기" }).click();
      const nameDialog = page.locator("[data-testid=handover-dialog]");
      await nameDialog.locator("[data-testid=handover-all]").waitFor({ timeout: 5000 });
      await nameDialog.locator("[data-testid=handover-all]").selectOption("김현우");
      await nameDialog.getByRole("button", { name: /^넘기기/ }).click();
      await page.waitForTimeout(1500);
      await nameDialog.getByRole("button", { name: "닫기" }).click();
      equal((await api.get(`/api/projects/${live.id}`)).owners.join(), "김현우", "넘어간 과제");
      equal((await api.get(`/api/projects/${done.id}`)).owners.join(), "홍길동", "끝난 과제는 그대로");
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

  await check("명부에 찾기 칸과 스크롤이 있다 (TODO 121)", async () => {
    const before = await api.get("/api/people");
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `시험담당${i + 1}` }));
    try {
      await api.put("/api/people", { people: [...before.people, ...many] });
      await go("#/settings");
      const card = page.locator(".card", { hasText: "담당자 명부" }).first();
      equal(await card.locator(".people-scroll").count(), 1, "스크롤 상자");
      const box = await card.locator(".people-scroll").boundingBox();
      expect(box.height <= 340, `목록 높이가 고정되지 않았습니다: ${box.height}`);
      await card.locator(".people-find input").fill("시험담당1");
      await page.waitForTimeout(300);
      // 시험담당1 · 10 · 11 · 12 넷이 남는다
      equal(await card.locator("tbody tr").count(), 4, "찾기 결과");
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

  await check("홈 [팀 현황] 의 팀 현황 · 연도별 추이가 같은 줄에서 시작한다 (TODO 123 · 232)", async () => {
    await go("#/?tab=status");
    const top = page.locator(".home-status-top");
    equal(await top.count(), 1, "위쪽 줄");
    equal(await top.locator(".home-team").count(), 1, "팀 현황");
    equal(await top.locator(".home-compare").count(), 1, "연도별 추이");
    const team = await page.locator(".home-team").boundingBox();
    const box = await page.locator(".home-compare").boundingBox();
    expect(Math.abs(team.y - box.y) < 40, `두 칸이 같은 줄에서 시작하지 않습니다 (${team.y} vs ${box.y})`);
    expect(box.height > 0 && team.height > 0, "두 칸 모두 그려져야 한다");
    // [할 일] 탭에는 표가 없다
    await go("#/");
    equal(await page.locator(".home-team, .home-members, .home-slices").count(), 0, "[할 일] 에는 팀 현황 표가 없다");
    await go("#/?tab=status");
    // 속성별·그룹별은 나란히
    const slices = page.locator(".home-slices:has(.home-slice-type)");
    equal(await slices.count(), 1, "속성별·그룹별 묶음");
    // 짝 지은 두 칸은 높이가 같고, 표는 같은 선에서 시작한다 (249 ① ③)
    const same = async (a, b, label) => {
      const [x, y] = [await page.locator(a).boundingBox(), await page.locator(b).boundingBox()];
      expect(Math.abs(x.height - y.height) <= 1, `${label} 높이: ${x.height} vs ${y.height}`);
    };
    await same(".home-team", ".home-compare", "팀 현황 · 연도별 추이");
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

  console.log("\n[20] 효과 금액 분모 · 효과성 비대상 · 계정 칸 (TODO 124 · 125 · 126)");
  await check("홈의 효과 분모를 누르면 그 과제만 나온다 (TODO 124)", async () => {
    await go("#/?tab=status");
    const note = page.locator(".home-stat.effect span.home-stat-note").first();
    const link = note.locator("a", { hasText: "기대" }).first();
    const said = Number((await link.innerText()).match(/(\d+)건/)[1]);
    await link.click();
    await page.waitForTimeout(900);
    equal(await page.locator("table.grid tbody tr").count(), said, "기대효과가 적힌 과제 수");
  });

  await check("효과성 관리 비대상은 [완료했는데 실증효과 미입력]에서 빠진다 (TODO 125)", async () => {
    const made = await api.post("/api/projects", {
      title: "유지보수 비대상 시험", status: "done", effect_expected: null,
    });
    try {
      await go("#/?tab=status");
      const warn = page.locator(".home-stat.effect a.warn-text");
      const before = Number((await warn.innerText()).match(/(\d+)건/)[1]);
      // 과제 수정 화면에서 체크한다 — 서버만 고치면 화면을 안 본 것이 된다.
      await go(`#/projects/${made.id}`);
      await page.getByRole("button", { name: "과제 정보 수정" }).click();
      await page.waitForTimeout(400);
      await page.locator("label.check-label", { hasText: "효과성 관리 비대상" })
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

  await check("담당자 명부에 계정 칸이 없다 (TODO 126)", async () => {
    await go("#/settings");
    const card = page.locator(".card", { hasText: "담당자 명부" }).first();
    const heads = await card.locator("thead th").allInnerTexts();
    expect(!heads.includes("계정"), `계정 열이 남아 있습니다: ${heads.join("|")}`);
    expect(heads.includes("사번"), "사번 열은 그대로여야 한다");
  });

  await check("명부 표가 카드 밖으로 밀리지 않는다 (TODO 134)", async () => {
    await go("#/settings");
    const box = page.locator(".people-scroll");
    equal(await box.count(), 1, "명부 표 상자");

    // ① 가로 스크롤이 없어야 한다
    const size = await box.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(
      size.scroll <= size.client + 1,
      `가로로 ${size.scroll - size.client}px 밀렸다 (${size.scroll} > ${size.client})`,
    );

    // ② 칸이 서로 겹치지 않아야 한다. `<td>` 에 display:flex 를 걸면 그 칸이 표의 칸
    //    계산에서 빠져 **옆 칸과 같은 자리에** 그려진다 — 가로 스크롤은 안 생기므로
    //    ①만으로는 못 잡는다. 실제로 그래서 맨 오른쪽 단추가 안 보였다.
    const cells = await page.evaluate(() => {
      const row = document.querySelector(".people-table tbody tr");
      if (!row) return null;
      return [...row.children].map((c) => {
        const r = c.getBoundingClientRect();
        return { cls: c.className || "(없음)", x: Math.round(r.x), right: Math.round(r.right) };
      });
    });
    // 칸 여섯 — 이름 · 사번 · 과제 · PC 주소(TODO 233) · 떠난 날 · 단추
    expect(cells !== null && cells.length === 6, `줄의 칸 수: ${cells ? cells.length : "없음"}`);
    for (let i = 1; i < cells.length; i += 1) {
      expect(
        cells[i].x >= cells[i - 1].right - 1,
        `칸이 겹쳤다: ${cells[i - 1].cls}(→${cells[i - 1].right}) 와 ${cells[i].cls}(${cells[i].x}→)`,
      );
    }
    // 마지막 칸이 상자 안에 있어야 보인다
    const edge = await box.evaluate((el) => Math.round(el.getBoundingClientRect().right));
    const last = cells[cells.length - 1];
    expect(last.right <= edge + 1, `맨 오른쪽 칸이 상자 밖이다: ${last.right} > ${edge}`);
  });

  console.log("\n[21] 홈에서 간 화면에서 돌아오는 길 (TODO 127)");
  await check("홈의 숫자를 누르면 목록에 ← 홈 이 선다", async () => {
    await go("#/?tab=status");
    // 팀 현황의 [과제] — 홈에서 목록으로 가는 22곳 중 하나
    await page.locator(".home-team a.home-stat").first().click();
    await page.waitForTimeout(900);
    const back = page.locator(".project-list a.back").first();
    equal(await back.count(), 1, "뒤로 가기 줄");
    equal((await back.innerText()).trim(), "← 홈", "문구");
    await back.click();
    await page.waitForTimeout(900);
    // 보던 탭 그대로 — [팀 현황] (TODO 232)
    expect((page.url().split("#")[1] ?? "").replace(/^\//, "") === "?tab=status", `홈의 그 탭으로 안 왔습니다: ${page.url()}`);
  });

  await check("연도별 추이와 팀원별·속성별·그룹별도 같다", async () => {
    for (const [name, selector] of [
      ["연도별 추이", ".home-compare a.bar-col"],
      ["팀원별 성과", ".home-members tbody a"],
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
    await page.locator(".toolbar select").first().selectOption("in_progress");
    await page.waitForTimeout(700);
    expect(page.url().includes("back=home"), `주소에서 사라졌습니다: ${page.url()}`);
    equal(await page.locator(".project-list a.back").count(), 1, "뒤로 가기 줄");
  });

  await check("홈에서 과제를 열면 ← 홈, 메뉴로 열면 ← 과제 목록", async () => {
    await go("#/");
    const item = page.locator('.home-week a[href^="#/projects/"]').first();
    if (await item.count()) {
      await item.click();
      await page.waitForTimeout(900);
      const text = (await page.locator(".detail-header a.back, a.back").first().innerText()).trim();
      equal(text, "← 홈", "홈에서 연 과제");
    }
    // 목록에서 연 과제는 목록으로 돌아간다.
    await go("#/projects");
    await page.locator("table.grid tbody tr").first().click();
    await page.waitForTimeout(900);
    equal((await page.locator("a.back").first().innerText()).trim(), "← 과제목록", "목록에서 연 과제");
  });

  await check("홈에서 설정에 들어가면 홈으로 돌아온다", async () => {
    await go("#/settings?back=home");
    equal((await page.locator(".settings a.back").first().innerText()).trim(), "← 홈", "설정의 뒤로");
    // 메뉴로 들어오면 그리지 않는다 — 다른 메뉴 화면과 같은 규칙 (TODO 153. 전에는 "← 과제목록" 이 섰다)
    await go("#/settings");
    equal(await page.locator(".settings a.back").count(), 0, "메뉴로 들어간 설정의 뒤로 가기");
  });

  console.log("\n[22] 보고대상·보고이력·팀원역량의 뒤로 가기 · 보고 첨부 삭제 (TODO 128 · 129)");
  await check("홈에서 간 세 화면에도 ← 홈 이 선다 (TODO 128)", async () => {
    for (const [name, selector, screen, home] of [
      ["보고 대상", '.home-week a[href^="#/reports"]', "candidates", "#/"],
      ["보고 이력", '.home-team a[href^="#/history"]', "report-history", "#/?tab=status"],
      ["팀원 역량", '.home-members a[href^="#/skills"]', "skills", "#/?tab=status"],
    ]) {
      await go(home);
      const link = page.locator(selector).first();
      if ((await link.count()) === 0) continue; // 자료가 없으면 건너뛴다
      await link.click();
      await page.waitForTimeout(900);
      const back = page.locator(`.${screen} a.back`).first();
      equal(await back.count(), 1, `${name} 의 뒤로 가기`);
      equal((await back.innerText()).trim(), "← 홈", `${name} 의 문구`);
    }
  });

  await check("메뉴로 들어가면 그 줄을 그리지 않는다", async () => {
    for (const [hash, screen] of [
      ["#/reports", "candidates"],
      ["#/history", "report-history"],
      ["#/skills", "skills"],
    ]) {
      await go(hash);
      equal(await page.locator(`.${screen} a.back`).count(), 0, `${hash} 에는 없어야 한다`);
    }
  });

  await check("보고이력에서 조건을 바꿔도 돌아갈 길이 남는다", async () => {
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

  await check("보고 초안의 첨부를 지울 수 있다 (TODO 129)", async () => {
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
      equal(await row.count(), 1, "첨부 줄");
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

  await check("확정된 보고에는 삭제 단추가 없다", async () => {
    const reports = await api.get(`/api/projects/${seeded.projectA}/reports`);
    const frozen = reports.find((item) => item.frozen);
    await go(`#/projects/${seeded.projectA}?report=${frozen.id}`);
    const rows = page.locator(".report-editor .attachments li");
    if ((await rows.count()) === 0) return; // 첨부가 없으면 볼 것이 없다
    equal(await rows.first().getByRole("button", { name: "삭제" }).count(), 0, "확정 보고의 삭제 단추");
  });

  console.log("\n[23] 이름과 나이테 표시 (TODO 132)");

  await check("탭 제목과 화면 머리가 «느린 나이테» 다", async () => {
    await go("#/");
    // 탭 제목은 화면 이름 · 도구 이름 (TODO 169 — 탭 여러 개를 구분하려고)
    equal(await page.title(), "홈 · 느린 나이테", "탭 제목");
    const brand = page.locator(".app-header .brand");
    equal((await brand.innerText()).trim(), "느린 나이테", "화면 머리의 이름");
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

  console.log("\n[24] 과제 접수 풀 — 등록 · 검토 · 판정 · 승격 (TODO 136)");

  let intakeId = null;
  await check("[과제접수] 메뉴가 과제목록 앞에 서고 풀이 열린다 (314 — 접수 → 과제접수)", async () => {
    await go("#/");
    const menu = await page.locator(".app-header nav a").allInnerTexts();
    const at = menu.findIndex((text) => text.trim() === "과제접수");
    expect(at >= 0, `메뉴에 과제접수가 없다: ${menu.join(" | ")}`);
    expect(menu[at + 1]?.trim() === "과제목록", `접수 다음이 과제목록이 아니다: ${menu.join(" | ")}`);
    await go("#/intakes");
    equal(await page.locator(".intake-pool h1").innerText(), "과제접수", "화면 제목");
  });

  await check("[+ 접수 등록] 으로 만들면 번호가 붙고 상세로 간다", async () => {
    await go("#/intakes");
    await page.getByRole("button", { name: "접수 등록", exact: true }).click();
    const form = page.locator(".intake-pool form").first();
    await form.locator("label", { hasText: "과제명" }).locator("input").fill("압연 두께 편차 예측");
    await form.locator('input[placeholder="예: 홍길동"]').fill("현업담당");
    await form.locator('input[placeholder="예: 압연기술팀"]').fill("압연기술팀");
    await form.locator('input[placeholder="요청자 추정"]').fill("2.5");
    await form.getByRole("button", { name: "접수 등록" }).click();
    await page.waitForFunction(() => location.hash.startsWith("#/intakes/"), null, { timeout: 5000 });
    await page.waitForTimeout(700);
    intakeId = decodeURIComponent(page.url().split("#/intakes/")[1].split("?")[0]);
    expect(/^R\d{4}-(.+-)?\d{3}$/.test(intakeId), `접수 번호 모양: ${intakeId}`);
    expect((await page.locator(".intake-detail .detail-header").innerText()).includes("압연 두께 편차 예측"), "제목");
    // 기본 서식이 요청 내용에 깔려 있어야 한다 — 비어 있으면 무엇을 적을지 모른다.
    const body = await page.locator(".intake-detail .intake-body").innerText();
    for (const heading of ["배경", "목표", "효과 산출 근거", "추진내용", "활용 방안"]) {
      expect(body.includes(heading), `서식에 ${heading} 이(가) 없다`);
    }
  });

  await check("풀에 서고 ★ 로 착수 후보를 고를 수 있다", async () => {
    await go("#/intakes");
    const row = page.locator(`tr[data-intake="${intakeId}"]`);
    equal(await row.count(), 1, "풀의 줄");
    await row.locator("button.star").click();
    await page.waitForTimeout(700);
    equal((await api.get(`/api/intakes/${encodeURIComponent(intakeId)}`)).picked, true, "서버의 ★");
    await page.locator(".picked-filter input").check();
    await page.waitForTimeout(700);
    equal(await page.locator("tr[data-intake]").count(), 1, "★ 만 거르면 한 줄");
    await page.locator(".picked-filter input").uncheck();
  });

  await check("반려는 사유 없이는 안 되고, 재검토로 풀에 되돌아온다", async () => {
    await go(`#/intakes/${encodeURIComponent(intakeId)}`);
    await page.locator(".decision-bar").getByRole("button", { name: "반려", exact: true }).click();
    const confirm = page.locator(".decision-panel").getByRole("button", { name: "반려(으)로 정리" });
    expect(await confirm.isDisabled(), "사유가 비었는데 누를 수 있다");
    await page.locator(".decision-panel textarea").fill("시험 반려");
    await confirm.click();
    await page.waitForTimeout(900);
    expect((await page.locator(".decision-line").innerText()).includes("시험 반려"), "판정 사유");
    // 닫힌 건에는 승격 단추가 없다
    equal(await page.getByRole("button", { name: "착수 · 과제로 승격" }).count(), 0, "닫힌 건의 승격 단추");
    await page.getByRole("button", { name: "재검토 (풀로 되돌리기)" }).click();
    await page.waitForTimeout(900);
    equal((await api.get(`/api/intakes/${encodeURIComponent(intakeId)}`)).status, "reviewing", "재검토 뒤 상태");
    // 판정의 흔적은 검토기록에 남는다
    expect((await page.locator(".intake-logs").innerText()).includes("시험 반려"), "검토기록의 판정 줄");
  });

  let promoted = null;
  await check("승격 — 명부에 없는 리더는 유관부서, 요청 효과는 참고로만", async () => {
    await api.patch(`/api/intakes/${encodeURIComponent(intakeId)}`, {
      body: "## 배경 (과제배경)\n\n두께 편차 클레임\n\n## 추진내용\n\n모델 개발\n\n## 공정 설명\n\n압연 3단\n",
    });
    await go(`#/intakes/${encodeURIComponent(intakeId)}`);
    await page.getByRole("button", { name: "착수 · 과제로 승격" }).click();
    const dialog = page.locator(".promote-dialog");
    await dialog.waitFor();
    // 대화상자는 먼저 서고 미리 채울 값(plan)은 뒤따라 온다 — 채워진 뒤에 읽는다
    await dialog.locator(".next-id").first().waitFor({ timeout: 5000 });
    const text = await dialog.innerText();
    expect(text.includes("요청자 추정"), "요청 효과 참고 문구");
    const owners = await dialog.locator("label", { hasText: "담당자" }).locator("input").first().inputValue();
    equal(owners, "", "명부에 없는 리더가 담당자로 들어갔다");
    const partnerTeam = await dialog.locator(".partner-row input").first().inputValue();
    equal(partnerTeam, "압연기술팀", "유관부서 줄");
    // 저장 단추가 대화상자 안에서 보인다 (길어져도 아래에 붙어 있다)
    const submit = dialog.getByRole("button", { name: "승격하고 과제 열기" });
    expect(await submit.isVisible(), "승격 단추가 보이지 않는다");
    await submit.click();
    await page.waitForFunction(() => location.hash.startsWith("#/projects/"), null, { timeout: 5000 });
    await page.waitForTimeout(900);
    promoted = page.url().split("#/projects/")[1].split("?")[0];
    const project = await api.get(`/api/projects/${promoted}`);
    equal(project.intake_id, intakeId, "과제의 접수 번호");
    equal(project.effect_expected ?? null, null, "요청 효과가 과제 기대효과로 넘어갔다");
    expect(project.body.includes("두께 편차 클레임"), "배경이 제자리로 옮겨지지 않았다");
    expect(project.body.includes("## 접수 내용") && project.body.includes("압연 3단"), "남는 섹션 모음");
  });

  await check("과제와 접수가 서로 링크된다", async () => {
    const link = page.locator(".intake-line a.intake-link");
    equal(await link.count(), 1, "과제 상세의 접수 링크");
    await link.click();
    await page.waitForTimeout(900);
    expect(page.url().includes(`#/intakes/${encodeURIComponent(intakeId)}`), `접수로 가지 않았다: ${page.url()}`);
    const back = page.locator(".intake-detail a.back").first();
    equal((await back.innerText()).trim(), "← 과제", "되돌아갈 곳");
    const line = await page.locator(".decision-line").innerText();
    expect(line.includes(promoted), `착수 줄에 과제 번호가 없다: ${line}`);
  });

  await check("과제목록 [등록 경로] 로 접수에서 온 과제만 거른다", async () => {
    const rows = await api.get("/api/projects?from_intake=yes");
    equal(rows.length, 1, "접수에서 온 과제 수");
    await go("#/projects?year=all&from_intake=yes");
    expect((await page.locator(".project-list, .projects").first().innerText()).includes("압연 두께 편차 예측"), "목록 줄");
  });

  await check("분류 넷 상자는 스마트과제를 골랐을 때만 선다", async () => {
    // 늘 세우면 거르기 줄이 두 줄로 넘어간다 — 다른 속성을 볼 때는 쓸 일이 없다.
    await go("#/projects");
    equal(await page.locator('.filters select[aria-label="성격"]').count(), 0, "기본 화면의 성격 상자");
    await go("#/projects?type=smart");
    equal(await page.locator('.filters select[aria-label="성격"]').count(), 1, "스마트과제의 성격 상자");
    // 홈·과제 상세에서 분류로 걸러 왔으면 속성과 상관없이 보여야 한다 — 걸린 조건이 숨으면 안 된다.
    await go("#/projects?category=" + encodeURIComponent("스마트 센싱"));
    equal(await page.locator('.filters select[aria-label="분류"]').inputValue(), "스마트 센싱", "걸린 분류");
  });

  await check("홈의 접수 풀 칸 = 풀 화면의 줄 수", async () => {
    const made = await api.post("/api/intakes", { title: "홈 확인용 접수", received_on: dayFromToday(-1) });
    try {
      await go("#/");
      const stat = page.locator(".intake-stat");
      equal(await stat.count(), 1, "접수 풀 칸");
      const shown = Number((await stat.locator("strong").innerText()).replace(/\D/g, ""));
      await stat.click();
      await page.waitForTimeout(900);
      equal(await page.locator("tr[data-intake]").count(), shown, "풀의 줄 수");
    } finally {
      await fetch(`${BASE}/api/intakes/${encodeURIComponent(made.id)}/archive`, { method: "POST" }); // 204 — 본문 없음
    }
  });

  await check("설정에 분류 목록 · 접수 서식 칸이 있고 도움말에 접수 흐름이 있다", async () => {
    await go("#/settings?tab=class");
    const card = page.locator(".intake-settings");
    await page.locator("summary", { hasText: "과제 분류" }).first().click().catch(() => undefined);
    equal(await card.count(), 1, "설정 카드");
    equal(await card.locator(".class-lists textarea").count(), 4, "분류 목록 넷");
    await go("#/help");
    expect((await page.locator(".help").innerText()).includes("과제 접수 흐름"), "도움말 절");
  });

  console.log("\n[25] 붙여넣기 · 첨부 판 · 접수 번호 · 병합 목록 · 2단 · 검색 (TODO 137~144)");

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

  const pasteIntake = await api.post("/api/intakes", { title: "붙여넣기 확인 접수", leader: "현업이", leader_team: "품질팀" });
  const pasteIntakeHash = `#/intakes/${encodeURIComponent(pasteIntake.id)}`;

  await check("엑셀 표는 편집기 다섯 곳 모두에서 표로 들어간다 — 그림이 아니라 (TODO 137)", async () => {
    // 1. 진행일지
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(500);
    await pasteInto(".entry-editor textarea", EXCEL);
    expectTable(await page.locator(".entry-editor textarea").first().inputValue(), "진행일지");
    // 2. 과제 개요 — 표가 **커서 자리**에 들어가는지도 본다(예전에는 맨 끝)
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(500);
    const overview = page.locator(".card").filter({ hasText: "과제 개요" }).locator("textarea").first();
    await overview.fill("첫 줄\n끝 줄");
    await overview.evaluate((el) => el.setSelectionRange(3, 3));
    await overview.evaluate(
      (el, html) => {
        const dt = new DataTransfer();
        dt.setData("text/html", html);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      EXCEL.html,
    );
    await page.waitForTimeout(300);
    const text = await overview.inputValue();
    expectTable(text, "과제 개요");
    expect(text.trim().endsWith("끝 줄"), `표가 커서 자리가 아니라 끝에 붙었다: ${text}`);
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: "취소" }).click().catch(() => {});
    // 3. 보고
    const draft = await api.post(`/api/projects/${seeded.projectA}/reports/draft`, { report_date: dayFromToday(5) });
    try {
      await go(`#/projects/${seeded.projectA}?report=${draft.id}`);
      await pasteInto(".report-editor textarea", EXCEL);
      expectTable(await page.locator(".report-editor textarea").first().inputValue(), "보고");
    } finally {
      await api.delete(`/api/reports/${draft.id}`);
    }
    // 4 · 5. 접수 요청 내용 · 검토기록
    await go(pasteIntakeHash);
    await page.locator(".intake-body").getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(400);
    await pasteInto(".body-editor textarea", EXCEL);
    expectTable(await page.locator(".body-editor textarea").first().inputValue(), "접수 요청 내용");
    await page.locator(".body-editor").getByRole("button", { name: "취소" }).click();
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    await pasteInto(".log-editor textarea", EXCEL);
    expectTable(await page.locator(".log-editor textarea").first().inputValue(), "접수 검토기록");
    await page.locator(".log-editor").getByRole("button", { name: "취소" }).click();
    // 편집기에서 올라간 첨부가 없어야 한다
    equal((await api.get(`/api/intakes/${encodeURIComponent(pasteIntake.id)}`)).attachments.length, 0, "올라간 첨부");
  });

  await check("캡처(그림만)는 여전히 첨부로 올라간다", async () => {
    await go(pasteIntakeHash);
    await page.locator(".intake-body").getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(400);
    await pasteInto(".body-editor textarea", { image: true });
    await page.waitForTimeout(900);
    const value = await page.locator(".body-editor textarea").first().inputValue();
    expect(value.includes("![image.png]("), `그림 링크가 없다: ${value.slice(-120)}`);
    equal((await api.get(`/api/intakes/${encodeURIComponent(pasteIntake.id)}`)).attachments.length, 1, "올라간 첨부");
    // 이 편집에서 올린 첨부는 [취소] → 확인이면 함께 지워진다 (TODO 213) — 버리면 아무것도 남지 않는다. 확인 창은 위의 page.on("dialog") 가 받는다
    await page.locator(".body-editor").getByRole("button", { name: "취소" }).click();
    await page.waitForTimeout(800);
    equal((await api.get(`/api/intakes/${encodeURIComponent(pasteIntake.id)}`)).attachments.length, 0, "버린 편집의 첨부는 남지 않는다 (213)");
  });

  await check("접수의 편집기 둘과 첨부 카드에 📎 · [본문에 삽입] 이 있다 (TODO 138)", async () => {
    // 첨부 카드로 하나 올려 둔다 — 편집기 밖에서 올린 것은 편집을 버려도 남는다 (213)
    {
      const form = new FormData();
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
      form.append("file", new Blob([png], { type: "image/png" }), "카드첨부.png");
      const up = await fetch(`${BASE}/api/intakes/${encodeURIComponent(pasteIntake.id)}/attachments`, { method: "POST", body: form });
      expect(up.status === 201, `카드 첨부 업로드 ${up.status}`);
    }
    await go(pasteIntakeHash);
    equal(await page.locator(".intake-files .attach-button").count(), 1, "첨부 카드의 📎");
    await page.locator(".intake-body").getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(400);
    equal(await page.locator(".body-editor .attach-button").count(), 1, "요청 내용 편집기의 📎");
    const before = await page.locator(".body-editor textarea").first().inputValue();
    await page.locator(".body-editor .attachments li").first().getByRole("button", { name: "본문에 삽입" }).click();
    const after = await page.locator(".body-editor textarea").first().inputValue();
    expect(after.length > before.length && after.includes("assets/"), "본문에 삽입이 링크를 넣지 않았다");
    await page.locator(".body-editor").getByRole("button", { name: "취소" }).click();
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    equal(await page.locator(".log-editor .attach-button").count(), 1, "검토기록 편집기의 📎");
    // 검토기록 편집기에는 그 기록의 첨부만 선다(150) — 여기서 하나 올린 뒤 [본문에 삽입]
    await pasteInto(".log-editor textarea", { image: true });
    await page.waitForTimeout(900);
    await page.locator(".log-editor .attachments li").first().getByRole("button", { name: "본문에 삽입" }).click();
    const log = await page.locator(".log-editor textarea").first().inputValue();
    // 검토기록은 logs/ 안에 있어 링크가 ../assets/… 여야 한다
    expect(log.includes("../assets/"), `검토기록의 링크 기준이 틀렸다: ${log}`);
    await page.locator(".log-editor").getByRole("button", { name: "취소" }).click();
  });

  await check("새 접수를 등록할 때 파일을 함께 올린다 (TODO 138)", async () => {
    await go("#/intakes");
    await page.getByRole("button", { name: "접수 등록", exact: true }).click();
    const form = page.locator(".intake-pool form").first();
    await form.locator("label", { hasText: "과제명" }).locator("input").fill("파일 들고 온 접수");
    await form.locator('.intake-form-files input[type="file"]').setInputFiles({
      name: "과제정의서.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buffer: Buffer.from("PK fake pptx"),
    });
    expect((await form.locator(".intake-form-file-list").innerText()).includes("과제정의서.pptx"), "고른 파일 목록");
    await form.getByRole("button", { name: "접수 등록" }).click();
    await page.waitForFunction(() => location.hash.startsWith("#/intakes/R"), null, { timeout: 5000 });
    await page.waitForTimeout(900);
    const made = decodeURIComponent(page.url().split("#/intakes/")[1].split("?")[0]);
    const detail = await api.get(`/api/intakes/${encodeURIComponent(made)}`);
    equal(detail.attachments.length, 1, "등록과 함께 올라간 첨부");
    equal(detail.attachments[0].orig_name, "과제정의서.pptx", "첨부 이름");
    await fetch(`${BASE}/api/intakes/${encodeURIComponent(made)}/archive`, { method: "POST" });
  });

  await check("풀의 접수 번호는 본문 크기 · 한 줄이다 (TODO 139)", async () => {
    await go("#/intakes");
    const cell = page.locator(`tr[data-intake="${pasteIntake.id}"] td.intake-id`);
    equal(await cell.count(), 1, "번호 칸");
    const size = await cell.evaluate((el) => parseFloat(getComputedStyle(el.querySelector("a")).fontSize));
    expect(size >= 12, `번호 글자가 작다: ${size}px`);
    const lines = await cell.evaluate((el) => {
      const a = el.querySelector("a");
      return Math.round(a.getBoundingClientRect().height / parseFloat(getComputedStyle(a).lineHeight || "18"));
    });
    expect(lines <= 1, `번호가 ${lines}줄로 꺾였다`);
  });

  await check("병합 — 흡수할 과제 목록이 서고 끝까지 정리된다 (TODO 140)", async () => {
    const target = await api.post("/api/intakes", { title: "병합할 접수" });
    const hash = `#/intakes/${encodeURIComponent(target.id)}`;
    await go(hash);
    await page.locator(".decision-bar").getByRole("button", { name: "병합", exact: true }).click();
    await page.waitForTimeout(900);
    // 찾기 칸 + 번호순 목록 (TODO 151) — 목록이 비면 못 받은 것이다(140)
    const options = page.locator(".decision-panel .merge-option");
    expect((await options.count()) > 0, "고를 과제가 없다 — 목록을 못 받았다");
    await page.locator('.decision-panel input[type="search"]').fill(seeded.projectB);
    equal(await options.count(), 1, "번호로 찾은 과제 수");
    await options.first().click();
    await page.locator(".decision-panel").getByRole("button", { name: "병합(으)로 정리" }).click();
    await page.waitForTimeout(900);
    expect((await page.locator(".decision-line").innerText()).includes(seeded.projectB), "판정 줄의 과제");
    const project = await api.get(`/api/projects/${seeded.projectB}`);
    expect(project.intakes.some((row) => row.id === target.id && row.relation === "merged"), "과제 쪽 링크");
  });

  await check("접수 상세는 2단 — 왼쪽 요청·첨부, 오른쪽 검토기록. 편집 중에는 1단 (TODO 141)", async () => {
    await go(pasteIntakeHash);
    const left = await page.locator(".intake-columns .detail-left").boundingBox();
    const right = await page.locator(".intake-columns .detail-right").boundingBox();
    expect(right.x >= left.x + left.width - 1 && Math.abs(right.y - left.y) < 4, `나란히 서지 않는다: ${JSON.stringify({ left, right })}`);
    equal(await page.locator(".intake-columns .detail-left .intake-files").count(), 1, "첨부는 왼쪽");
    equal(await page.locator(".intake-columns .detail-right .intake-logs").count(), 1, "검토기록은 오른쪽");
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    const r2 = await page.locator(".intake-columns .detail-right").boundingBox();
    const l2 = await page.locator(".intake-columns .detail-left").boundingBox();
    expect(r2.y < l2.y && r2.width > 1000, `편집 중인 오른쪽이 넓게 위로 오지 않았다: ${JSON.stringify({ l2, r2 })}`);
    await page.locator(".log-editor").getByRole("button", { name: "취소" }).click();
  });

  await check("요청 내용의 [이전 버전] — 제목을 고쳐도 남는다 (TODO 142 · 143)", async () => {
    const id = encodeURIComponent(pasteIntake.id);
    await api.patch(`/api/intakes/${id}`, { body: "## 배경\n\n처음 정의\n" });
    await api.patch(`/api/intakes/${id}`, { body: "## 배경\n\n인터뷰 뒤 바뀐 정의\n" });
    await api.patch(`/api/intakes/${id}`, { title: "붙여넣기 확인 접수 (범위 조정)" });
    await go(pasteIntakeHash);
    await page.locator(".intake-body").getByRole("button", { name: "이전 버전" }).click();
    await page.waitForTimeout(700);
    const dir = (await api.get(`/api/intakes/${id}`)).dir_name;
    const versions = await api.get(`/api/versions?path=${encodeURIComponent(`intakes/${dir}/request.md`)}`);
    expect(versions.items.length >= 2, `이름을 바꾼 뒤 이전 버전이 ${versions.items.length}벌`);
    equal(await page.locator(".intake-body .version-panel").count(), 1, "요청 내용의 버전 목록");
    // 제목만 바꾼 저장은 본문이 같아 접힌다(152) — 본문이 바뀐 버전이 목록에 선다
    const shown = versions.items.find((item) => item.body_changed !== false);
    expect((await page.locator(".intake-body .version-panel").innerText()).includes(shown.saved_at), "버전 목록의 시각");
    expect((await page.locator(".intake-body .version-panel").innerText()).includes("정보만 바뀐 저장"), "접힌 줄");
  });

  await check("검색창으로 접수도 찾는다 — 소속·과제리더로도 (TODO 144)", async () => {
    await go(`#/search?q=${encodeURIComponent("품질팀")}`);
    const card = page.locator(".search-results .card").filter({ hasText: "접수" });
    expect((await card.innerText()).includes(pasteIntake.id), "검색 결과의 접수");
    await card.locator("a").first().click();
    await page.waitForTimeout(800);
    equal((await page.locator(".intake-detail a.back").innerText()).trim(), "← 검색 결과", "되돌아갈 곳");
  });

  console.log("\n[26] 과제 삭제와 접수 연결 · 화면 통일 (TODO 145 · 147)");

  await check("접수에서 온 과제를 지우려 하면 [중단]을 먼저 권하고, 지우면 접수가 풀로 (TODO 145)", async () => {
    const made = await api.post("/api/intakes", { title: "지울 과제의 접수" });
    const id = encodeURIComponent(made.id);
    const promoted = await api.post(`/api/intakes/${id}/promote`, { owners: ["권경락"] });
    await go(`#/projects/${promoted.project_id}`);
    await page.locator(".detail-actions, .card").first().getByRole("button", { name: "삭제", exact: true }).first().click();
    const panel = page.locator(".archive-panel");
    await panel.waitFor({ timeout: 3000 });
    expect((await panel.innerText()).includes(made.id), "판에 접수 번호가 없다");
    equal(await panel.getByRole("button", { name: "중단으로 바꾸기" }).count(), 1, "[중단으로 바꾸기]");
    await panel.getByRole("button", { name: "그래도 삭제" }).click();
    await page.waitForTimeout(1000);
    const intake = await api.get(`/api/intakes/${id}`);
    equal(intake.status, "reviewing", "지운 뒤 접수 상태");
    equal(intake.project_id, null, "지운 뒤 접수의 과제 번호");
  });

  await check("메뉴 화면의 제목은 한 모양이다 — 20px (TODO 147)", async () => {
    const sizes = {};
    for (const hash of ["#/", "#/intakes", "#/projects", "#/reports", "#/history", "#/skills", "#/settings", "#/help"]) {
      await go(hash);
      const h1 = page.locator("main h1, section h1").first();
      equal(await h1.count(), 1, `${hash} 에 제목이 없다`);
      sizes[hash] = await h1.evaluate((el) => getComputedStyle(el).fontSize);
    }
    const kinds = new Set(Object.values(sizes));
    equal(kinds.size, 1, `제목 크기가 갈린다: ${JSON.stringify(sizes)}`);
  });

  await check("거르기 줄의 상자 높이가 화면마다 같다 · 접수 표도 같은 표 모양 (TODO 147)", async () => {
    const heights = new Set();
    for (const hash of ["#/intakes", "#/projects", "#/reports", "#/skills"]) {
      await go(hash);
      for (const h of await page.locator(".filters select, .filters input:not([type=checkbox])").evaluateAll(
        (els) => els.filter((el) => el.offsetParent).map((el) => Math.round(el.getBoundingClientRect().height)),
      )) heights.add(h);
    }
    equal(heights.size, 1, `상자 높이가 갈린다: ${[...heights].join(", ")}`);
    await go("#/intakes");
    equal(await page.locator("table.grid.intake-table").count(), 1, "접수 표의 모양");
  });

  console.log("\n[27] 표 칸 줄바꿈 · 그림으로 바꾸기 · 검토기록 첨부 · 병합 찾기 · 화면 머리 · 접수 표 (TODO 148~154)");

  await check("표 칸 안의 <br> 은 줄바꿈으로, 속성 붙은 태그는 글자로 (TODO 148)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(400);
    const box = page.locator(".card").filter({ hasText: "과제 개요" }).locator("textarea").first();
    await box.fill("| 항목 | 값 |\n|---|---|\n| 온도<br>편차 | 12 |\n\n<br onclick=\"x\">\n");
    await page.waitForTimeout(300);
    const preview = page.locator(".card").filter({ hasText: "과제 개요" }).locator(".preview");
    equal(await preview.locator("td br").count(), 1, "칸 안 줄바꿈");
    expect((await preview.innerText()).includes("<br onclick"), "속성 붙은 태그가 글자로 남지 않았다");
    await page.locator(".card").filter({ hasText: "과제 개요" }).getByRole("button", { name: "취소" }).click().catch(() => {});
    await go(`#/projects/${seeded.projectA}`);
  });

  await check("엑셀 표를 붙이면 [그림으로 바꾸기] — 누르면 표 대신 그림 링크 (TODO 149)", async () => {
    const made = await api.post("/api/intakes", { title: "그림으로 바꾸기 확인" });
    await go(`#/intakes/${encodeURIComponent(made.id)}`);
    await page.locator(".intake-body").getByRole("button", { name: "수정" }).click();
    await page.waitForTimeout(400);
    await page.locator(".body-editor textarea").first().fill("");
    await pasteInto(".body-editor textarea", EXCEL);
    const offer = page.locator(".body-editor .paste-offer");
    equal(await offer.count(), 1, "[그림으로 바꾸기] 줄");
    await offer.getByRole("button", { name: "그림으로 바꾸기" }).click();
    await page.waitForTimeout(1500);
    const value = await page.locator(".body-editor textarea").first().inputValue();
    expect(!value.includes("| 항목 | 값 |"), `표가 남았다: ${value}`);
    expect(value.includes("![image.png]("), `그림 링크가 없다: ${value}`);
    equal(await offer.count(), 0, "누른 뒤에는 줄이 사라진다");
    // 그림 없이 표만 온 붙여넣기에는 권하지 않는다
    await pasteInto(".body-editor textarea", { html: EXCEL.html, text: EXCEL.text });
    equal(await offer.count(), 0, "그림 없는 표에 [그림으로 바꾸기]");
    await page.locator(".body-editor").getByRole("button", { name: "취소" }).click();
  });

  await check("검토기록 편집기에는 그 기록의 첨부만 (TODO 150)", async () => {
    const made = await api.post("/api/intakes", { title: "기록 첨부 확인" });
    const id = encodeURIComponent(made.id);
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const form = new FormData();
    form.append("file", new Blob([png], { type: "image/png" }), "과제정의서화면.png");
    await fetch(`${BASE}/api/intakes/${id}/attachments`, { method: "POST", body: form });
    await go(`#/intakes/${id}`);
    equal(await page.locator(".intake-files .attachments li").count(), 1, "왼쪽 카드는 전체");
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    equal(await page.locator(".log-editor .attachments li").count(), 0, "새 기록 편집기의 첨부");
    await pasteInto(".log-editor textarea", { image: true });
    await page.waitForTimeout(1000);
    equal(await page.locator(".log-editor .attachments li").count(), 1, "이번에 올린 첨부만");
    await page.locator(".log-editor input").nth(1).fill("인터뷰 — 화면 캡처");
    await page.locator(".log-editor").getByRole("button", { name: /^저장/ }).click();
    await page.waitForTimeout(1000);
    const card = page.locator(".intake-logs .entry").filter({ hasText: "인터뷰 — 화면 캡처" });
    equal(await card.locator(".entry-files .file-chip").count(), 1, "기록 카드의 첨부 칩");
  });

  await check("병합할 과제는 낱말로 찾는다 — 띄어 쓰면 모두 든 것만 (TODO 151)", async () => {
    const made = await api.post("/api/intakes", { title: "공정 자동화 요청" });
    await go(`#/intakes/${encodeURIComponent(made.id)}`);
    await page.locator(".decision-bar").getByRole("button", { name: "병합", exact: true }).click();
    await page.waitForTimeout(900);
    // 접수 제목과 낱말이 겹치는 과제가 위에 선다
    expect((await page.locator(".decision-panel").innerText()).includes("접수 제목과 낱말이 겹치는 과제"), "닮은 과제 묶음");
    const ids = await page.locator(".decision-panel .merge-list").last().locator(".merge-option-id").allInnerTexts();
    const sorted = [...ids].sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));
    equal(ids.join(","), sorted.join(","), "과제 번호순");
    await page.locator('.decision-panel input[type="search"]').fill("공정 없는낱말");
    equal(await page.locator(".decision-panel .merge-option").count(), 0, "낱말이 모두 들어야 한다");
    await page.locator(".decision-panel").getByRole("button", { name: "취소" }).click();
  });

  await check("메뉴 화면의 제목은 탭 이름 그대로, 설명과의 간격은 한 가지, 설정에 뒤로 가기 없음 (TODO 153)", async () => {
    await go("#/");
    const tabs = (await page.locator(".app-header nav a").allInnerTexts()).map((text) => text.trim());
    const gaps = new Set();
    for (const [index, hash] of ["#/", "#/intakes", "#/projects", "#/roadmap", "#/reports", "#/history", "#/skills", "#/settings", "#/help"].entries()) {
      await go(hash);
      const head = await page.evaluate(() => {
        const h1 = document.querySelector("section h1");
        const desc = h1.parentElement.querySelector("p.page-desc");
        return {
          title: h1.textContent.trim(),
          gap: desc ? Math.round(desc.getBoundingClientRect().top - h1.getBoundingClientRect().bottom) : null,
          back: !!document.querySelector("section > a.back"),
        };
      });
      equal(head.title, tabs[index], `${hash} 의 제목`);
      expect(head.gap !== null, `${hash} 에 설명 줄이 없다`);
      gaps.add(head.gap);
      expect(!head.back, `${hash} 에 메뉴로 왔는데 뒤로 가기가 선다`);
    }
    equal(gaps.size, 1, `제목과 설명 사이가 갈린다: ${[...gaps].join(", ")}`);
  });

  await check("접수 표는 과제목록 표와 같은 자리 · 열 머리로 정렬 (TODO 154)", async () => {
    await go("#/intakes");
    equal(await page.locator(".intake-pool .card table.grid").count(), 0, "카드 안에 한 번 더 감싸였다");
    await page.locator(".intake-table th.sortable button", { hasText: "접수일" }).click();
    await page.waitForTimeout(700);
    expect(page.url().includes("sort=received"), `정렬이 주소에 없다: ${page.url()}`);
    await page.locator(".intake-table th.sortable button", { hasText: "접수일" }).click();
    await page.waitForTimeout(700);
    expect(page.url().includes("order=asc"), `방향이 바뀌지 않았다: ${page.url()}`);
  });

  console.log("\n[28] 접수 사전점검 체크리스트 (TODO 155)");

  await check("요약 줄의 [체크리스트] — 다 매기면 합계·구간, 덜 매기면 평가 중", async () => {
    const made = await api.post("/api/intakes", { title: "사전점검 확인" });
    const hash = `#/intakes/${encodeURIComponent(made.id)}`;
    await go(hash);
    const cell = page.locator(".summary-bar .precheck-cell");
    expect((await cell.innerText()).includes("미평가"), "처음에는 미평가");
    await cell.getByRole("button", { name: "체크리스트" }).click();
    const dialog = page.locator(".precheck-dialog");
    await dialog.waitFor();
    const rows = dialog.locator(".precheck-row");
    equal(await rows.count(), 10, "항목 수");
    equal(await dialog.locator(".precheck-group").count(), 5, "분류 수");
    // 셋만 매기면 합계가 없다
    for (let i = 0; i < 3; i += 1) await rows.nth(i).locator(".precheck-choice").first().click();
    expect((await dialog.locator(".precheck-total").innerText()).includes("평가 3/10"), "평가 3/10");
    // 고른 칩을 다시 누르면 지워진다
    await rows.nth(0).locator(".precheck-choice").first().click();
    expect((await dialog.locator(".precheck-total").innerText()).includes("평가 2/10"), "다시 누르면 지움");
    // 나머지를 모두 최고점으로 — 이미 켜진 것은 다시 누르면 지워지므로 건너뛴다
    for (let i = 0; i < 10; i += 1) {
      const on = await rows.nth(i).locator(".precheck-choice.on").count();
      if (!on) await rows.nth(i).locator(".precheck-choice").first().click();
    }
    await rows.nth(0).locator(".precheck-note").fill("9/12 사업부장 회의");
    expect((await dialog.locator(".precheck-total").innerText()).includes("100점"), "합계 100");
    await dialog.getByRole("button", { name: "저장" }).click();
    await page.waitForTimeout(1000);
    const after = await cell.innerText();
    expect(after.includes("100점") && after.includes("착수 권장"), `요약 줄: ${after}`);
    expect((await page.locator(".intake-logs").innerText()).includes("(사전점검) 미평가 → 100점"), "기록 한 줄");
    const stored = await api.get(`/api/intakes/${encodeURIComponent(made.id)}`);
    equal(stored.precheck.items[0].note, "9/12 사업부장 회의", "근거");
    // 풀의 열
    await go("#/intakes?sort=precheck");
    const first = page.locator("tr[data-intake]").first();
    equal(await first.getAttribute("data-intake"), made.id, "사전점검 높은 순의 첫 줄");
    expect((await first.locator(".precheck-col").innerText()).includes("100"), "풀의 점수 칸");
  });

  await check("판정이 난 접수의 체크리스트는 볼 수만 있다", async () => {
    const made = await api.post("/api/intakes", { title: "반려된 점검" });
    await api.post(`/api/intakes/${encodeURIComponent(made.id)}/status`, { status: "rejected", note: "시험" });
    await go(`#/intakes/${encodeURIComponent(made.id)}`);
    await page.locator(".summary-bar .precheck-cell").getByRole("button", { name: "체크리스트" }).click();
    const dialog = page.locator(".precheck-dialog");
    await dialog.waitFor();
    equal(await dialog.getByRole("button", { name: "저장" }).count(), 0, "저장 단추");
    expect(await dialog.locator(".precheck-choice").first().isDisabled(), "고르기가 막혀 있어야 한다");
    await dialog.getByRole("button", { name: "닫기" }).click();
  });

  await check("설정에 사전점검 항목 · 기준 칸이 있다", async () => {
    await go("#/settings?tab=class");
    await page.locator("summary", { hasText: "과제 분류" }).first().click().catch(() => undefined);
    const box = page.locator(".intake-settings .precheck-lines");
    equal(await box.count(), 1, "항목 칸");
    expect((await box.inputValue()).split("\n").length === 10, "기본 열 줄");
    equal(await page.locator(".intake-settings input[type=number]").count(), 3, "묵힘 · 기준 둘");
  });

  console.log("\n[29] 효과 첫째 자리 · 합계 줄 · 0 은 - · 성격 칸 · 한 줄 칸 (TODO 156~160)");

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

  await check("효과는 어디서나 소수 첫째 자리 — 끝의 0 도 적는다 (156)", async () => {
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 3 });
    await go("#/projects");
    const row = page.locator(".grid tbody tr").filter({ hasText: "고강도 소재 개발" }).first();
    expect((await row.locator(".effect-col").innerText()).trim() === "3.0", "목록 3.0");
    await go(`#/projects/${seeded.projectA}`);
    expect((await page.locator(".summary-bar, .project-summary, main").first().innerText()).includes("3.0"), "상세 3.0");
    await go("#/?tab=status");
    expect((await page.locator(".home-team").innerText()).includes("3.0") ||
      (await page.locator(".home-team").innerText()).includes(".0") ||
      /\d\.\d/.test(await page.locator(".home-team").innerText()), "홈 팀 현황의 효과가 첫째 자리");
    await api.patch(`/api/projects/${seeded.projectA}`, { effect_expected: 3.5 });
  });

  await check("표마다 맨 아래 합계 줄이 선다 (157)", async () => {
    for (const [hash, selector] of [
      ["#/projects", ".project-table"],
      ["#/?tab=status", ".home-member-table"],
      ["#/?tab=status", ".home-slice-type table"],
      ["#/reports", "table.grid"],
      ["#/skills?tab=people", ".skills-table"],
      ["#/intakes?status=all", ".intake-table"],
    ]) {
      await go(hash);
      const foot = page.locator(`${selector} tfoot tr.total-row`).first();
      equal(await foot.count(), 1, `${hash} ${selector} 의 합계 줄`);
      expect((await foot.innerText()).startsWith("합계"), `${selector} 첫 칸이 합계`);
      // 합계 줄의 칸 수 = 머리 줄의 칸 수 (칸이 밀리면 합계가 엉뚱한 열 아래 선다)
      const cols = async (row) =>
        row.evaluate((tr) => [...tr.children].reduce((n, cell) => n + (cell.colSpan || 1), 0));
      equal(await cols(foot), await cols(page.locator(`${selector} thead tr`).first()), `${selector} 칸 수`);
    }
    await go("#/history");
    const month = page.locator(".month-grid tfoot tr.total-row");
    equal(await month.count(), 1, "과제 × 월 합계 줄");
    expect((await page.locator(".month-grid thead").innerText()).includes("건") === false, "머리의 N건은 아래로 옮겼다");
  });

  await check("과제목록 합계는 걸러진 줄만 더한다 — 기록 수 · 효과 (157)", async () => {
    // 목록은 연도·상태로 걸러져 있다 — 화면에 선 줄의 과제만 가져와 견준다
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
    if (expected) expect(foot.includes((Math.round(expected * 10) / 10).toFixed(1)), `효과 합계 ${expected}: ${foot}`);
    // 더할 수 없는 칸은 `-`
    expect((await page.locator(".project-table tfoot td.total-none").count()) >= 7, "더할 수 없는 칸이 - 로");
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
    equal(lines.length, (await page.locator(".project-table tbody tr").count()) + 1, "머리 + 과제 줄");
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
    expect(!cells.some((text) => /^(0|0건|0\.0)$/.test(text.trim())), "과제목록에 0 이 남았습니다");
    await go("#/reports");
    const unreported = await page.locator("table.grid tbody td").allInnerTexts();
    expect(!unreported.some((text) => text.trim() === "0건"), "보고대상에 0건이 남았습니다");
  });

  await check("과제목록에 성격 칸 — 속성 바로 옆, 없으면 - (159)", async () => {
    await api.patch(`/api/projects/${seeded.projectB}`, { nature: "현장적용" });
    await go("#/projects");
    const heads = (await page.locator(".project-table thead th").allInnerTexts()).map((t) => t.trim().split("\n")[0]);
    equal(heads.indexOf("성격"), heads.indexOf("속성") + 1, `칸 순서: ${heads.join(",")}`);
    const col = heads.indexOf("성격");
    const smart = page.locator(".project-table tbody tr").filter({ hasText: "공정 자동화" }).first();
    equal((await smart.locator("td").nth(col).innerText()).trim(), "현장적용", "스마트과제의 성격");
    const other = page.locator(".project-table tbody tr").filter({ hasText: "고강도 소재 개발" }).first();
    equal((await other.locator("td").nth(col).innerText()).trim(), "-", "다른 과제는 -");
    // 머리를 눌러 정렬 — 성격이 있는 과제가 먼저
    await page.locator(".project-table thead th", { hasText: "성격" }).locator("button").click();
    await page.waitForTimeout(600);
    expect(page.url().includes("sort=nature"), `주소: ${page.url()}`);
    expect((await page.locator(".project-table tbody tr").first().innerText()).includes("공정 자동화"), "성격 있는 과제가 맨 위");
  });

  await check("짧은 칸은 한 줄, 그룹은 말줄임 없이 (160)", async () => {
    await api.patch(`/api/projects/${seeded.projectA}`, { group: "차세대 이차전지 고강도 소재 공정 그룹" });
    for (const width of [1366, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await go("#/projects");
      const cells = page.locator(".project-table tbody td.one-line");
      const n = await cells.count();
      expect(n > 0, "한 줄 칸이 없습니다");
      for (let i = 0; i < n; i += 1) {
        const lines = await lineCount(cells.nth(i));
        expect(lines <= 1, `${width}px — ${await cells.nth(i).innerText()} 가 ${lines}줄`);
      }
      const group = page.locator(".project-table tbody td", { hasText: "차세대 이차전지 고강도 소재 공정 그룹" });
      expect(await group.evaluate((td) => td.scrollWidth <= td.clientWidth + 1 && getComputedStyle(td).textOverflow !== "ellipsis"),
        `${width}px 그룹 이름이 잘렸습니다`);
      // 표가 넘치면 표만 가로로 민다 — 화면 전체가 옆으로 밀리지 않는다
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${width}px 화면이 옆으로 넘칩니다`);
      await go("#/intakes?status=all");
      const intakeCells = page.locator(".intake-table tbody td.one-line, .intake-table tbody td.num, .intake-table tbody td.intake-id");
      const m = await intakeCells.count();
      for (let i = 0; i < m; i += 1) {
        const lines = await lineCount(intakeCells.nth(i));
        expect(lines <= 1, `접수 ${width}px — ${await intakeCells.nth(i).innerText()} 가 ${lines}줄`);
      }
    }
    await page.setViewportSize({ width: 1500, height: 900 });
    await api.patch(`/api/projects/${seeded.projectA}`, { group: "" });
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
    await page.locator("li.entry").first().getByRole("button", { name: "삭제" }).click();
    await page.waitForTimeout(700);
    await failWrites(false);
    expect((await page.locator(".toast").innerText()).includes(FAIL), "진행일지 삭제 실패 알림");
    await page.locator(".toast").getByRole("button", { name: "알림 닫기" }).click();
    // 개요 저장 — 실패해도 편집기와 쓰던 글이 남는다
    await page.locator(".card", { hasText: "과제 개요" }).getByRole("button", { name: "수정" }).first().click();
    await page.locator(".card", { hasText: "과제 개요" }).locator("textarea").fill("실패할 개요");
    await failWrites(true);
    await page.getByRole("button", { name: "저장", exact: true }).first().click();
    await page.waitForTimeout(700);
    await failWrites(false);
    expect((await page.locator(".toast").innerText()).includes(FAIL), "개요 저장 실패 알림");
    equal(await page.locator(".card", { hasText: "과제 개요" }).locator("textarea").inputValue(), "실패할 개요", "쓰던 글");
    // 뒷정리 — 버리고 닫는다
    nextDialog((d) => d.accept());
    await page.locator(".card", { hasText: "과제 개요" }).getByRole("button", { name: "취소" }).click();
  });

  await check("편집 중에 메뉴를 누르면 묻고, 머물면 글이 그대로다 (162)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card", { hasText: "과제 개요" }).getByRole("button", { name: "수정" }).first().click();
    await page.locator(".card", { hasText: "과제 개요" }).locator("textarea").fill("떠나기 시험");
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(asked.includes("저장하지 않은 내용"), `묻지 않았다: ${asked}`);
    expect(page.url().includes(`projects/${seeded.projectA}`), `떠났다: ${page.url()}`);
    equal(await page.locator(".card", { hasText: "과제 개요" }).locator("textarea").inputValue(), "떠나기 시험", "쓰던 글");
    // 떠나기로 하면 떠난다 — 그리고 다시 열면 임시 보관이 되살린다
    nextDialog((d) => d.accept());
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(page.url().includes("#/help"), `못 떠났다: ${page.url()}`);
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".card", { hasText: "과제 개요" }).getByRole("button", { name: "수정" }).first().click();
    equal(await page.locator(".card", { hasText: "과제 개요" }).locator("textarea").inputValue(), "떠나기 시험", "되살린 글");
    expect(await page.locator(".restored").count() > 0, "복구 안내");
    await page.getByRole("button", { name: "복구한 내용 버리기" }).click();
    await page.locator(".card", { hasText: "과제 개요" }).getByRole("button", { name: "취소" }).click();
    // 저장하지 않은 것이 없으면 묻지 않는다
    let again = false;
    nextDialog((d) => { again = true; d.dismiss(); });
    await page.locator("header a", { hasText: "도움말" }).click();
    await page.waitForTimeout(400);
    expect(!again && page.url().includes("#/help"), "편집이 없으면 묻지 않아야 한다");
  });

  await check("Ctrl+S 가 개요 · 접수 편집기에서도 저장한다 (162)", async () => {
    await go(`#/projects/${seeded.projectB}`);
    await page.locator(".card", { hasText: "과제 개요" }).getByRole("button", { name: "수정" }).first().click();
    const area = page.locator(".card", { hasText: "과제 개요" }).locator("textarea");
    await area.fill("## 배경\n\nCtrl+S 로 저장한 개요");
    await area.press("Control+s");
    await page.waitForTimeout(800);
    expect((await api.get(`/api/projects/${seeded.projectB}`)).body.includes("Ctrl+S 로 저장한 개요"), "개요 저장");
    const made = await api.post("/api/intakes", { title: "Ctrl+S 접수" });
    await go(`#/intakes/${encodeURIComponent(made.id)}`);
    await page.locator(".intake-body").getByRole("button", { name: "수정" }).click();
    const box = page.locator(".body-editor textarea");
    await box.fill("## 배경\n\n단축키로 저장");
    await box.press("Control+s");
    await page.waitForTimeout(800);
    expect((await api.get(`/api/intakes/${encodeURIComponent(made.id)}`)).body.includes("단축키로 저장"), "요청 내용 저장");
  });

  await check("서버에 닿지 못하면 한국어로 말하고 [다시 시도] 가 있다 (165)", async () => {
    await page.route("**/api/**", (route) => route.abort("connectionrefused"));
    for (const hash of ["#/intakes", `#/projects/${seeded.projectA}`, "#/settings"]) {
      await go(hash);
      const text = await page.locator("main").innerText();
      expect(text.includes("run.bat") && !text.includes("Failed to fetch"), `${hash}: ${text.slice(0, 120)}`);
      expect(await page.locator(".load-error").getByRole("button", { name: "다시 시도" }).count() > 0, `${hash} 다시 시도`);
    }
    await page.unroute("**/api/**");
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
    await page.getByRole("button", { name: "과제 추가" }).click();
    await page.locator(".card", { hasText: "새 과제" }).locator("input").first().fill("검사 오류 시험");
    await page.locator(".card", { hasText: "새 과제" }).getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(600);
    await page.unroute("**/api/projects");
    // 351 — 실행 오류는 화면 아래 알림 한 곳에
    const shown = (await page.locator(".toast").allInnerTexts()).join(" ");
    expect(shown.includes("입력값을 서버가 받지 못했습니다") && shown.includes("title") && !shown.includes("[object Object]"), shown.slice(0, 200));
    nextDialog((d) => d.accept());
    await page.locator(".card", { hasText: "새 과제" }).getByRole("button", { name: "취소" }).click();
  });

  await check("화면 하나가 그리다 멈춰도 메뉴가 살고 오류 기록에 남는다 (166)", async () => {
    await api.delete("/api/errors");
    await page.route("**/api/home**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"team": null}' }));
    await go("#/");
    await page.unroute("**/api/home**");
    expect(await page.locator(".render-error").count() === 1, "안전망 판");
    expect(await page.locator("header .nav a").count() >= 8, "메뉴가 살아 있다");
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

  await check("손으로 틀린 날짜를 적어도 과제가 남고, 홈 위에 알린다 (164)", async () => {
    const made = await api.post("/api/projects", { title: "날짜 틀린 과제", due_date: "2026-11-01" });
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
    expect((await api.get("/api/projects")).some((p) => p.id === made.id), "과제는 목록에 남는다");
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

  await check("Esc 로 승격 창이 닫히고, 탭 제목이 과제 · 접수 이름이다 (169)", async () => {
    const made = await api.post("/api/intakes", { title: "Esc 시험 접수" });
    await go(`#/intakes/${encodeURIComponent(made.id)}`);
    expect((await page.title()).startsWith(`${made.id} Esc 시험 접수`), `탭 제목: ${await page.title()}`);
    await page.getByRole("button", { name: /착수 · 과제로 승격/ }).click();
    await page.locator(".promote-dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    equal(await page.locator(".promote-dialog").count(), 0, "Esc 로 닫힘");
    await go(`#/projects/${seeded.projectA}`);
    expect((await page.title()).startsWith(seeded.projectA), `과제 탭 제목: ${await page.title()}`);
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

  await check("팀 코드에 한글이 든 과제에서도 쓰다 만 기록이 표시된다 (170 — v7 B-6 의 원인)", async () => {
    // 주소의 한글은 브라우저가 %ED… 로 바꿔 돌려준다 — 전에는 표시가 그 바뀐 번호로 찾아 못 찾았다
    const before = await api.get("/api/settings");
    await api.put("/api/settings", { project_code: "시험팀" });
    const made = await api.post("/api/projects", { title: "한글 코드 과제" });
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
    expect((await page.locator(".draft-waiting").allInnerTexts()).includes("작성 중이던 기록 있음"), "창 A 의 표시");
    // 홈의 "작성 중이던 글" 을 누르면 그 편집기가 열리고 글이 돌아온다
    await go("#/");
    const row = page.locator(".home-unsaved li", { hasText: "한글 코드 과제" });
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

  await check("기존 기록을 고치다 만 것도 카드에 '작성 중' 이 선다 (170)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const entry = page.locator("li.entry").first();
    await entry.getByRole("button", { name: "수정" }).click();
    await page.locator("textarea").first().click();
    await page.keyboard.type(" 고치다 만 글");
    await page.waitForTimeout(1200);
    const other = await browser.newPage();
    await other.goto(`${BASE}/#/projects/${seeded.projectA}`);
    await other.waitForTimeout(1200);
    expect((await other.locator("li.entry .draft-waiting").allInnerTexts()).includes("작성 중"), "다른 창의 카드 표시");
    await other.close({ runBeforeUnload: false });
    nextDialog((dialog) => dialog.accept());
    await page.locator(".entry-editor").getByRole("button", { name: "닫기" }).first().click();
    await page.waitForTimeout(800);
    expect(!(await api.get("/api/drafts")).items.some((item) => item.label.startsWith("진행일지 고치기")), "버리면 지운다");
  });

  pageErrors.length = errorsBefore30;

  console.log("\n[32] 다년도 과제의 단계 줄기 · 선행 과제 칸 · 스마트과제를 접수로 되돌리기 (TODO 171 · 172)");

  await check("선행 과제가 여럿이고 한 단계에 과제가 여럿이어도 줄기가 단계별로 묶여 보인다 (172)", async () => {
    const one = await api.post("/api/projects", { title: "1단계 소재 A" });
    const two = await api.post("/api/projects", { title: "1단계 소재 B" });
    const mid = await api.post("/api/projects", { title: "2단계 통합", predecessors: [one.id, two.id] });
    const last = await api.post("/api/projects", { title: "3단계 양산", predecessors: [mid.id] });
    await go(`#/projects/${mid.id}`);
    equal((await page.locator(".stage-flow-now").innerText()).trim(), "2단계", "단계 표시");
    equal(await page.locator(".stage-flow-col").count(), 3, "단계 칸 셋");
    // 한 단계에 과제가 여럿이면 그 칸 안에 위아래로 — 꺾여 다른 단계와 섞이지 않는다 (176)
    const boxes = await page.locator(".stage-flow-col").evaluateAll((cols) => cols.map((col) => col.getBoundingClientRect().top));
    equal(new Set(boxes.map(Math.round)).size, 1, "단계 칸은 한 줄에 나란히");
    equal(await page.locator(".stage-flow-col.current").count(), 1, "지금 단계 칸");
    const first = page.locator(".stage-flow-col").first();
    equal(await first.locator("a.stage-flow-item").count(), 2, "1단계에 과제 둘");
    const [upper, lower] = await first.locator("a.stage-flow-item").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
    expect(lower > upper, "같은 단계는 위아래로");
    equal((await page.locator(".stage-flow-item.here").innerText()).includes(mid.id), true, "지금 과제 강조");
    await first.locator("a.stage-flow-item").first().click();
    await page.waitForTimeout(700);
    expect(page.url().includes(`/projects/${one.id}`), `링크 이동: ${page.url()}`);
    equal((await page.locator(".stage-flow-now").innerText()).trim(), "1단계", "앞 단계에서도 줄기가 보인다");
    // 줄이 없는 과제에는 띠가 없다
    await go(`#/projects/${seeded.projectA}`);
    equal(await page.locator(".stage-flow").count(), 0, "외톨이 과제는 단계 칸 없음");
    for (const item of [last, mid, two, one]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  await check("수정 칸에서 선행 과제를 골라 칩으로 넣고 빼고 저장한다 (172)", async () => {
    const before = await api.post("/api/projects", { title: "앞 과제" });
    const after = await api.post("/api/projects", { title: "뒤 과제" });
    await go(`#/projects/${after.id}?edit=1`);
    await page.waitForTimeout(500);
    const input = page.locator('input[aria-label="선행 과제 번호"]');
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

  await check("직접 만든 스마트과제를 접수로 되돌리면 풀의 검토중 접수가 되고 그리로 간다 (171)", async () => {
    const meta = await api.get("/api/meta");
    const made = await api.post("/api/projects", { title: "자체 스마트 과제", type: meta.classified_type, body: "## 과제 개요\n\n현장 요청으로 바로 세운 과제\n" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-09-20", title: "현장 확인", body: "## 내용\n\n라인 3 확인\n" });
    await go(`#/projects/${made.id}`);
    await page.getByRole("button", { name: "접수로 되돌리기" }).click();
    await page.waitForTimeout(500);
    const panel = page.locator(".demote-panel");
    equal(await panel.count(), 1, "판이 열린다");
    expect((await panel.innerText()).includes("진행일지 1건"), "옮겨 갈 것이 보인다");
    await panel.getByRole("button", { name: "접수로 되돌리기" }).click();
    await page.waitForTimeout(1200);
    const hash = decodeURIComponent(page.url().split("#")[1] ?? "");
    expect(hash.startsWith("/intakes/"), `주소: ${hash}`);
    expect((await page.locator(".demoted-tag").innerText()).includes(made.id), "되돌림 표시");
    const intakeId = hash.slice("/intakes/".length);
    const intake = await api.get(`/api/intakes/${encodeURIComponent(intakeId)}`);
    equal(intake.status, "reviewing", "검토중");
    expect(intake.logs.some((log) => log.title === "현장 확인"), "진행일지가 검토기록으로");
    equal((await fetch(`${BASE}/api/projects/${made.id}`)).status, 404, "과제는 보관함으로");
  });

  await check("보고가 있는 과제는 되돌리지 못하고 그 까닭을 말한다 (171)", async () => {
    const meta = await api.get("/api/meta");
    const made = await api.post("/api/projects", { title: "보고한 스마트 과제", type: meta.classified_type });
    await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: "2026-09-15", audience: "팀 주간회의" });
    await go(`#/projects/${made.id}`);
    await page.getByRole("button", { name: "접수로 되돌리기" }).click();
    await page.waitForTimeout(500);
    const panel = page.locator(".demote-panel");
    expect((await panel.innerText()).includes("보고"), `사유: ${await panel.innerText()}`);
    equal(await panel.getByRole("button", { name: "접수로 되돌리기" }).count(), 0, "되돌리기 버튼 없음");
    await panel.getByRole("button", { name: "닫기" }).click();
    equal(await page.locator(".demote-panel").count(), 0, "닫힌다");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });

  console.log("\n[33] 로드맵 · 과제명 뒤 단계 띠 (TODO 174 · 175)");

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
    equal(await block.locator(".rm-label").count(), 3, "과제 셋");
    equal(await block.locator(".rm-bar").count(), 3, "막대 셋");
    // 막대에는 번호가 아니라 과제명 — 막대 안이나 바로 옆에 (177)
    const names = await block.locator(".rm-bar span, .rm-bar-label").allInnerTexts();
    for (const title of ["로드맵 1단계", "로드맵 2단계", "로드맵 3단계"]) expect(names.includes(title), `막대 이름: ${title} / ${names}`);
    // 선은 평소에 없다 — 마우스를 올린 과제의 줄만 (180)
    equal(await block.locator(".rm-links > path").count(), 0, "평소에는 선 없음");
    await block.locator(".rm-bar").nth(1).hover();
    await page.waitForTimeout(200);
    equal(await block.locator(".rm-links > path").count(), 2, "2단계에 올리면 앞 · 뒤 선 둘");
    await block.locator(".rm-bar").nth(0).hover();
    await page.waitForTimeout(200);
    equal(await block.locator(".rm-links > path").count(), 2, "1단계에 올려도 줄 전체(1→2→3)");
    equal(await block.locator(".rm-label.even").count(), 1, "2단계 줄은 바탕을 번갈아");
    equal(await block.locator(".rm-delay").count(), 1, "마감 지난 빗금");
    expect((await page.locator(".roadmap-warnings").innerText()).includes(two.id), "살펴볼 것에 늦은 과제");
    // 혼자 가는 과제는 줄기가 아니다
    equal(await page.locator('.rm-label[data-project="' + seeded.projectA + '"]').count(), 0, "외톨이 과제는 없다");
    // 막대를 누르면 그 과제로, 돌아오는 길은 로드맵
    await block.locator(".rm-bar").nth(1).click();
    await page.waitForTimeout(800);
    expect(page.url().includes(`/projects/${two.id}`), `이동: ${page.url()}`);
    equal((await page.locator("a.back").first().innerText()).includes("로드맵"), true, "← 로드맵");
    // 과제 상세의 [로드맵에서 보기]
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

  await check("한 단계에 여럿이면 이름 칸에 '← 앞 과제', 다른 갈래는 올렸을 때 흐려진다 (180)", async () => {
    const root = await api.post("/api/projects", { title: "갈래 뿌리", start_date: "2025-01-02", due_date: "2025-12-19" });
    const left = await api.post("/api/projects", { title: "갈래 왼쪽", start_date: "2026-01-05", due_date: "2026-12-18", predecessors: [root.id] });
    const right = await api.post("/api/projects", { title: "갈래 오른쪽", start_date: "2026-02-02", due_date: "2026-11-30", predecessors: [root.id] });
    await go("#/roadmap");
    await page.waitForTimeout(800);
    const block = page.locator(`.rm-lineage[data-lineage="${root.id}"]`);
    equal(await block.locator(".rm-preds").count(), 2, "← 앞 과제 둘");
    expect((await block.locator(".rm-preds").first().innerText()).includes(root.id), "앞 과제 번호");
    await block.locator(`.rm-label[data-project="${left.id}"]`).hover();
    await page.waitForTimeout(200);
    expect((await block.locator(`.rm-label[data-project="${right.id}"]`).getAttribute("class")).includes("dim"), "다른 갈래는 흐리게");
    equal(await block.locator(".rm-links > path").count(), 1, "선은 그 과제와 앞 과제 사이 하나");
    for (const item of [right, left, root]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  await check("다년도 과제의 이름 뒤에 단계 띠가 선다 — 과제목록 · 상세 · 보고대상 · 검색 (175)", async () => {
    const one = await api.post("/api/projects", { title: "띠확인 앞단계" });
    const two = await api.post("/api/projects", { title: "띠확인 뒷단계", predecessors: [one.id] });
    await go("#/projects");
    const row = page.locator("tr", { hasText: "띠확인 뒷단계" });
    equal((await row.locator(".stage-band").innerText()).trim(), "2단계", "목록");
    equal(await page.locator("tr", { hasText: "고강도 소재 개발" }).locator(".stage-band").count(), 0, "단년도 과제에는 없다");
    await go(`#/projects/${two.id}`);
    equal((await page.locator("h1 .stage-band").innerText()).trim(), "2단계", "상세 제목");
    await go("#/reports");
    equal((await page.locator("tr", { hasText: "띠확인 앞단계" }).locator(".stage-band").innerText()).trim(), "1단계", "보고대상");
    await go(`#/search?q=${encodeURIComponent("띠확인")}`);
    await page.waitForTimeout(500);
    expect((await page.locator(".result-list .stage-band").count()) >= 2, "검색");
    for (const item of [two, one]) await fetch(`${BASE}/api/projects/${item.id}/archive`, { method: "POST" });
  });

  console.log("\n[34] 연도 = 수행기간 · 신규 착수 · 효과는 끝나는 해 (TODO 181)");

  await check("다년도 과제가 다음 해에도 보이고, 효과는 끝나는 해에만 더한다 (181)", async () => {
    const year = new Date().getFullYear();
    const made = await api.post("/api/projects", {
      title: "두 해 과제", status: "in_progress", start_date: `${year}-01-05`, due_date: `${year + 1}-12-18`, effect_expected: 7,
    });
    // 올해 목록: 보이지만 효과는 흐리게(내년에 센다) · 합계에서 빠진다
    await go(`#/projects?year=${year}`);
    await page.reload(); // 연도 목록은 켤 때 읽는다 — API 로 만든 과제라 화면이 모른다(화면에서 만들면 다시 읽는다)
    await page.waitForTimeout(1000);
    const row = page.locator("tr", { hasText: "두 해 과제" });
    equal(await row.count(), 1, "올해 목록");
    equal(await row.locator(".effect.elsewhere").count(), 1, "효과는 다른 해에 센다(흐리게)");
    // 내년을 고를 수 있고, 거기에도 보인다
    const options = await page.locator('select[aria-label="연도"] option').allInnerTexts();
    expect(options.includes(`${year + 1}년`), `연도 목록: ${options}`);
    await go(`#/projects?year=${year + 1}`);
    await page.waitForTimeout(700);
    equal(await page.locator("tr", { hasText: "두 해 과제" }).locator(".effect.elsewhere").count(), 0, "내년 목록 — 효과를 센다");
    expect((await page.locator("tfoot").innerText()).includes("7.0"), "내년 합계 줄에 7.0");
    // [신규 착수만] — 내년에는 신규가 아니다
    await page.locator(".list-new-check input").check();
    await page.waitForTimeout(600);
    equal(await page.locator("tr", { hasText: "두 해 과제" }).count(), 0, "내년의 신규가 아니다");
    // 홈: 올해 신규 착수 칸, 효과 기준 안내
    await go("#/?tab=status");
    await page.waitForTimeout(900);
    const stats = await page.locator(".home-team .home-stat-label").allInnerTexts();
    expect(stats.includes("신규 착수"), `팀 현황 칸: ${stats}`);
    expect(stats.some((text) => text.includes("끝나는 해 기준")), "효과 금액 기준");
    equal(stats.filter((text) => text.includes("끝낸 과제")).length, 0, "완료 숫자는 하나");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });

  console.log("\n[35] 팀원 면담 기록 — 하기로 한 것 · 먼저 볼 사람 · 검색 제외 (TODO 182)");

  await check("면담을 남기고, 하기로 한 것을 닫고, 사람별 표에 마지막 면담이 선다 (182)", async () => {
    await go(`#/skills?tab=meetings&person=${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(800);
    const panel = page.locator(".meeting-panel");
    equal(await panel.count(), 1, "면담 칸");
    await panel.getByRole("button", { name: "면담 추가" }).click();
    const form = panel.locator(".meeting-form");
    equal(await form.locator("input").first().inputValue(), "권경락", "고른 사람이 채워진다");
    await form.locator('input[type="date"]').first().fill("2026-09-15");
    await form.getByPlaceholder(/3분기 목표 점검/).fill("시험 면담 — 목표 점검");
    await form.locator('input[aria-label="하기로 한 것 1"]').fill("교육 신청서 내기");
    await form.getByRole("button", { name: "+ 줄 추가" }).click();
    await form.locator('input[aria-label="하기로 한 것 2"]').fill("멘토 정하기");
    await form.getByRole("button", { name: "저장" }).click();
    await page.waitForTimeout(900);
    const item = panel.locator(".meeting-item", { hasText: "시험 면담" });
    equal(await item.count(), 1, "목록에 선다");
    equal(await item.locator(".meeting-followups input").count(), 2, "하기로 한 것 둘");
    // 하나 닫기
    // 저장한 뒤 다시 읽어 표시한다 — 누른 즉시가 아니라 잠시 뒤에 바뀐다
    await item.locator(".meeting-followups input").first().click();
    await page.waitForTimeout(900);
    equal(await item.locator(".meeting-followups li.done").count(), 1, "닫힌 줄");
    // 사람별 표 — 마지막 면담 · 열린 것 1
    await go(`#/skills?person=${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(800);
    const row = page.locator(".skills-table tr", { hasText: "권경락" });
    expect((await row.innerText()).includes("2026-09-15"), "마지막 면담");
    // 사람을 고르지 않으면 팀 전체의 열린 것
    await go("#/skills?tab=meetings");
    await page.waitForTimeout(800);
    expect((await page.locator(".meeting-open-list").innerText()).includes("멘토 정하기"), "팀 전체 열린 것");
    // 통합 검색에 걸리지 않는다
    await go(`#/search?q=${encodeURIComponent("시험 면담")}`);
    await page.waitForTimeout(600);
    equal(await page.locator(".result-list li", { hasText: "시험 면담" }).count(), 0, "검색 제외");
    // 지우기 — 보관함 · 이전 버전 안내
    await go(`#/skills?tab=meetings&person=${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(800);
    let asked = "";
    nextDialog((dialog) => { asked = dialog.message(); dialog.accept(); });
    await page.locator(".meeting-item", { hasText: "시험 면담" }).getByRole("button", { name: "삭제" }).click();
    await page.waitForTimeout(800);
    expect(asked.includes("보관함"), `확인 창: ${asked}`);
    equal(await page.locator(".meeting-item", { hasText: "시험 면담" }).count(), 0, "지워졌다");
  });

  console.log("\n[36] 지난해 목록의 상태 칸 · 팀원역량에서 고른 사람 풀기 (TODO 183 · 184 · 185)");

  await check("지난해를 고르면 상태 칸이 그 해의 상태 — 옆에 지금 상태 (184)", async () => {
    const year = new Date().getFullYear();
    const made = await api.post("/api/projects", {
      title: "이듬해 끝낸 과제", status: "done", start_date: `${year - 1}-01-01`, due_date: `${year}-06-30`,
      completed_at: `${year}-06-20`,
    });
    await go(`#/projects?year=${year - 1}`);
    await page.reload(); // 연도 목록은 켤 때 읽는다
    await page.waitForTimeout(1000);
    const last = page.locator("tr", { hasText: "이듬해 끝낸 과제" });
    equal(await last.locator(".status").innerText(), "진행중", "지난해에는 진행중");
    expect((await last.locator(".year-status-now").innerText()).includes(`${year}-06-20`), "옆에 지금 상태(완료일)");
    // [진행중] 으로 거른 줄의 딱지는 모두 진행중 — 숫자와 같은 기준
    await go(`#/projects?year=${year - 1}&status=in_progress`);
    await page.waitForTimeout(800);
    const badges = await page.locator("tbody .status").allInnerTexts();
    expect(badges.length > 0 && badges.every((text) => text === "진행중"), `딱지: ${badges}`);
    // 올해에는 완료, 덧붙임 없음
    await go(`#/projects?year=${year}`);
    await page.waitForTimeout(800);
    const now = page.locator("tr", { hasText: "이듬해 끝낸 과제" });
    equal(await now.locator(".status").innerText(), "완료", "올해에는 완료");
    equal(await now.locator(".year-status-now").count(), 0, "지금 상태와 같으면 덧붙이지 않는다");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });

  await check("사람은 탭 위의 사람 줄 하나에서 고르고 · 바꾸고 · 푼다, 탭은 그대로 (183 · 185 · 232 → 248 ①)", async () => {
    await go(`#/skills?tab=meetings&person=${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(800);
    const strip = page.locator(".skills-people-strip");
    equal(await strip.count(), 1, "사람 줄");
    equal((await strip.locator(".people-pill.on").innerText()).trim().startsWith("권경락"), true, "고른 사람이 켜져 있다");
    // 예전의 "보는 중" 띠 · 기록 탭의 [사람] 상자는 없다 — 고르는 자리는 하나
    equal(await page.locator(".skills-person-bar").count(), 0, "옛 띠가 없다");
    // 기준 연도 옆(화면 머리)에는 없다 — 화면 전체가 바뀐 것처럼 읽혔다 (185)
    equal(await page.locator(".home-head .skills-people-strip").count(), 0, "머리에는 없다");
    // 사람 줄은 탭 바로 아래, 면담 칸 위
    const order = await page.evaluate(() => {
      const at = (selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1;
      return { tabs: at(".skills-tabs"), strip: at(".skills-people-strip"), meeting: at(".meeting-panel") };
    });
    expect(order.tabs >= 0 && order.tabs < order.strip && order.strip < order.meeting, `칸 순서: ${JSON.stringify(order)}`);
    // [사람별] 탭으로 가도 고른 사람은 남는다 — 표에서 고른 줄, 사람 줄도 그대로
    await page.locator(".skills-tabs .view-tab", { hasText: "사람별" }).click();
    await page.waitForTimeout(600);
    equal(await page.locator(".skills-table tr.picked-row", { hasText: "권경락" }).count(), 1, "표에서 고른 줄");
    equal(await strip.locator(".people-pill.on", { hasText: "권경락" }).count(), 1, "사람별 탭에도 사람 줄");
    await page.locator(".skills-tabs .view-tab", { hasText: "면담" }).click();
    await page.waitForTimeout(600);
    // 면담 탭에서 다른 사람으로 — 탭은 면담 그대로 (248 ① — 예전엔 사람별 탭으로 돌아가야 했다)
    const other = strip.locator(".people-pill:not(.on):not(.people-pill-more)").filter({ hasNotText: "팀 전체" }).first();
    if ((await other.count()) > 0) {
      const name = (await other.innerText()).replace(/[●○]|팀장/g, "").trim();
      await other.click();
      await page.waitForTimeout(700);
      expect(page.url().includes("tab=meetings"), `면담 탭 그대로: ${page.url()}`);
      expect(page.url().includes(`person=${encodeURIComponent(name)}`), `다른 사람으로: ${page.url()} (${name})`);
      await strip.locator(".people-pill", { hasText: "권경락" }).click();
      await page.waitForTimeout(700);
    }
    // [팀 전체] 로 푼다
    await strip.getByRole("button", { name: "팀 전체" }).click();
    await page.waitForTimeout(700);
    equal(await strip.locator(".people-pill.on").innerText(), "팀 전체", "[팀 전체] 가 켜진다");
    expect(!page.url().includes("person="), `주소에서도 빠진다: ${page.url()}`);
    expect((await page.locator(".meeting-panel h2").innerText()).includes("팀 전체"), "면담 칸이 팀 전체로");
    equal(await page.locator(".skills-meet-side").count(), 0, "옆 칸의 기록도 접힌다");
    // 표에서 고르면 [기록] 탭으로 가고 사람 줄에 켜진다. [사람별] 로 돌아와 이름을 한 번 더 누르면 풀린다
    await go("#/skills?tab=people");
    await page.locator(".skills-table button", { hasText: "권경락" }).click();
    await page.waitForTimeout(700);
    expect(page.url().includes("tab=records"), `기록 탭으로: ${page.url()}`);
    equal(await strip.locator(".people-pill.on", { hasText: "권경락" }).count(), 1, "표에서 고르면 사람 줄에 켜진다");
    equal(await page.locator('.skills-records select[aria-label="사람"]').count(), 0, "기록 탭의 [사람] 상자는 없다");
    await page.locator(".skills-tabs .view-tab", { hasText: "사람별" }).click();
    await page.waitForTimeout(600);
    await page.locator(".skills-table button", { hasText: "권경락" }).click();
    await page.waitForTimeout(700);
    expect(!page.url().includes("person="), `이름을 다시 누르면 풀린다: ${page.url()}`);
    // 먼저 볼 사람 칩 — 누르면 그 사람의 면담 · 기록으로, [사람별] 로 와서 다시 누르면 풀린다
    const quiet = page.locator(".skills-quiet-chip").first();
    if ((await quiet.count()) > 0) {
      await quiet.click();
      await page.waitForTimeout(700);
      expect(/tab=(records|meetings)/.test(page.url()), `칩을 누르면 기록 · 면담 탭으로: ${page.url()}`);
      await page.locator(".skills-tabs .view-tab", { hasText: "사람별" }).click();
      await page.waitForTimeout(600);
      equal(await page.locator(".skills-quiet-chip.on").count(), 1, "고른 칩은 눌린 모양");
      await page.locator(".skills-quiet-chip.on").click();
      await page.waitForTimeout(700);
      expect(!page.url().includes("person="), `칩을 다시 누르면 풀린다: ${page.url()}`);
    }
  });

  await check("면담 탭 옆에 그 사람의 역량 기록(보기만), 기록 탭 위에 면담 한 줄 — 탭을 오가지 않는다 (248 ② ③)", async () => {
    const mine = (await api.get(`/api/activities?person=${encodeURIComponent("권경락")}`));
    const past = mine.filter((row) => !row.planned).sort((a, b) => b.date.localeCompare(a.date));
    await go(`#/skills?tab=meetings&person=${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    const side = page.locator(".skills-meet-side");
    equal(await side.count(), 1, "옆 칸");
    expect((await side.locator("h2").innerText()).includes("권경락"), "그 사람의 기록");
    equal(await side.getByRole("button", { name: /수정|삭제/ }).count(), 0, "보기만 — 고치는 단추 없음");
    if (past.length > 0) {
      expect((await side.innerText()).includes(past[0].title), `가장 최근 기록 "${past[0].title}" 이 옆 칸에`);
      equal(await side.locator(".side-activity-list li").count() <= 5 + mine.filter((row) => row.planned).length, true, "지난 것은 최근 5건까지");
    }
    // 넓은 화면에서는 면담과 나란히
    const box = await page.evaluate(() => {
      const a = document.querySelector(".meeting-panel")?.getBoundingClientRect();
      const b = document.querySelector(".skills-meet-side")?.getBoundingClientRect();
      return a && b ? { aTop: a.top, bTop: b.top, aRight: a.right, bLeft: b.left } : null;
    });
    expect(box && Math.abs(box.aTop - box.bTop) < 4 && box.aRight <= box.bLeft, `나란히: ${JSON.stringify(box)}`);
    // [기록 탭에서 모두 ▸] → 같은 사람의 기록 탭, 위에 면담 한 줄
    await side.getByRole("button", { name: /기록 탭에서 모두/ }).click();
    await page.waitForTimeout(800);
    expect(page.url().includes("tab=records") && page.url().includes("person="), `같은 사람의 기록 탭: ${page.url()}`);
    const line = page.locator(".skills-meeting-line");
    equal(await line.count(), 1, "면담 한 줄");
    await line.getByRole("button", { name: /면담 보기/ }).click();
    await page.waitForTimeout(700);
    expect(page.url().includes("tab=meetings") && page.url().includes("person="), `같은 사람의 면담: ${page.url()}`);
    // 사람을 풀면 면담 한 줄도 없다
    await go("#/skills?tab=records");
    await page.waitForTimeout(600);
    equal(await page.locator(".skills-meeting-line").count(), 0, "팀 전체면 면담 한 줄 없음");
  });

  console.log("\n[37] 단추 색은 목적별로 — 파랑 만들기 · 보라 보고 · 갈색 확정 · 빨강 삭제 · 연한 선택 (TODO 189)");

  const bgOf = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const readable = async (locator, label) => {
    await locator.scrollIntoViewIfNeeded(); await page.mouse.move(0, 0); await page.waitForTimeout(120);
    const value = await locator.evaluate((el) => __contrast(el));
    expect(value >= AA, `${label} 글자 대비 ${value} < ${AA}`);
  };

  await check("보고는 어느 화면에서나 보라, 확정은 갈색, 그 자리의 저장은 흰 단추 (189)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    const make = page.getByRole("button", { name: "보고 초안 만들기", exact: true }).first();
    equal(await bgOf(make), "rgb(70, 41, 186)", "과제 상세의 [보고 초안 만들기] 는 보라");
    await readable(make, "[보고 초안 만들기]");
    await go("#/reports");
    const row = page.locator("button.report.ghost", { hasText: "보고 초안" }).first();
    equal(await row.count(), 1, "보고대상 줄의 [보고 초안] 도 보고 갈래");
    equal(await bgOf(row), "rgb(246, 243, 254)", "줄마다는 연보라");
    await readable(row, "줄의 [보고 초안]");
    // 앞선 시험이 씨앗의 초안을 확정했을 수 있다 — 새 초안을 하나 만들어 연다
    const fresh = await api.post(`/api/projects/${seeded.projectB}/reports/draft`, { report_date: null, audience: null });
    await go(`#/projects/${seeded.projectB}?report=${fresh.id}`);
    const freeze = page.getByRole("button", { name: "보고 확정", exact: true }).first();
    equal(await bgOf(freeze), "rgb(111, 67, 30)", "[보고 확정] 은 갈색");
    await readable(freeze, "[보고 확정]");
    const save = page.locator(".report-editor button.ghost", { hasText: "저장" }).first();
    if (await save.count()) equal(await bgOf(save), "rgb(255, 255, 255)", "보고 편집기의 [저장] 은 흰 단추 그대로");
  });

  await check("착수는 갈색, 삭제는 빨간 테두리, 고른 보기는 채우지 않는다 (189)", async () => {
    const made = await api.post("/api/intakes", { title: "단추 색 확인 접수" });
    await go(`#/intakes/${made.id}`);
    const promote = page.getByRole("button", { name: "착수 · 과제로 승격" }).first();
    equal(await bgOf(promote), "rgb(111, 67, 30)", "[착수 · 과제로 승격] 은 갈색");
    await readable(promote, "[착수 · 과제로 승격]");
    const del = page.locator("button.ghost.danger").first();
    equal(await del.evaluate((el) => getComputedStyle(el).borderTopColor), "rgb(200, 0, 3)", "삭제 단추에 빨간 테두리 (251 — Nimbus danger)");
    await readable(del, "[삭제]");
    await go("#/projects");
    const active = page.locator(".view-switch button.active").first();
    expect((await bgOf(active)) !== "rgb(0, 89, 213)", "고른 [표] 가 파랑으로 채워져 있다");
    await readable(active, "고른 보기");
    const add = page.getByRole("button", { name: "과제 추가" }).first();
    equal(await bgOf(add), "rgb(0, 89, 213)", "[과제 추가] 는 파랑 그대로");
  });

  console.log("\n[38] 명부에서 떠난 사람은 팀원역량 맨 아래에 흐리게, 면담 대상에서 빠진다 (TODO 194)");

  await check("떠난 사람의 줄은 남고(딱지 · 맨 아래), 먼저 볼 사람 · 면담 상대에서는 빠진다 (194)", async () => {
    const roster = (await api.get("/api/people")).people;
    const gone = roster.find((p) => p.name !== "권경락") || roster[0];
    await api.put("/api/people", { people: roster.map((p) => (p.name === gone.name ? { ...p, left_on: "2026-09-30", left_reason: "전배" } : p)) });
    await go("#/skills?tab=people");
    await page.reload(); await page.waitForTimeout(900);
    const rows = page.locator(".skills-table tbody tr");
    const last = rows.last();
    expect((await last.innerText()).includes(gone.name), `떠난 사람이 맨 아래: ${await last.innerText()}`);
    expect(await last.evaluate((el) => el.classList.contains("left-row")), "흐린 줄");
    equal(await last.locator(".left-tag").innerText(), "전배", "사유 딱지");
    equal(await page.locator(".skills-quiet-chip", { hasText: gone.name }).count(), 0, "먼저 볼 사람에 없다");
    await go("#/skills?tab=meetings");
    await page.locator(".meeting-panel").getByRole("button", { name: "면담 추가" }).click();
    const options = await page.locator(".meeting-form datalist option").evaluateAll((els) => els.map((el) => el.value));
    expect(options.length > 0 && !options.includes(gone.name), `면담 상대 목록에 없다: ${options}`);
    await api.put("/api/people", { people: roster });
  });

  console.log("\n[39] 읽기 전용 공유 — 바깥에서는 읽기만, 서버 PC 에서는 그대로 (TODO 191 · 192)");

  await check("바깥 주소로 열면 쓰기 단추가 없고 서버가 쓰기를 막는다, 127.0.0.1 은 그대로 (191)", async () => {
    const { networkInterfaces } = await import("node:os");
    const lan = Object.values(networkInterfaces()).flat().find((n) => n && n.family === "IPv4" && !n.internal)?.address;
    expect(lan, "바깥 주소(LAN IP)를 찾지 못했다");
    const shared = await startServer(vault, PORT + 2, { host: "0.0.0.0", env: { MD_MGMT_SHARE: "1" } });
    // 바깥 = 팀원 PC 흉내(중계, 보낸 쪽 127.0.0.2). LAN IP 로 곧장 가면 서버가 주인으로 본다 (206 ㉖)
    const relay = await teammateRelay(lan, PORT + 4, PORT + 2);
    const outside = relay.url, inside = `http://127.0.0.1:${PORT + 2}`;
    try {
      // 서버가 막는다 — 쓰기 53 갈래의 대표와 민감한 읽기
      for (const [method, path] of [["POST", "/api/projects"], ["PATCH", `/api/projects/${seeded.projectA}`], ["DELETE", `/api/projects/${seeded.projectA}`],
                                    ["PUT", "/api/settings"], ["POST", "/api/reindex"], ["GET", "/api/folders"], ["GET", "/api/backup"], ["GET", "/api/settings"], ["GET", "/api/drafts"]]) {
        const r = await fetch(outside + path, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" });
        equal(r.status, 403, `${method} ${path} 가 바깥에서 막히지 않았다`);
      }
      equal((await (await fetch(outside + "/api/meetings")).json()).items.length, 0, "면담은 빈 목록");
      const metaOut = await (await fetch(outside + "/api/meta")).json();
      expect(metaOut.readonly === true && metaOut.vault === "", "바깥의 meta: readonly · 경로 없음");
      const metaIn = await (await fetch(inside + "/api/meta")).json();
      expect(metaIn.readonly === false && metaIn.vault && metaIn.share && metaIn.share.url.startsWith("http://"), "안쪽의 meta: 그대로 + 공유 주소");
      expect((await fetch(inside + "/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "안에서는 된다" }) })).status === 201, "127.0.0.1 은 쓴다");
      // 화면 — 바깥에서
      for (const [name, hash] of [["홈", "#/"], ["과제목록", "#/projects"], ["과제 상세", `#/projects/${seeded.projectA}`], ["과제접수", "#/intakes"], ["보고대상", "#/reports"], ["팀원역량", "#/skills"]]) {
        await page.goto(`${outside}/${hash}`); await page.waitForTimeout(900);
        equal(await page.locator(".readonly-band").count(), 1, `${name}: 읽기 전용 띠`);
        equal(await page.locator('nav a[href="#/settings"]').count(), 0, `${name}: 설정 메뉴 없음`);
        const visible = await page.evaluate(() => [...document.querySelectorAll("button:not([class]), button.commit, button.report, button.ghost.danger, [data-write], .attach-button, .meeting-panel")]
          .filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.innerText.trim().slice(0, 20)));
        equal(visible.length, 0, `${name}: 쓰기 단추가 보인다 — ${JSON.stringify(visible)}`);
        equal(await page.locator(".vault-path").count(), 0, `${name}: 폴더 경로 없음`);
      }
      equal(await page.locator("th", { hasText: "마지막 면담" }).count(), 0, "팀원역량에 면담 열 없음");
      await page.goto(`${outside}/#/settings`); await page.waitForTimeout(900);
      equal(await page.locator(".readonly-band").count(), 1, "설정 주소로 와도 띠");
      // 안쪽(서버 PC)에서는 그대로 — 공유 칩이 보인다
      await page.goto(`${inside}/#/projects`); await page.waitForTimeout(900);
      equal(await page.locator(".readonly-band").count(), 0, "127.0.0.1 은 읽기 전용이 아니다");
      equal(await page.locator(".share-chip").count(), 1, "주인에게 공유 칩");
      equal(await page.getByRole("button", { name: "과제 추가" }).count(), 1, "주인은 쓰기 단추가 있다");
    } finally {
      await relay.close();
      shared.server.kill();
      await page.goto(`${BASE}/#/`); await page.waitForTimeout(400);
    }
  });

  console.log("\n[40] 과제를 바꿔도 편집 상태가 안 샌다 · 읽기 전용 공유의 보고 편집기 · 복사 · 숨길 것과 보일 것 (TODO 207 · 208)");

  // 접수 없이 만든 스마트과제 — [접수로 되돌리기] 가 서는 과제. 초안 보고 하나와 엑셀 첨부를 단다.
  const shareMeta = await api.get("/api/meta");
  const shareProject = await api.post("/api/projects", {
    title: "공유 확인 과제", type: shareMeta.classified_type, body: "## 과제 개요\n\n공유 화면 확인용\n",
  });
  const shareDraft = await api.post(`/api/projects/${shareProject.id}/reports/draft`, { report_date: dayFromToday(5), audience: "팀 주간회의" });
  {
    const { execFileSync } = await import("node:child_process");
    const sheet = join(tmpdir(), `md-mgmt-ui-${Date.now()}.xlsx`);
    execFileSync(join(REPO, ".venv/bin/python"), ["-c",
      "import sys, openpyxl; wb = openpyxl.Workbook(); ws = wb.active; ws.append(['항목', '값']); ws.append(['강도', 12]); wb.save(sys.argv[1])", sheet]);
    const form = new FormData();
    form.append("file", new Blob([await readFile(sheet)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "효과 산출.xlsx");
    const uploaded = await fetch(`${BASE}/api/reports/${shareDraft.id}/attachments`, { method: "POST", body: form });
    expect(uploaded.status === 201, `엑셀 업로드 ${uploaded.status}`);
    await rm(sheet, { force: true });
  }

  await check("개요 [수정] 을 연 채 다른 과제로 가면 편집 상태가 따라오지 않는다 (207 key)", async () => {
    await go(`#/projects/${shareProject.id}`);
    const card = () => page.locator(".card").filter({ hasText: "과제 개요" });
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

  await check("읽기 전용 공유 — 초안 보고는 스냅숏이고, 복사 · [내용 보기] · [체크리스트] 는 남고, 쓰기는 숨는다 (208)", async () => {
    const { networkInterfaces } = await import("node:os");
    const lan = Object.values(networkInterfaces()).flat().find((n) => n && n.family === "IPv4" && !n.internal)?.address;
    expect(lan, "바깥 주소(LAN IP)를 찾지 못했다");
    // 풀의 ★ 를 보려면 접수가 있어야 한다. 하나는 후보로 표시해 둔다.
    const sharedIntake = await api.post("/api/intakes", { title: "공유 확인 접수", received_on: dayFromToday(-2) });
    await api.patch(`/api/intakes/${encodeURIComponent(sharedIntake.id)}`, { picked: true });
    const judged = ((await api.get("/api/intakes")).items ?? []).find((item) => !item.in_pool && item.status !== "started");
    const shared = await startServer(vault, PORT + 3, { host: "0.0.0.0", env: { MD_MGMT_SHARE: "1" } });
    // 바깥 = 팀원 PC 흉내(중계, 보낸 쪽 127.0.0.2) — LAN 주소로 열어 비보안 컨텍스트(clipboard API 없음)까지 같다
    const relay = await teammateRelay(lan, PORT + 5, PORT + 3);
    const outside = relay.url;
    const visibleIn = (root, selector) => page.locator(root).locator(selector).evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).length);
    const visibleButton = (root, name) => page.locator(root).getByRole("button", { name, exact: true }).evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).length);
    try {
      // ── 초안 보고를 연 과제 상세 ──
      await page.goto(`${outside}/#/projects/${shareProject.id}?report=${shareDraft.id}`); await page.waitForTimeout(1500);
      equal(await page.locator(".readonly-band").count(), 1, "읽기 전용 띠");
      equal(await page.locator(".report-editor").count(), 1, "보고 편집기가 열린다");
      equal(await page.locator(".report-editor textarea").count(), 0, "초안인데 본문 textarea 가 있다");
      equal(await page.locator(".report-editor .markdown.snapshot").count(), 1, "본문은 스냅숏으로");
      equal(await page.locator('.report-editor input[list="audience-options"]').count(), 0, "피보고자 입력 칸이 있다");
      for (const name of ["확정 해제", "피보고자만 저장", "지시사항 저장", "답변함", "저장", "보고 확정", "삭제", "진행 내용 지우기", "📎 파일 첨부"]) {
        equal(await visibleButton(".report-editor", name), 0, `[${name}] 가 읽기 전용에서 보인다`);
      }
      equal(await visibleButton(".report-editor", "엑셀 셀로 복사"), 1, "[엑셀 셀로 복사] 는 남는다");
      equal(await visibleButton(".report-editor", "평문 복사"), 1, "[평문 복사] 는 남는다");
      equal(await visibleButton(".report-editor .attachments", "내용 보기"), 1, "첨부 엑셀 [내용 보기] 가 보여야 한다");
      equal(await visibleIn("body", ".draft-controls"), 0, "초안 날짜 칸 · [보고 초안 만들기] 가 남아 있다");
      equal(await visibleButton("main", "접수로 되돌리기"), 0, "[접수로 되돌리기] 가 보인다");
      // Ctrl+S — 아무 일도 없어야 한다 (403 toast 가 아니라). 요청이 나갔으면 pageErrors 에 403 이 쌓인다.
      const errorsBefore = pageErrors.length;
      await page.locator(".report-editor .markdown.snapshot").click();
      await page.keyboard.press("Control+s");
      await page.waitForTimeout(500);
      equal(await page.locator(".toast, .form-error").count(), 0, "Ctrl+S 에 오류 표시가 떴다");
      equal(pageErrors.length, errorsBefore, `Ctrl+S 가 요청을 보냈다: ${JSON.stringify(pageErrors.slice(errorsBefore))}`);
      // 복사 — 비보안 컨텍스트(LAN 주소)라 clipboard API 가 없다. 영어 TypeError 가 아니라 복사되거나 한국어 안내여야 한다.
      await page.locator(".report-editor").getByRole("button", { name: "엑셀 셀로 복사", exact: true }).click();
      await page.waitForTimeout(400);
      const copyNote = (await page.locator(".report-editor .notice, .report-editor .form-error").allInnerTexts()).join(" ");
      expect(copyNote.includes("복사했습니다") || copyNote.includes("복사하지 못했습니다"), `복사 결과 문구: ${JSON.stringify(copyNote)}`);
      expect(!/TypeError|undefined|Cannot read/i.test(copyNote), `영어 오류가 그대로 보인다: ${copyNote}`);
      // AI 프롬프트 — 저장을 시도하지 않고 열리며, 설정 링크는 글자다
      await page.locator(".report-editor").getByRole("button", { name: "AI 요약 프롬프트", exact: true }).click();
      await page.waitForTimeout(1000);
      equal(await page.locator(".ai-prompt").count(), 1, "AI 프롬프트 판");
      equal(await page.locator('.ai-prompt a[href^="#/settings"]').count(), 0, "AI 프롬프트의 설정 링크");
      // [내용 보기] — GET 미리보기라 열린다
      await page.locator(".report-editor .attachments").getByRole("button", { name: "내용 보기", exact: true }).click();
      await page.waitForTimeout(1000);
      equal(await page.locator(".modal-backdrop").count(), 1, "엑셀 미리보기 창");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      // ── 확정된 보고 — 지시사항 칸도 글자로 ──
      const frozenReport = (await api.get(`/api/projects/${seeded.projectA}/reports`)).find((item) => item.frozen);
      await page.goto(`${outside}/#/projects/${seeded.projectA}?report=${frozenReport.id}`); await page.waitForTimeout(1500);
      equal(await page.locator(".report-editor").count(), 1, "확정 보고 편집기");
      equal(await page.locator(".report-editor textarea").count(), 0, "확정 보고에 지시사항 textarea 가 있다");
      equal(await visibleButton(".report-editor", "확정 해제"), 0, "[확정 해제] 가 보인다");
      // ── 표 복사 단추 (과제 목록) ──
      await page.goto(`${outside}/#/projects`); await page.waitForTimeout(1000);
      await page.locator(".copy-table").first().click();
      await page.waitForTimeout(400);
      const copyLabel = (await page.locator(".copy-table").first().innerText()).trim();
      expect(copyLabel.includes("복사됨") || copyLabel.includes("복사하지 못했습니다"), `표 복사 단추 글자: ${copyLabel}`);
      // ── 팀원역량 · 보고대상 · 접수 풀 · 접수 상세 ──
      await page.goto(`${outside}/#/skills`); await page.waitForTimeout(1000);
      equal(await page.locator('main a[href="#/settings"]').count(), 0, "팀원역량의 설정 링크");
      await page.goto(`${outside}/#/reports`); await page.waitForTimeout(1000);
      equal(await page.locator(".candidates th", { hasText: "담기" }).count(), 0, "[담기] 열");
      equal(await page.locator('.candidates input[type="checkbox"][aria-label$="담기"]').count(), 0, "[담기] 체크");
      equal(await page.getByRole("button", { name: "묶음 비우기" }).count(), 0, "[묶음 비우기]");
      await page.goto(`${outside}/#/intakes`); await page.waitForTimeout(1000);
      equal(await page.locator(".intake-table button.star").count(), 0, "풀의 ★ 토글이 있다");
      expect((await page.locator(".intake-table span.star.on").count()) >= 1, "후보 표시 ★ 는 남는다");
      await page.goto(`${outside}/#/intakes/${encodeURIComponent(sharedIntake.id)}`); await page.waitForTimeout(1000);
      equal(await visibleButton("main", "체크리스트"), 1, "[체크리스트] 는 보여야 한다");
      await page.getByRole("button", { name: "체크리스트", exact: true }).click();
      await page.waitForTimeout(400);
      equal(await page.locator(".precheck-dialog").count(), 1, "체크리스트 창");
      expect((await page.locator(".precheck-dialog").innerText()).includes("읽기 전용 공유라"), "읽기 전용 안내");
      equal(await visibleButton(".precheck-dialog", "저장"), 0, "체크리스트 [저장] 이 보인다");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      equal(await page.locator(".precheck-dialog").count(), 0, "Esc 로 닫힌다");
      if (judged) {
        await page.goto(`${outside}/#/intakes/${encodeURIComponent(judged.id)}`); await page.waitForTimeout(1000);
        equal(await visibleButton("main", "재검토 (풀로 되돌리기)"), 0, "[재검토] 가 보인다");
      }
    } finally {
      await relay.close();
      shared.server.kill();
      await page.goto(`${BASE}/#/`); await page.waitForTimeout(400);
      await fetch(`${BASE}/api/intakes/${encodeURIComponent(sharedIntake.id)}/archive`, { method: "POST" }).catch(() => undefined);
    }
  });

  await fetch(`${BASE}/api/projects/${shareProject.id}/archive`, { method: "POST" });

  console.log("\n[41] 닫으면 아무것도 바뀌지 않는다 — 편집기 안에서 먼저 서버에 쓴 것 · 보고 편집기 [닫기] (TODO 213 · 211 · 210 ⑥)");
  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  {
    const f1Project = await api.post("/api/projects", { title: "닫기 확인 과제", body: "## 과제 개요\n\n닫기 확인용\n" });
    // 이름 · 내용을 매번 다르게 — 같은 과제에 같은 파일이 있으면 서버가 있던 첨부를 돌려준다(deduplicated)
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
      equal(files.filter((item) => item.orig_name === fileName).length, 0, "첨부가 과제에 남았다");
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
      await row.getByRole("button", { name: "삭제", exact: true }).click();
      await page.waitForTimeout(300);
      expect((await row.innerText()).includes("지울 예정"), "지울 예정");
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 1, "누르자마자 지웠다");
      // [되살리기] → 원래대로, 다시 [삭제]
      await row.getByRole("button", { name: "되살리기", exact: true }).click();
      await page.waitForTimeout(200);
      equal(await editor.locator(".attachments li.pending-delete").count(), 0, "되살린 뒤에도 지울 예정");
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
      await row.getByRole("button", { name: "삭제", exact: true }).click();
      await page.waitForTimeout(200);
      await editor.locator(".editor-footer").getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(1500);
      equal((await api.get(`/api/entries/${kept.id}/attachments`)).length, 0, "[저장] 했는데 첨부가 남았다");
    });

    await check("보고 편집기 [닫기] · 다른 보고 누르기 — 고친 것이 있으면 묻고, 닫으면 주소의 ?report= 도 뗀다 (211 ④ · 210 ⑥)", async () => {
      const first = await api.post(`/api/projects/${f1Project.id}/reports/draft`, { report_date: dayFromToday(3), audience: "팀장" });
      const second = await api.post(`/api/projects/${f1Project.id}/reports/draft`, { report_date: dayFromToday(10), audience: "팀장" });
      await go(`#/projects/${f1Project.id}?report=${first.id}`);
      await page.waitForTimeout(600);
      const editor = page.locator(".report-editor");
      equal(await editor.count(), 1, "보고 편집기");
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
      // 다시 열고 고친 뒤 [닫기] → [취소] 하면 그대로, 다른 보고를 눌러도 묻는다
      await page.locator(".report-open").filter({ hasText: first.report_date }).click();
      await page.waitForTimeout(800);
      expect(page.url().includes(`report=${first.id}`), `열었는데 주소에 report 가 없다: ${page.url()}`);
      await page.locator(".report-editor textarea").first().click();
      await page.keyboard.type(" 고친 글");
      let asked = askNext(false);
      await page.locator(".report-editor").getByRole("button", { name: "닫기", exact: true }).click();
      await page.waitForTimeout(500);
      expect(asked.message?.includes("저장하지 않은 보고를 버릴까요?"), `묻는 말: ${asked.message}`);
      equal(await page.locator(".report-editor").count(), 1, "[취소] 했는데 닫혔다");
      asked = askNext(false);
      await page.locator(".report-open").filter({ hasText: second.report_date }).click();
      await page.waitForTimeout(600);
      expect(asked.message?.includes("버릴까요?"), `다른 보고를 누를 때 묻는다: ${asked.message}`);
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

    await check("접수 검토기록도 임시 보관된다 — 쓰다 만 글이 데이터 폴더에, [취소] 로 버리면 지운다 (211 ③)", async () => {
      const intake = await api.post("/api/intakes", { title: "검토기록 보관 확인", received_on: dayFromToday(-1) });
      try {
        await go(`#/intakes/${encodeURIComponent(intake.id)}`);
        await page.locator(".intake-logs").getByRole("button", { name: "기록 추가", exact: true }).click();
        await page.waitForTimeout(300);
        const editor = page.locator(".log-editor");
        await editor.locator("textarea").first().fill("인터뷰 메모 — 길게 쓰던 중");
        await page.waitForTimeout(1300);
        const key = `intake:${intake.id}--log-new`;
        expect((await api.get("/api/drafts")).items.some((item) => item.key === key), "검토기록 임시 보관");
        const asked = askNext(true);
        await editor.getByRole("button", { name: "취소", exact: true }).click();
        await page.waitForTimeout(800);
        expect(asked.message?.includes("저장하지 않은 기록을 버릴까요?"), `묻는 말: ${asked.message}`);
        expect(!(await api.get("/api/drafts")).items.some((item) => item.key === key), "버렸는데 임시 보관이 남았다");
      } finally {
        await fetch(`${BASE}/api/intakes/${encodeURIComponent(intake.id)}/archive`, { method: "POST" });
      }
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

  await check("과제목록 · 보드의 제목은 과제 주소를 가진 진짜 링크이고, Ctrl+클릭은 지금 탭을 옮기지 않는다 (210 ⑤)", async () => {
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

  await check("새 과제 폼 — 친 것이 있으면 [취소] · Esc 가 버릴지 묻고, 머물면 그대로 열려 있다 (211 ①)", async () => {
    await go("#/projects");
    await page.getByRole("button", { name: "과제 추가", exact: true }).click();
    const form = page.locator(".project-form");
    equal(await form.count(), 1, "폼이 열렸다");
    // 아무것도 안 쳤으면 묻지 않고 닫힌다
    let quiet = true;
    nextDialog((d) => { quiet = false; d.dismiss(); });
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
    expect(quiet, "빈 폼인데 물었다");
    equal(await page.locator(".project-form").count(), 0, "빈 폼은 바로 닫힌다");
    await page.getByRole("button", { name: "과제 추가", exact: true }).click();
    await page.locator(".project-form input").first().fill("버릴지 묻는 과제");
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await page.locator(".project-form").getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
    expect(asked.includes("버릴까요"), `묻지 않았다: ${asked}`);
    equal(await page.locator(".project-form").count(), 1, "머물렀는데 폼이 닫혔다");
    equal(await page.locator(".project-form input").first().inputValue(), "버릴지 묻는 과제", "쓰던 글");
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

  await check("설정 카드를 고친 채 메뉴를 누르면 묻고, 머물면 고친 값이 그대로다 (211 ②)", async () => {
    await go("#/settings");
    const cycle = page.locator('.meeting-settings input[type="number"]');
    const original = await cycle.inputValue();
    await cycle.fill(String(Number(original || "30") + 7));
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await page.locator("header .nav a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(asked.includes("저장하지 않은 내용"), `묻지 않았다: ${asked}`);
    expect(page.url().includes("#/settings"), `떠났다: ${page.url()}`);
    equal(await cycle.inputValue(), String(Number(original || "30") + 7), "고친 값");
    // 떠나기로 하면 떠난다 — 저장하지 않았으니 서버 값은 그대로
    nextDialog((d) => d.accept());
    await page.locator("header .nav a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(page.url().includes("#/help"), `못 떠났다: ${page.url()}`);
    // 손대지 않았으면 묻지 않는다 — 불러온 값과 견준다(빈 값으로 선 뒤 서버 값이 와도 "고쳤다" 가 아니다)
    await go("#/settings");
    await page.waitForTimeout(400);
    let again = false;
    nextDialog((d) => { again = true; d.dismiss(); });
    await page.locator("header .nav a", { hasText: "도움말" }).click();
    await page.waitForTimeout(500);
    expect(!again && page.url().includes("#/help"), "고친 것이 없는데 물었다");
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

  console.log("\n[44] 사람 · 면담 · 설정 입력 — 저장 전에 화면이 먼저 (TODO 214 · 216)");
  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  // 이 PC 의 날짜 (YYYY-MM-DD) — 화면의 "오늘" 과 같은 기준
  const localDay = (offsetDays = 0) => {
    const at = new Date(Date.now() + offsetDays * 86400000);
    at.setMinutes(at.getMinutes() - at.getTimezoneOffset());
    return at.toISOString().slice(0, 10);
  };

  await check("다음 면담이 면담일과 같거나 앞이면 [저장] 이 꺼지고, 면담일을 옮겨 앞서게 되면 바로 알린다 (216)", async () => {
    await go("#/skills?tab=meetings");
    await page.waitForTimeout(800);
    const panel = page.locator(".meeting-panel");
    await panel.getByRole("button", { name: "면담 추가" }).click();
    const form = panel.locator(".meeting-form");
    await form.locator("input").first().fill("권경락");
    await form.locator('input[type="date"]').first().fill("2026-09-10");
    await form.getByPlaceholder(/3분기 목표 점검/).fill("다음 면담 시험");
    const next = form.locator("input.meeting-next-date");
    equal(await next.getAttribute("min"), "2026-09-11", "다음 면담 달력의 하한");
    const save = form.getByRole("button", { name: "저장" });
    await next.fill("2026-09-10");
    expect((await form.innerText()).includes("다음 면담은 면담일 뒤여야 합니다"), "같은 날이면 칸 옆에 안내");
    expect(await save.isDisabled(), "같은 날이면 [저장] 이 꺼진다");
    await next.fill("2026-09-20");
    expect(!(await save.isDisabled()), "뒤 날이면 켜진다");
    equal(await form.locator(".meeting-next-error").count(), 0, "안내가 사라진다");
    // 다음 면담을 먼저 고른 뒤 면담일을 그 뒤로 옮기면 — 저장을 누르기 전에 안다
    await form.locator('input[type="date"]').first().fill("2026-09-25");
    equal(await form.locator(".meeting-next-error").count(), 1, "면담일을 옮기자 바로 안내");
    expect(await save.isDisabled(), "다시 꺼진다");
    // 닫기 — "버릴까요?" 는 전역 handler 가 받는다
    await form.getByRole("button", { name: "취소" }).click();
    await page.waitForTimeout(300);
    equal(await panel.locator(".meeting-form").count(), 0, "닫혔다");
  });

  await check("입력 확인으로 돌려보낸 것은 최근 오류에 서지 않고, 그 아래 한 줄로 센다 (216)", async () => {
    await api.delete("/api/errors");
    const response = await fetch(`${BASE}/api/meetings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ person: "권경락", date: "2026-09-10", summary: "거꾸로 잡은 다음 면담", next_date: "2026-09-01" }),
    });
    expect([400, 422].includes(response.status), `서버가 거절해야 한다: ${response.status}`);
    await go("#/settings?tab=check");
    const card = page.locator(".card", { hasText: "최근 오류" }).first();
    const errorText = (await card.locator(".error-list").count()) > 0 ? await card.locator(".error-list").innerText() : "";
    expect(!errorText.includes("/api/meetings"), `최근 오류에 입력 거절이 섰다: ${errorText}`);
    const line = card.locator('[data-testid="input-rejections"]');
    equal(await line.count(), 1, "입력 확인 한 줄");
    expect((await line.innerText()).includes("입력 확인으로 돌려보낸 것 1건"), `건수: ${await line.innerText()}`);
    await line.getByRole("button", { name: "보기" }).click();
    const opened = await line.innerText();
    expect(opened.includes("/api/meetings"), `무슨 동작이었는지: ${opened}`);
    expect(opened.includes("화면이 미리 막지 못한 자리"), "안내 문구");
    await api.delete("/api/errors");
  });

  await check("명부에 없는 면담 상대는 묻는다 — [취소] 면 폼에 남고, [확인] 이면 명부에 넣고 저장한다 (214 D6)", async () => {
    const before = await api.get("/api/people");
    if (before.people.length === 0) await api.post("/api/people", { name: "권경락" }); // 명부가 비면 묻지 않는다
    const stranger = "면담시험인";
    try {
      await go("#/skills?tab=meetings");
      await page.waitForTimeout(800);
      const panel = page.locator(".meeting-panel");
      await panel.getByRole("button", { name: "면담 추가" }).click();
      const form = panel.locator(".meeting-form");
      await form.locator("input").first().fill(stranger);
      await form.locator('input[type="date"]').first().fill("2026-09-15");
      await form.getByPlaceholder(/3분기 목표 점검/).fill("명부 밖 상대");
      let asked = "";
      nextDialog((d) => { asked = d.message(); d.dismiss(); });
      await form.getByRole("button", { name: "저장" }).click();
      await page.waitForTimeout(900);
      expect(asked.includes("명부에 없는 이름"), `묻지 않았다: ${asked}`);
      equal(await panel.locator(".meeting-form").count(), 1, "[취소] 면 폼에 남는다");
      expect(!(await api.get("/api/people")).people.some((p) => p.name === stranger), "명부에 들어가지 않았다");
      equal((await api.get(`/api/meetings?person=${encodeURIComponent(stranger)}`)).items.length, 0, "저장되지 않았다");
      nextDialog((d) => d.accept());
      await form.getByRole("button", { name: "저장" }).click();
      await page.waitForTimeout(1200);
      expect((await api.get("/api/people")).people.some((p) => p.name === stranger), "[확인] 이면 명부에 들어간다");
      equal((await api.get(`/api/meetings?person=${encodeURIComponent(stranger)}`)).items.length, 1, "면담이 저장됐다");
    } finally {
      for (const item of (await api.get(`/api/meetings?person=${encodeURIComponent(stranger)}`)).items ?? []) {
        await api.delete(`/api/meetings/${item.id}`);
      }
      await api.put("/api/people", { people: before.people });
    }
  });

  await check("역량 기록에 오늘 뒤의 날짜를 적으면 예정이라고 알리고 저장할 수 있다 (221 — 214 D5 되돌림)", async () => {
    await go("#/skills?tab=records");
    await page.getByRole("button", { name: "기록 추가" }).click();
    await page.waitForTimeout(400);
    const form = page.locator(".activity-form");
    await form.locator('input[placeholder^="예: 권경락, 김현우"]').fill("권경락");
    await form.locator('input[placeholder^="예: 열처리"]').fill("미래 교육");
    const day = form.locator('input[type="date"]').first();
    equal(await day.getAttribute("max"), "2100-12-31", "달력의 상한은 2100년 (예정을 받는다)");
    await day.fill(localDay(10));
    expect((await form.innerText()).includes("예정으로 저장됩니다"), "칸 옆 안내");
    expect(!(await form.getByRole("button", { name: "저장" }).isDisabled()), "[저장] 이 켜져 있다");
    // 시간은 하루 24시간 × 날수까지 (214 F14)
    await day.fill(localDay());
    await form.locator('input[type="number"]').first().fill("30");
    expect((await form.innerText()).includes("24시간"), "시간 상한 안내");
    expect(await form.getByRole("button", { name: "저장" }).isDisabled(), "시간이 넘으면 꺼진다");
    await form.getByRole("button", { name: "취소" }).click(); // "버릴까요?" 는 전역 handler 가 받는다
    await page.waitForTimeout(300);
    equal(await page.locator(".activity-form").count(), 0, "닫혔다");
  });

  await check("352 — 명부의 [넘기기] 는 과제마다 받을 사람을 고르고, 메모는 진행일지에 남는다 (214 F6 · 352)", async () => {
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
      const card = page.locator(".card", { hasText: "담당자 명부" }).first();
      const row = card.locator('tr[data-name="떠난시험인"]').first();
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
      expect((await dialog.innerText()).includes("과제 담당 2건"), `종류별로 바꾼 수: ${await dialog.innerText()}`);
      await dialog.getByRole("button", { name: "닫기" }).click();
      equal(await page.locator("[data-testid=handover-dialog]").count(), 0, "창이 닫힌다");
      equal((await api.get(`/api/projects/${one.id}`)).owners.join(), "김현우", "모두 같은 사람에게");
      equal((await api.get(`/api/projects/${two.id}`)).owners.join(), people[0], "과제마다 따로");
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

  await check("과제 번호 체계 카드는 '팀-2' 를 칸 옆에서 막고, 미리보기에 틀린 번호를 세우지 않는다 (214 D16)", async () => {
    await go("#/settings");
    const card = page.locator(".project-code-card");
    const input = card.locator('input[placeholder^="예: 소재"]');
    const original = await input.inputValue();
    await input.fill("팀-2");
    expect((await card.innerText()).includes("한글 · 영문 · 숫자만"), `규칙 안내: ${await card.innerText()}`);
    expect(await card.getByRole("button", { name: "저장" }).isDisabled(), "[저장] 이 꺼진다");
    expect(!(await card.locator(".effect-hint").innerText()).includes("팀-2"), "미리보기에 틀린 번호가 없다");
    await input.fill("12");
    expect(await card.getByRole("button", { name: "저장" }).isDisabled(), "숫자만이면 꺼진다");
    await input.fill(original);
  });

  await check("설정의 숫자 칸을 비우면 0 으로 보내지 않고 칸 옆에 '숫자를 적어 주세요' (214 F12)", async () => {
    await go("#/settings");
    const card = page.locator(".meeting-settings");
    const cycle = card.locator('input[type="number"]');
    const original = await cycle.inputValue();
    await cycle.fill("");
    expect((await card.innerText()).includes("숫자를 적어 주세요"), "빈 칸 안내");
    expect(await card.getByRole("button", { name: "저장" }).isDisabled(), "[저장] 이 꺼진다");
    await cycle.fill("1000");
    expect((await card.locator(".field-error").innerText()).includes("1~999"), "범위 안내");
    await cycle.fill(original);
  });

  console.log("\n[43] 과제 · 기록 · 접수 입력 — 화면이 먼저 막고 묻는다 (TODO 214 · 215)");
  // 앞 묶음에서 걸어 둔 "다음 확인 창 하나" 가 쓰이지 않고 남으면 이 묶음의 확인 창을 엉뚱하게 받는다 — 전역 handler(accept)로 되돌린다
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());

  await check("새 과제 폼 — 시작 > 마감 · 미래 완료일이면 [만들기] 가 꺼지고, 효과 비대상이면 금액 칸이 잠긴다 (214 D1 · D2)", async () => {
    await go("#/projects");
    await page.getByRole("button", { name: "과제 추가", exact: true }).click();
    const form = page.locator(".project-form");
    await form.locator("input").first().fill("214 날짜 시험 과제");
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
    // 효과 비대상 — 금액 칸이 잠기고 "합계에서 빠집니다", 적어 둔 값은 남는다
    const expected = form.locator('input[aria-label="기대효과 (억원/년)"]');
    await expected.fill("3");
    await form.locator("label.check-label", { hasText: "효과성 관리 비대상" }).locator("input").check();
    await page.waitForTimeout(200);
    expect(await expected.isDisabled(), "기대효과 칸이 잠기지 않았다");
    expect(await form.locator('input[aria-label="실증효과 (억원/년)"]').isDisabled(), "실증효과 칸이 잠기지 않았다");
    expect((await form.locator(".effect-locked-note").innerText()).includes("합계에서 빠집니다"), "비대상 안내");
    equal(await expected.inputValue(), "3", "잠가도 값은 남는다");
    await form.locator("label.check-label", { hasText: "효과성 관리 비대상" }).locator("input").uncheck();
    expect(!(await expected.isDisabled()), "풀면 다시 고칠 수 있다");
    // 버린다
    nextDialog((d) => d.accept());
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
    equal(await page.locator(".project-form").count(), 0, "버리면 닫힌다");
  });

  await check("같은 이름 과제는 저장 전에 묻고, [취소] 면 폼이 그대로다 (214 D11)", async () => {
    const before = (await api.get("/api/projects")).filter((row) => row.title === "고강도 소재 개발").length;
    await go("#/projects");
    await page.getByRole("button", { name: "과제 추가", exact: true }).click();
    const form = page.locator(".project-form");
    await form.locator("input").first().fill("고강도 소재 개발");
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.dismiss(); });
    await form.getByRole("button", { name: "만들기" }).click();
    await page.waitForTimeout(800);
    expect(asked.includes("같은 이름의 과제가 이미 있습니다") && asked.includes(seeded.projectA), `묻지 않았다: ${asked}`);
    equal(await page.locator(".project-form").count(), 1, "취소했는데 폼이 닫혔다");
    equal(await form.locator("input").first().inputValue(), "고강도 소재 개발", "쓰던 제목");
    equal((await api.get("/api/projects")).filter((row) => row.title === "고강도 소재 개발").length, before, "취소했는데 과제가 생겼다");
    nextDialog((d) => d.accept());
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await page.waitForTimeout(300);
  });

  await check("명부에 없는 담당자는 저장 전에 묻는다 — [취소] 면 폼으로, [확인] 이면 명부에 넣고 저장 (214 D6)", async () => {
    const roster = await api.get("/api/people");
    if (roster.people.length === 0) await api.post("/api/people", { name: "박지훈" });
    const stranger = "명부밖이름";
    let made = null;
    try {
      await go("#/projects");
      await page.getByRole("button", { name: "과제 추가", exact: true }).click();
      const form = page.locator(".project-form");
      await form.locator("input").first().fill("214 명부 확인 과제");
      await form.locator('input[list="owner-options"]').fill(stranger);
      let asked = "";
      nextDialog((d) => { asked = d.message(); d.dismiss(); });
      await form.getByRole("button", { name: "만들기" }).click();
      await page.waitForTimeout(800);
      expect(asked.includes("명부에 없는 이름") && asked.includes(stranger), `묻지 않았다: ${asked}`);
      equal(await page.locator(".project-form").count(), 1, "취소했는데 폼이 닫혔다");
      expect(!(await api.get("/api/people")).people.some((person) => person.name === stranger), "취소했는데 명부에 들어갔다");
      // 이번에는 받는다 — 명부에 넣고 저장
      nextDialog((d) => d.accept());
      await form.getByRole("button", { name: "만들기" }).click();
      await page.waitForFunction(() => /#\/projects\/[^?]+/.test(location.hash), null, { timeout: 5000 });
      await page.waitForTimeout(600);
      made = page.url().split("#/projects/")[1].split("?")[0];
      expect((await api.get("/api/people")).people.some((person) => person.name === stranger), "명부에 들어가지 않았다");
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

  await check("승격 창 — 시작 > 마감 · 쉼표 금액이면 [승격] 이 꺼지고, 판정 메모 칸이 있다 (214 F9 · U4 · D17)", async () => {
    const made = await api.post("/api/intakes", { title: "214 승격 창 시험", received_on: dayFromToday(-1) });
    try {
      await go(`#/intakes/${encodeURIComponent(made.id)}`);
      await page.getByRole("button", { name: "착수 · 과제로 승격" }).click();
      const dialog = page.locator(".promote-dialog");
      await dialog.locator(".next-id").first().waitFor({ timeout: 5000 });
      const submit = dialog.getByRole("button", { name: "승격하고 과제 열기" });
      expect(!(await submit.isDisabled()), "처음부터 꺼져 있다");
      const dates = dialog.locator('input[type="date"]');
      await dates.nth(0).fill("2026-05-01");
      await dates.nth(1).fill("2026-04-01");
      await page.waitForTimeout(200);
      expect(await submit.isDisabled(), "시작 > 마감인데 [승격] 이 켜져 있다");
      expect(await dialog.locator(".date-warn").count() >= 1, "날짜 경고");
      await dates.nth(1).fill("2026-06-30");
      await dialog.locator('input[aria-label="기대효과 (억원/년)"]').fill("1,000");
      await page.waitForTimeout(200);
      expect(await submit.isDisabled(), "쉼표 금액인데 [승격] 이 켜져 있다");
      await dialog.locator('input[aria-label="기대효과 (억원/년)"]').fill("");
      await page.waitForTimeout(200);
      expect(!(await submit.isDisabled()), "고쳤는데 꺼져 있다");
      equal(await dialog.locator("label", { hasText: "판정 메모" }).locator("textarea").count(), 1, "판정 메모 칸");
      expect((await dialog.locator("label", { hasText: "과제명" }).first().innerText()).includes("*"), "과제명 필수 표시");
      await dialog.getByRole("button", { name: "취소", exact: true }).click();
      await page.waitForTimeout(300);
      equal(await page.locator(".promote-dialog").count(), 0, "닫히지 않았다");
    } finally {
      await fetch(`${BASE}/api/intakes/${encodeURIComponent(made.id)}/archive`, { method: "POST" });
    }
  });

  await check("사전점검 — 근거만 적고 단계를 안 고른 줄이 있으면 [저장] 이 꺼진다 (214 D17)", async () => {
    const made = await api.post("/api/intakes", { title: "214 근거만 시험", received_on: dayFromToday(-1) });
    try {
      await go(`#/intakes/${encodeURIComponent(made.id)}`);
      await page.locator(".summary-bar .precheck-cell").getByRole("button", { name: "체크리스트" }).click();
      const dialog = page.locator(".precheck-dialog");
      await dialog.waitFor();
      const row = dialog.locator(".precheck-row").first();
      const save = dialog.getByRole("button", { name: "저장" });
      await row.locator(".precheck-note").fill("근거만 적음");
      await page.waitForTimeout(200);
      expect(await save.isDisabled(), "근거만 적은 줄이 있는데 [저장] 이 켜져 있다");
      equal(await row.locator(".precheck-note-error").count(), 1, "줄 안의 안내");
      await row.locator(".precheck-choice").first().click();
      await page.waitForTimeout(200);
      expect(!(await save.isDisabled()), "단계를 골랐는데 꺼져 있다");
      equal(await row.locator(".precheck-note-error").count(), 0, "안내가 남았다");
      nextDialog((d) => d.accept());
      await dialog.getByRole("button", { name: "닫기" }).click();
      await page.waitForTimeout(300);
    } finally {
      await fetch(`${BASE}/api/intakes/${encodeURIComponent(made.id)}/archive`, { method: "POST" });
    }
  });

  console.log("\n[45] 진행중 과제의 실증효과는 중간 결산으로 홈 합계에 (TODO 217)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  await check("진행중 과제에 적은 실증효과가 홈 합계에 들고, 그중 중간 결산이 따로 보인다", async () => {
    const year = String(new Date().getFullYear());
    const before = (await api.get(`/api/home?year=${year}`)).team;
    const made = await api.post("/api/projects", {
      title: `중간 결산 확인 ${Date.now()}`, status: "in_progress",
      start_date: `${year}-01-01`, due_date: `${year}-12-31`, effect_expected: 4, effect_verified: 2.5,
    });
    try {
      const after = (await api.get(`/api/home?year=${year}`)).team;
      equal(Math.round((after.effect_verified - before.effect_verified) * 100) / 100, 2.5, "실증 합계가 2.5 늘어난다");
      expect((after.effect_verified_interim ?? 0) >= 2.5, `중간 결산 금액: ${after.effect_verified_interim}`);
      await go(`#/?tab=status&year=${year}`);
      const tile = await page.locator(".home-stat.effect").innerText();
      expect(tile.includes("중간 결산"), `홈 효과 칸에 중간 결산 표시가 없다: ${tile}`);
      await go(`#/projects/${made.id}`);
      expect((await page.locator(".project-detail, .detail-columns").first().innerText()).includes("중간 결산"), "과제 상세에 중간 결산 표시");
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
      await check("수행 이력의 [삭제] — 첨부도 함께 간다고 묻고, 과제 첨부 목록에서 사라진다", async () => {
        await go(`#/projects/${made.id}`);
        let asked = "";
        page.once("dialog", async (dialog) => { asked = dialog.message(); await dialog.accept(); });
        await page.locator("li.entry", { hasText: entryTitle }).getByRole("button", { name: "삭제", exact: true }).click();
        await page.waitForTimeout(1200);
        expect(asked.includes("첨부도 함께"), `묻는 말: ${asked}`);
        equal((await filesOf()).includes(fileName), false, "첨부가 과제에 남았다");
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

  console.log("\n[47] 팀원 역량의 예정 · 홈의 다가오는 팀원 일정 (TODO 221)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  {
    const stamp = Date.now();
    const soonTitle = `다음 주 교육 ${stamp}`;
    const pastPlanTitle = `지난 예정 ${stamp}`;
    const made = [];
    try {
      await check("예정으로 적은 교육이 홈 [이번 주 할 일] 의 다가오는 팀원 일정에 보이고, 누르면 그 사람의 예정으로 간다", async () => {
        const created = await api.post("/api/activities", { person: "권경락", kind: "education", title: soonTitle, date: dayFromToday(5), place: "판교" });
        made.push(...(created.ids ?? [created.id]));
        await go("#/");
        const card = page.locator(".home-week");
        await openUpcoming(); // 3줄을 넘으면 "나머지 n건 ▾" 안에 있다 (249 ④)
        const row = card.locator(".home-upcoming li", { hasText: soonTitle });
        equal(await row.count(), 1, "다가오는 팀원 일정의 줄");
        expect((await row.locator(".left-chip").innerText()).trim() === "D-5", `남은 날 띠지: ${await row.locator(".left-chip").innerText()}`);
        const text = await row.innerText();
        expect(text.includes("권경락") && text.includes("판교") && text.includes(dayFromToday(5)), `줄 내용: ${text}`);
        await row.getByRole("link").click();
        await page.waitForTimeout(900);
        expect(page.url().includes("#/skills") && page.url().includes("when=planned"), `옮겨 간 주소: ${page.url()}`);
        const item = page.locator(".activity-list > li", { hasText: soonTitle });
        equal(await item.count(), 1, "팀원역량의 예정 목록에 그 기록");
        expect(page.url().includes("tab=records"), `기록 탭으로: ${page.url()}`);
        // 예정은 [기록] 탭 위의 예정 묶음에, 남은 날 띠지와 함께 (TODO 232 ⑥)
        equal(await page.locator(".activity-planned-section li", { hasText: soonTitle }).count(), 1, "예정 묶음에");
        equal((await item.locator(".left-chip").innerText()).trim(), "D-5", "남은 날 띠지");
      });
      await check("예정은 사람별 건수에 들지 않고 '+예정 N' 으로 따로 보인다", async () => {
        const summary = await api.get(`/api/activities/summary?year=${dayFromToday(5).slice(0, 4)}`);
        const person = summary.people.find((item) => item.name === "권경락");
        expect((person?.planned ?? 0) >= 1, `예정 수: ${person?.planned}`);
        await go("#/skills?tab=people");
        const cell = page.locator(".skills-table tr", { hasText: "권경락" }).first();
        expect((await cell.innerText()).includes("+예정"), `표의 줄: ${await cell.innerText()}`);
      });
      await check("예정으로 적고 날짜가 지났는데 손대지 않았으면 홈에 '지난 예정 확인' 으로 선다", async () => {
        // 예정으로 적은 것처럼 — 만든 날 · 고친 날을 그 일정보다 앞으로 둔 파일을 직접 만든다 (서버 시계를 옮기지 않고)
        const created = await api.post("/api/activities", { person: "권경락", kind: "seminar", title: pastPlanTitle, date: dayFromToday(-3) });
        made.push(...(created.ids ?? [created.id]));
        const id = (created.ids ?? [created.id])[0];
        const listed = await api.get(`/api/activities?person=${encodeURIComponent("권경락")}`);
        expect(listed.some((item) => item.id === id), "만든 기록");
        const folder = join(vault, "people", "권경락", "activities");
        let file = null;
        for (const name of await readdir(folder)) {
          if ((await readFile(join(folder, name), "utf-8")).includes(pastPlanTitle)) file = name;
        }
        expect(file, "그 기록의 파일");
        const path = join(folder, file);
        const before = dayFromToday(-10);
        const text = (await readFile(path, "utf-8")).replace(/created_at: .*/, `created_at: '${before}T09:00:00+09:00'`).replace(/updated_at: .*/, `updated_at: '${before}T09:00:00+09:00'`);
        await writeFile(path, text, "utf-8");
        await api.post("/api/reindex", {});
        await go("#/");
        const row = page.locator(".home-week .home-missed li", { hasText: pastPlanTitle });
        equal(await row.count(), 1, "지난 예정 확인 줄");
      });
    } finally {
      for (const id of made) await fetch(`${BASE}/api/activities/${id}`, { method: "DELETE" });
    }
  }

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
    const source = await api.post("/api/projects", { title: `그림 원래 과제 ${Date.now()}` });
    const old = await api.post(`/api/projects/${source.id}/entries`, { date: dayFromToday(-3), title: "그림 있는 기록" });
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(png, "base64")], { type: "image/png" }), "측정사진.png");
    const uploaded = await (await fetch(`${BASE}/api/entries/${old.id}/attachments`, { method: "POST", body: form })).json();
    const dir = (await api.get(`/api/projects/${source.id}`)).dir_name;
    const localSrc = `${BASE}/files/${encodeURIComponent(dir)}/${uploaded.rel_path.split("/").map(encodeURIComponent).join("/")}`;
    const target = await api.post("/api/projects", { title: `그림 붙일 과제 ${Date.now()}` });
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

  console.log("\n[50] 다가오는 팀원 일정의 남은 날 — 오늘 · 진행 중 띠지 (TODO 226)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  {
    const stamp = Date.now();
    const made = [];
    try {
      await check("오늘 시작하는 일정은 '오늘', 어제 시작해 진행 중인 여러 날 일정은 '진행 중' 띠지로 선다", async () => {
        for (const body of [
          { title: `오늘 교육 ${stamp}`, date: dayFromToday(0) },
          { title: `진행 중 교육 ${stamp}`, date: dayFromToday(-1), end_date: dayFromToday(1) },
          { title: `내일 교육 ${stamp}`, date: dayFromToday(1) },
        ]) {
          const created = await api.post("/api/activities", { person: "권경락", kind: "education", ...body });
          made.push(...(created.ids ?? [created.id]));
        }
        await go("#/");
        await openUpcoming(); // 앞선 시험이 넣은 예정과 합쳐 3줄을 넘는다 (249 ④)
        const chip = async (title) => (await page.locator(".home-upcoming li", { hasText: title }).locator(".left-chip").innerText()).trim();
        equal(await chip(`오늘 교육 ${stamp}`), "오늘", "오늘 띠지");
        equal(await chip(`진행 중 교육 ${stamp}`), "진행 중", "진행 중 띠지");
        equal(await chip(`내일 교육 ${stamp}`), "D-1", "내일은 D-1");
        expect(await page.locator(".home-upcoming li", { hasText: `오늘 교육 ${stamp}` }).locator(".left-chip.left-now").count() === 1, "오늘은 강조 띠지");
        // 388 — 진행 중인 것도 "예정만" 으로 건너가고, 예정만이 진행 중 · 오늘까지 보여 그 기록이 예정 묶음에 있다(띠지 "진행 중")
        await page.locator(".home-upcoming li", { hasText: `진행 중 교육 ${stamp}` }).getByRole("link").click();
        await page.waitForTimeout(900);
        expect(page.url().includes("when=planned"), `진행 중 링크: ${page.url()}`);
        const ongoingRow = page.locator(".activity-planned", { hasText: `진행 중 교육 ${stamp}` });
        equal(await ongoingRow.count(), 1, "옮겨 간 목록의 예정 묶음에 그 기록");
        equal((await ongoingRow.locator(".left-chip").innerText()).trim(), "진행 중", "목록에서도 진행 중 띠지");
      });
    } finally {
      for (const id of made) await fetch(`${BASE}/api/activities/${id}`, { method: "DELETE" });
    }
  }

  console.log("\n[51] 팀원역량 기록 목록 — 달 머리줄 · 더 보기 (TODO 227)");
  {
    const stamp = Date.now();
    const made = [];
    try {
      await check("행사가 많으면 처음엔 20건만 · 달 머리줄 · [더 보기] 로 20건씩 · 조건을 바꾸면 다시 처음부터", async () => {
        // 한 사람 이름으로 행사 25건 — 하루씩 앞으로(지난 기록), 두 달에 걸치게
        const person = `목록시험${stamp % 1000}`;
        for (let i = 0; i < 25; i += 1) {
          const created = await api.post("/api/activities", { person, kind: "seminar", title: `목록 시험 행사 ${i + 1}`, date: dayFromToday(-1 - i * 2) });
          made.push(...(created.ids ?? [created.id]));
        }
        await go(`#/skills?tab=records&person=${encodeURIComponent(person)}&year=all`);
        await page.waitForTimeout(800);
        const events = () => page.locator(".activity-list > li:not(.activity-month)");
        equal(await events().count(), 20, "처음 세우는 행사");
        expect(await page.locator(".activity-list > li.activity-month").count() >= 2, "달 머리줄이 둘 이상");
        const more = page.getByRole("button", { name: /더 보기 — 남은 활동 5건/ });
        equal(await more.count(), 1, "[더 보기 — 남은 활동 5건]");
        await more.click();
        await page.waitForTimeout(300);
        equal(await events().count(), 25, "더 보기 뒤 전부");
        equal(await page.getByRole("button", { name: /더 보기/ }).count(), 0, "다 보이면 [더 보기] 가 사라진다");
        // 조건을 바꾸면 다시 처음부터 — 찾기 글을 넣었다 지운다
        const search = page.locator('input[aria-label="역량 이력 찾기"]');
        await search.fill("목록 시험");
        await page.waitForTimeout(700);
        equal(await events().count(), 20, "조건을 바꾸면 다시 20건");
      });
    } finally {
      for (const id of made) await fetch(`${BASE}/api/activities/${id}`, { method: "DELETE" });
    }
  }

  console.log("\n[52] 홈 — 연도별 추이 모든 해 · 스마트과제 묶음 · 그룹 예시 · 지난 예정 [다녀옴] · [안 감] (TODO 228 ~ 231)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  {
    const stamp = Date.now();
    const thisYear = Number(dayFromToday(0).slice(0, 4));
    const projects = [];
    const acts = [];
    try {
      await check("연도별 추이 — 지난해 회색 · 올해 파랑 · 내년 이후 초록, 미래 해도 선다 (228)", async () => {
        projects.push(await api.post("/api/projects", { title: `내년까지 과제 ${stamp}`, status: "in_progress", start_date: `${thisYear}-01-05`, due_date: `${thisYear + 1}-06-30` }));
        projects.push(await api.post("/api/projects", { title: `내후년 과제 ${stamp}`, status: "planned", start_date: `${thisYear + 2}-02-01`, due_date: `${thisYear + 2}-11-30` }));
        await go("#/?tab=status");
        const bars = page.locator(".home-compare a.bar-col");
        const labels = await bars.locator(".bar-label").allInnerTexts();
        expect(labels.includes(String(thisYear + 1)) && labels.includes(String(thisYear + 2)), `미래 해: ${labels.join(", ")}`);
        equal(await page.locator(".home-compare a.bar-col.when-current").count(), 1, "올해 막대");
        expect(await page.locator(".home-compare a.bar-col.when-future").count() >= 2, "미래 막대(초록)");
        const future = page.locator(".home-compare a.bar-col.when-future", { hasText: String(thisYear + 2) });
        await future.click();
        await page.waitForTimeout(900);
        expect(page.url().includes(`year=${thisYear + 2}`), `누르면 그 해 목록: ${page.url()}`);
        expect((await page.locator(".project-list").innerText()).includes(`내후년 과제 ${stamp}`), "미래 해 목록에 그 과제");
      });
      await check("성격별 · 분류별은 '스마트과제' 묶음 안에 — 기준 건수와 합이 다르다는 안내 (229) · 그룹별 예시 (230)", async () => {
        projects.push(await api.post("/api/projects", { title: `스마트 과제 ${stamp}`, type: "smart", status: "in_progress", start_date: `${thisYear}-02-01` }));
        await go("#/?tab=status");
        const smart = page.locator(".home-smart");
        equal(await smart.count(), 1, "스마트과제 묶음");
        const text = await smart.innerText();
        expect(text.includes("스마트과제") && text.includes("건 기준") && text.includes("팀 과제 수와 다릅니다"), `묶음 머리: ${text.slice(0, 200)}`);
        equal(await smart.locator(".home-slice-nature, .home-slice-category").count() >= 1, true, "성격별 · 분류별 표가 묶음 안에");
        expect((await page.locator(".home-slice-group .slice-example").innerText()).includes("지시"), "그룹별 예시 줄");
      });
      await check("지난 예정 — [다녀옴] 이면 홈에서 내려가고 기록은 남고, [안 감 — 지우기] 면 보관함으로 (231)", async () => {
        const folder = join(vault, "people", "권경락", "activities");
        for (const title of [`다녀온 예정 ${stamp}`, `안 간 예정 ${stamp}`]) {
          const created = await api.post("/api/activities", { person: "권경락", kind: "seminar", title, date: dayFromToday(-3) });
          acts.push(...(created.ids ?? [created.id]));
          for (const name of await readdir(folder)) {
            const path = join(folder, name);
            const body = await readFile(path, "utf-8");
            if (!body.includes(title)) continue;
            const before = dayFromToday(-10);
            await writeFile(path, body.replace(/created_at: .*/, `created_at: '${before}T09:00:00+09:00'`).replace(/updated_at: .*/, `updated_at: '${before}T09:00:00+09:00'`), "utf-8");
          }
        }
        await api.post("/api/reindex", {});
        await go("#/");
        const row = (title) => page.locator(".home-missed li", { hasText: title });
        equal(await row(`다녀온 예정 ${stamp}`).count(), 1, "지난 예정 확인 줄");
        await row(`다녀온 예정 ${stamp}`).getByRole("button", { name: "다녀옴" }).click();
        await page.waitForTimeout(900);
        equal(await row(`다녀온 예정 ${stamp}`).count(), 0, "[다녀옴] 뒤 홈에서 내려간다");
        const listed = await api.get(`/api/activities?person=${encodeURIComponent("권경락")}`);
        expect(listed.some((item) => item.title === `다녀온 예정 ${stamp}`), "기록은 팀원역량에 이력으로 남는다");
        await row(`안 간 예정 ${stamp}`).getByRole("button", { name: "안 감 — 지우기" }).click();
        await page.waitForTimeout(900);
        equal(await row(`안 간 예정 ${stamp}`).count(), 0, "[안 감] 뒤 홈에서 내려간다");
        const after = await api.get(`/api/activities?person=${encodeURIComponent("권경락")}`);
        expect(!after.some((item) => item.title === `안 간 예정 ${stamp}`), "안 간 기록은 지워진다(보관함)");
        expect((await api.get("/api/trash")).some((item) => item.label.includes(`안 간 예정 ${stamp}`)), "삭제 보관함에");
      });
    } finally {
      for (const id of acts) await fetch(`${BASE}/api/activities/${id}`, { method: "DELETE" });
      for (const made of projects) if (made?.id) await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
    }
  }

  console.log("\n[53] 홈 · 팀원역량 탭 · 빈 열 숨김 · 설명 접기 · 예정과 지난 기록 · [삭제]는 수정 칸 안 (TODO 232)");
  page.removeAllListeners("dialog");
  page.on("dialog", (dialog) => dialog.accept());
  {
    const stamp = Date.now();
    const made = [];
    try {
      await check("홈은 [할 일] 이 기본 · [팀 현황] 은 주소에 남고 ← 홈 으로 돌아오면 그 탭 (232 ①)", async () => {
        await go("#/");
        equal(await page.locator(".home-tabs [role=tab]").count(), 2, "탭 둘");
        equal((await page.locator(".home-tabs [aria-selected=true]").innerText()).trim(), "할 일", "기본은 [할 일]");
        equal(await page.locator(".home-week").count(), 1, "[할 일] 에 이번 주 할 일");
        equal(await page.locator(".home-team, .home-members").count(), 0, "[할 일] 에는 표가 없다");
        equal(await page.locator(".home-period").count(), 0, "[할 일] 에는 반기 · 분기 칸이 없다");
        await page.locator(".home-tabs [role=tab]", { hasText: "팀 현황" }).click();
        await page.waitForTimeout(700);
        expect(page.url().includes("tab=status"), `주소에 탭: ${page.url()}`);
        equal(await page.locator(".home-week").count(), 0, "[팀 현황] 에는 할 일이 없다");
        equal(await page.locator(".home-period").count(), 1, "[팀 현황] 에 반기 · 분기 칸");
        await page.locator(".home-team a.home-stat").first().click();
        await page.waitForTimeout(900);
        await page.locator(".project-list a.back, a.back").first().click();
        await page.waitForTimeout(900);
        expect(page.url().includes("tab=status"), `← 홈 이 보던 탭으로: ${page.url()}`);
        equal(await page.locator(".home-team").count(), 1, "[팀 현황] 이 다시 선다");
        // 키보드 — ← → 로 탭을 옮긴다
        await page.locator(".home-tabs [aria-selected=true]").focus();
        await page.keyboard.press("ArrowLeft");
        await page.waitForTimeout(500);
        equal((await page.locator(".home-tabs [aria-selected=true]").innerText()).trim(), "할 일", "← 로 [할 일]");
      });
      await check("모든 줄이 빈 열은 숨기고 표 아래에 밝힌다 — 줄 안의 빈 칸은 그대로 - (232 ③)", async () => {
        await go("#/?tab=status");
        const card = page.locator(".home-slice-type");
        const heads = await card.locator("thead th").allInnerTexts();
        const note = card.locator(".hidden-cols");
        // 이 시험 자료에 쓰지 않은 상태가 있으면 그 열은 숨는다 — 어느 쪽이든 머리와 안내가 맞아야 한다
        if ((await note.count()) > 0) {
          const text = await note.innerText();
          const hidden = text.replace(/^숨긴 열:\s*/, "").split(" — ")[0].split(" · ").map((item) => item.trim());
          expect(hidden.every((name) => !heads.some((head) => head.startsWith(name))), `숨긴 열이 머리에 남았다: ${hidden} / ${heads}`);
          expect(text.includes("[표 복사]에는 들어갑니다"), `복사 안내: ${text}`);
        }
        expect(heads.some((head) => head.startsWith("과제")), "과제 열은 늘");
      });
      await check("설명은 첫 문장만 — [설명 ▾] 로 펼치고, 펼친 것은 다시 열어도 그대로 (232 ④)", async () => {
        await go("#/?tab=status");
        const explain = page.locator('[data-explain="home-members"]');
        equal(await explain.count(), 1, "팀원별 설명");
        expect((await explain.innerText()).includes("담당 중복 포함"), "경고 첫 문장은 늘 보인다");
        expect(!(await explain.innerText()).includes("효과 금액도 마찬가지로"), "나머지는 접혀 있다");
        await explain.locator(".explain-toggle").click();
        await page.waitForTimeout(300);
        expect((await explain.innerText()).includes("효과 금액도 마찬가지로"), "펼치면 보인다");
        equal(await explain.locator(".explain-toggle").getAttribute("aria-expanded"), "true", "aria-expanded");
        await page.reload();
        await page.waitForTimeout(900);
        expect((await page.locator('[data-explain="home-members"]').innerText()).includes("효과 금액도 마찬가지로"), "다시 열어도 펼친 채로");
        await page.locator('[data-explain="home-members"] .explain-toggle').click();
      });
      await check("0 인 숫자 칸은 흐리게 — 자리는 그대로 (232 B)", async () => {
        await go("#/");
        const zero = page.locator(".home-week .home-stat.zero-stat");
        const all = await page.locator(".home-week .home-stat").count();
        expect(all >= 4, `숫자 칸 수: ${all}`);
        for (let i = 0; i < (await zero.count()); i += 1) {
          expect((await zero.nth(i).locator("strong").innerText()).startsWith("0"), "흐린 칸은 0 이다");
        }
      });
      await check("팀원역량 — [사람별] · [기록] · [면담] 탭, 예정은 위에 가까운 것부터 · 지난 기록은 최근 것부터 (232 ② ⑥)", async () => {
        const person = `탭시험${stamp % 1000}`;
        for (const [title, offset] of [[`먼 예정 ${stamp}`, 20], [`가까운 예정 ${stamp}`, 3], [`옛 기록 ${stamp}`, -20], [`최근 기록 ${stamp}`, -2]]) {
          const created = await api.post("/api/activities", { person, kind: "education", title, date: dayFromToday(offset), host: "시험 주관" });
          made.push(...(created.ids ?? [created.id]));
        }
        await go("#/skills?tab=people");
        const tabs = await page.locator(".skills-tabs [role=tab]").allInnerTexts();
        equal(tabs.map((text) => text.trim()).join(" "), "팀역량 사람별 면담 기록 연말카드", "탭 다섯 — 큰 것부터 디테일, 마무리 (303)");
        equal(await page.locator(".activity-list").count(), 0, "[사람별] 에는 기록 목록이 없다");
        equal(await page.locator(".meeting-panel").count(), 0, "[사람별] 에는 면담이 없다");
        await go(`#/skills?tab=records&person=${encodeURIComponent(person)}&year=all`);
        await page.waitForTimeout(800);
        const planned = await page.locator(".activity-planned-section .activity-title").allInnerTexts();
        equal(planned.join(" | "), `가까운 예정 ${stamp} | 먼 예정 ${stamp}`, "예정은 가까운 것부터");
        const past = await page.locator(".activity-past-section .activity-title").allInnerTexts();
        equal(past.join(" | "), `최근 기록 ${stamp} | 옛 기록 ${stamp}`, "지난 기록은 최근 것부터");
        const sectionTops = await page.evaluate(() => [".activity-planned-section", ".activity-past-section"].map((s) => document.querySelector(s).getBoundingClientRect().top));
        expect(sectionTops[0] < sectionTops[1], "예정이 위");
        equal((await page.locator(".activity-planned-section li", { hasText: `가까운 예정 ${stamp}` }).locator(".left-chip").innerText()).trim(), "D-3", "남은 날 띠지");
        // 한 줄 — 주관이 제목 줄 안에
        expect((await page.locator(".activity-past-section li", { hasText: `최근 기록 ${stamp}` }).locator(".activity-head").innerText()).includes("시험 주관"), "주관이 제목 줄에");
        // 옛 주소(탭 없이 예정만) 는 [기록] 으로
        await go(`#/skills?when=planned&person=${encodeURIComponent(person)}&year=all`);
        await page.waitForTimeout(700);
        equal((await page.locator(".skills-tabs [aria-selected=true]").innerText()).trim(), "기록", "조건만 실린 주소는 [기록]");
      });
      await check("기록 줄에는 [수정]만 — [삭제]는 수정 칸 안에 있고 보관함으로 간다 (232 ⑤)", async () => {
        const person = `탭시험${stamp % 1000}`;
        await go(`#/skills?tab=records&person=${encodeURIComponent(person)}&year=all`);
        await page.waitForTimeout(800);
        const row = page.locator(".activity-list > li", { hasText: `옛 기록 ${stamp}` });
        equal(await row.locator(".activity-head").getByRole("button", { name: "삭제" }).count(), 0, "줄에는 [삭제]가 없다");
        equal(await page.locator(".skills-records .activity-head button.danger").count(), 0, "빨간 단추가 줄에 없다");
        await row.getByRole("button", { name: "수정" }).click();
        await page.waitForTimeout(500);
        const remove = row.locator(".activity-form").getByRole("button", { name: "삭제" });
        equal(await remove.count(), 1, "수정 칸 안의 [삭제]");
        await remove.click();
        await page.waitForTimeout(900);
        equal(await page.locator(".activity-list > li", { hasText: `옛 기록 ${stamp}` }).count(), 0, "목록에서 사라진다");
        expect((await api.get("/api/trash")).some((item) => item.label.includes(`옛 기록 ${stamp}`)), "삭제 보관함에");
      });
    } finally {
      for (const id of made) await fetch(`${BASE}/api/activities/${id}`, { method: "DELETE" });
    }
  }

  console.log("\n[54] 팀원 PC — 등록한 IP 로 알아보고 담당 과제의 진행일지 · 개요만 고친다 (TODO 233)");
  {
    const { networkInterfaces } = await import("node:os");
    const lan = Object.values(networkInterfaces()).flat().find((n) => n && n.family === "IPv4" && !n.internal)?.address;
    const teamVault = await mkdtemp(join(tmpdir(), "md-mgmt-team-"));
    const shared = await startServer(teamVault, PORT + 6, { host: "0.0.0.0", env: { MD_MGMT_SHARE: "1" } });
    // 팀원 PC 흉내 — 보낸 쪽 127.0.0.2 를 명부에 그 사람의 IP 로 적는다
    const relay = await teammateRelay(lan, PORT + 7, PORT + 6);
    const inside = `http://127.0.0.1:${PORT + 6}`, outside = relay.url;
    const call = async (method, path, body) => {
      const r = await fetch(inside + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      return r.status === 204 ? null : r.json();
    };
    const member = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    member.on("dialog", (dialog) => dialog.accept());
    try {
      await call("PUT", "/api/people", { people: [{ name: "가팀원", ips: ["127.0.0.2"] }, { name: "나팀원" }] });
      const mine = await call("POST", "/api/projects", { title: "가팀원 담당 과제", owners: ["가팀원"], status: "in_progress" });
      const theirs = await call("POST", "/api/projects", { title: "나팀원 담당 과제", owners: ["나팀원"], status: "in_progress" });
      await call("POST", `/api/projects/${mine.id}/entries`, { title: "팀장이 쓴 기록", body: "팀장 본문", author: "팀장" });
      await call("POST", "/api/meetings", { person: "가팀원", date: "2026-09-15", summary: "가팀원 면담", followups: [{ text: "교육 신청", done: null }] });
      await call("POST", "/api/meetings", { person: "나팀원", date: "2026-09-16", summary: "나팀원 면담" });

      await check("등록한 IP 의 화면은 그 사람으로 — 머리 띠에 이름과 담당 과제 수 (233)", async () => {
        await member.goto(`${outside}/#/`); await member.waitForTimeout(1200);
        const band = await member.locator(".member-band").innerText();
        expect(band.includes("가팀원") && band.includes("1건"), `머리 띠: ${band}`);
      });
      await check("담당 과제에서는 [기록 추가] · 개요 [수정] · [파일 첨부], 팀장 단추와 남이 쓴 기록의 [수정] · [삭제] 는 없다 (233 ② ③)", async () => {
        await member.goto(`${outside}/#/projects/${mine.id}`); await member.waitForTimeout(1200);
        const visible = async (name) => member.getByRole("button", { name, exact: true }).filter({ visible: true }).count();
        equal(await visible("기록 추가"), 1, "[기록 추가]");
        expect(await visible("수정") >= 1, "개요 [수정]");
        for (const name of ["과제 정보 수정", "이 과제로 새 과제", "이전 버전", "삭제"]) equal(await visible(name), 0, `팀장 단추 ${name}`);
        const ownerEntry = member.locator("li.entry", { hasText: "팀장이 쓴 기록" });
        equal(await ownerEntry.getByRole("button", { name: "수정", exact: true }).filter({ visible: true }).count(), 0, "남이 쓴 기록의 [수정]");
        equal(await ownerEntry.getByRole("button", { name: "이어쓰기" }).filter({ visible: true }).count(), 1, "남이 쓴 기록도 [이어쓰기]");
      });
      await check("팀원이 쓴 기록의 작성자는 그 사람 · 자기 기록은 [수정] 이 선다 (233 R9)", async () => {
        await member.getByRole("button", { name: "기록 추가" }).click();
        await member.waitForTimeout(500);
        await member.locator(".entry-editor label", { hasText: "제목" }).locator("input").fill("팀원이 쓴 기록");
        await member.locator(".entry-editor").getByRole("button", { name: "저장", exact: true }).click();
        await member.waitForTimeout(1200);
        const entries = await call("GET", `/api/projects/${mine.id}/entries`);
        const made = entries.find((item) => item.title === "팀원이 쓴 기록");
        expect(made && made.author === "가팀원", `팀원이 쓴 기록: ${JSON.stringify(entries.map((item) => [item.title, item.author]))}`);
        const row = member.locator("li.entry", { hasText: made.title });
        equal(await row.getByRole("button", { name: "수정", exact: true }).filter({ visible: true }).count(), 1, "자기 기록의 [수정]");
      });
      await check("담당이 아닌 과제는 보기만 · 상태 같은 칸은 서버가 막는다 (233 ②)", async () => {
        await member.goto(`${outside}/#/projects/${theirs.id}`); await member.waitForTimeout(1200);
        equal(await member.getByRole("button", { name: "기록 추가" }).filter({ visible: true }).count(), 0, "남의 과제의 [기록 추가]");
        const r = await member.evaluate(async (id) => (await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "done" }) })).status, mine.id);
        equal(r, 403, "담당 과제라도 상태는 팀장");
      });
      await check("본인 면담은 [면담] 탭에서 보기만 — 다른 사람 면담은 없다 (233 ⑤)", async () => {
        await member.goto(`${outside}/#/skills?tab=meetings`); await member.waitForTimeout(1200);
        const items = await member.locator(".meeting-item").allInnerTexts();
        equal(items.length, 1, "면담 한 건");
        expect(items[0].includes("가팀원 면담"), `자기 면담: ${items[0]}`);
        equal(await member.getByRole("button", { name: "면담 추가" }).filter({ visible: true }).count(), 0, "[면담 추가] 없음");
      });
      await check("팀장 홈에 '팀원이 고친 것' · 설정 명부에 오늘 접속한 주소 (233 ⑥)", async () => {
        const owner = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await owner.goto(`${inside}/#/`); await owner.waitForTimeout(1200);
          const edits = await owner.locator(".home-edits").innerText();
          expect(edits.includes("가팀원") && edits.includes("진행일지 추가") && edits.includes("가팀원 담당 과제"), `팀원이 고친 것: ${edits}`);
          await owner.goto(`${inside}/#/settings`); await owner.waitForTimeout(1200);
          const visitors = await owner.locator(".visitor-list").innerText();
          expect(visitors.includes("127.0.0.2") && visitors.includes("가팀원"), `오늘 접속한 주소: ${visitors}`);
        } finally {
          await owner.close();
        }
      });
      await check("팀원은 [담당과 역할]에서 자기 줄만 적는다 — 남의 줄 단추 없음 · 담당 기간 칸 잠김 (237)", async () => {
        const both = await call("POST", "/api/projects", { title: "둘이 하는 과제", owners: ["가팀원", "나팀원"], status: "in_progress", start_date: "2026-03-02" });
        await member.goto(`${outside}/#/projects/${both.id}`); await member.reload(); await member.waitForTimeout(1200);
        const card = member.locator("[data-contributions]");
        equal(await card.locator('[data-person="나팀원"] button').filter({ visible: true }).count(), 0, "남의 줄 단추");
        await card.locator('[data-person="가팀원"]').getByRole("button", { name: "적기" }).click();
        equal(await card.getByLabel("담당 시작").isDisabled(), true, "담당 시작 칸 잠김");
        await card.getByLabel("역할").selectOption("참여");
        await card.getByLabel("내가 한 일").fill("현장 데이터 수집");
        await card.getByRole("button", { name: "저장", exact: true }).click();
        await member.waitForTimeout(1000);
        const row = (await call("GET", `/api/projects/${both.id}`)).contributions.find((item) => item.name === "가팀원");
        expect(row.role === "참여" && row.did === "현장 데이터 수집", `저장된 줄: ${JSON.stringify(row)}`);
        expect((await card.locator('[data-person="가팀원"]').innerText()).includes("회고 ✓"), "회고 ✓");
      });
      await check("팀원 화면 — [내보내기]에 과제 폴더 백업이 없고 · 머리 띠 [내 이력] 은 자기 이력 (238 ① ③)", async () => {
        await member.getByRole("button", { name: "내보내기" }).click();
        const panel = member.locator(".export-panel");
        equal(await panel.getByText("과제 폴더 백업 (zip)").filter({ visible: true }).count(), 0, "백업 항목");
        equal(await panel.getByText("마크다운 한 파일").filter({ visible: true }).count(), 1, "md 항목은 그대로");
        await member.locator(".member-band").getByRole("link", { name: "내 이력 →" }).click();
        await member.waitForSelector(".person-history", { timeout: 5000 });
        const text = await member.locator(".person-projects").innerText();
        expect(text.includes("둘이 하는 과제") && text.includes("현장 데이터 수집"), `내 이력: ${text.slice(0, 200)}`);
      });
      await check("팀원 PC 의 홈 [할 일] = 내 할 일 — 진행 과제 · 일지 알림 · [일지 쓰기] · 팀장의 인정 한 줄은 본인만 (242)", async () => {
        const projects = await call("GET", "/api/projects");
        const both = projects.find((item) => item.title === "둘이 하는 과제");
        await call("PUT", `/api/projects/${both.id}/contributions/${encodeURIComponent("가팀원")}`, { praise: "현장 데이터를 꼼꼼히 모음" });
        await call("PUT", `/api/projects/${both.id}/contributions/${encodeURIComponent("나팀원")}`, { praise: "나팀원에게만" });
        await member.goto(`${outside}/#/`); await member.reload(); await member.waitForTimeout(1200);
        const card = member.locator("[data-my-work]");
        expect((await card.locator("h2").innerText()).includes("가팀원 님의 할 일"), "내 할 일 제목");
        equal(await member.locator(".home-week").count(), 0, "팀장용 이번 주 할 일은 없다");
        expect((await card.locator(".my-praise").innerText()).includes("현장 데이터를 꼼꼼히 모음"), "인정 한 줄");
        expect(!(await card.innerText()).includes("나팀원에게만"), "남의 인정 한 줄은 없다");
        const row = card.locator(`[data-project="${both.id}"]`);
        expect((await row.innerText()).includes("일지를 쓸 때가 됐어요"), `일지 알림: ${await row.innerText()}`);
        await row.getByRole("link", { name: "일지 쓰기" }).click();
        await member.waitForSelector(".entry-editor", { timeout: 5000 });
        // 과제 상세 [담당과 역할] — 본인 줄에는 인정 한 줄, 남의 줄에는 없다
        const mine = member.locator('[data-contributions] [data-person="가팀원"]');
        expect((await mine.innerText()).includes("현장 데이터를 꼼꼼히 모음"), "본인 줄의 인정 한 줄");
        equal(await member.locator('[data-contributions] [data-person="나팀원"] .praise-line').count(), 0, "남의 줄");
      });
      await check("팀원 PC 의 내 이력 — 자기 과제 줄에 [적기]/[고치기] 가 보이고 그 자리에서 저장된다 (243 B4)", async () => {
        await member.goto(`${outside}/#/person/${encodeURIComponent("가팀원")}`); await member.reload(); await member.waitForTimeout(1200);
        const item = member.locator(".person-project", { hasText: "둘이 하는 과제" });
        await item.getByRole("button", { name: /적기|고치기/ }).filter({ visible: true }).click();
        await item.locator(".contrib-form").waitFor({ timeout: 5000 });
        equal(await item.getByLabel("담당 시작").isDisabled(), true, "기간은 팀장");
        equal(await item.getByLabel("팀장의 인정 한 줄").count(), 0, "인정 한 줄 칸은 팀장만");
        await item.getByLabel("결과").fill("현장에서 바로 씀");
        await item.getByRole("button", { name: "저장", exact: true }).click();
        await member.waitForTimeout(1000);
        expect((await item.innerText()).includes("현장에서 바로 씀"), "저장 반영");
      });
      await check("팀원 내 할 일에 '최근 마친 과제' — 끝난 지 30일 안 (244 A4)", async () => {
        const both = (await call("GET", "/api/projects")).find((item) => item.title === "둘이 하는 과제");
        await call("PATCH", `/api/projects/${both.id}`, { status: "done" });
        await member.goto(`${outside}/#/`); await member.reload(); await member.waitForTimeout(1200);
        const done = member.locator("[data-my-work] .my-recent-done");
        expect((await done.innerText()).includes("둘이 하는 과제"), `최근 마친 과제: ${await member.locator("[data-my-work]").innerText()}`);
      });
      // ── TODO 247 — 같은 PC 를 명부의 팀장으로 바꾸면 '팀장 PC' — 서버 운영만 빼고 모두 ──
      await call("PUT", "/api/people", { people: [{ name: "가팀원", ips: ["127.0.0.2"], leader: true }, { name: "나팀원" }] });
      await check("팀장 PC — 머리에 '팀장 · 주소', 읽기 띠 없음, 남의 과제도 [기록 추가] (247)", async () => {
        await member.goto(`${outside}/#/projects/${theirs.id}`); await member.reload(); await member.waitForTimeout(1200);
        const chip = await member.locator("[data-role-chip]").innerText();
        expect(chip.includes("팀장") && chip.includes("127.0.0.2"), `딱지: ${chip}`);
        equal(await member.locator(".readonly-band").count(), 0, "읽기 띠 없음");
        equal(await member.getByRole("button", { name: "기록 추가" }).filter({ visible: true }).count(), 1, "남의 과제 [기록 추가]");
        equal(await member.getByRole("button", { name: "과제 정보 수정" }).filter({ visible: true }).count(), 1, "[과제 정보 수정]");
      });
      await check("팀장 PC 의 설정 — 명부 · 면담 설정은 있고, 데이터 위치 · 자동 백업 · 되살리기 대신 '서버 PC 에서' 안내 · 팀장 줄 잠김 (247)", async () => {
        await member.goto(`${outside}/#/settings?tab=backup`); await member.reload(); await member.waitForTimeout(1500);
        expect((await member.locator("[data-admin-note]").innerText()).includes("서버 PC"), "서버 운영 안내");
        equal(await member.locator("[data-restore-card]").count(), 0, "되살리기 없음");
        equal(await member.locator(".vault-box").count(), 0, "데이터 위치 없음");
        await member.goto(`${outside}/#/settings`); await member.waitForTimeout(1200); // 명부는 [기본] 묶음 (249)
        const leaderRow = member.locator('tr[data-name="가팀원"]');
        equal(await leaderRow.locator(".leader-pick").isDisabled(), true, "팀장 동그라미 잠김");
        equal(await leaderRow.getByLabel("PC 주소").isDisabled(), true, "팀장 PC 주소 잠김");
        equal(await member.locator('tr[data-name="나팀원"]').getByLabel("PC 주소").isDisabled(), false, "팀원 PC 주소는 고칠 수 있다");
        const r = await member.evaluate(async () => (await fetch("/api/backup/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "0".repeat(32) }) })).status);
        equal(r, 403, "되살리기는 서버가 막는다");
      });
      await check("팀장 PC 에서 명부 편집 — 사람 추가 · 떠난 날 · 빼기 · 저장이 된다 (324)", async () => {
        await call("PUT", "/api/people", { people: [{ name: "가팀원", ips: ["127.0.0.2"], leader: true }, { name: "나팀원" }, { name: "다팀원" }] });
        await member.goto(`${outside}/#/settings`); await member.reload(); await member.waitForTimeout(1500);
        const card = member.locator(".people-table").first();
        await card.waitFor({ timeout: 8000 });
        await member.getByRole("button", { name: "+ 사람 추가" }).click();
        const fresh = member.locator(".people-table tbody tr").last();
        await fresh.locator(".name-with-leader input:not([type=radio])").fill("라팀원");
        await member.locator('tr[data-name="나팀원"] input[type=date]').fill("2026-01-31");
        await member.locator('tr[data-name="나팀원"] select').selectOption("전배");
        member.once("dialog", (d) => d.accept().catch(() => {}));
        await member.locator('tr[data-name="다팀원"]').getByRole("button", { name: "빼기" }).click();
        await member.waitForTimeout(300);
        const saving = member.waitForResponse((r) => r.url().endsWith("/api/people") && r.request().method() === "PUT", { timeout: 8000 });
        await member.getByRole("button", { name: "명부 저장" }).click();
        const res = await saving;
        equal(res.status(), 200, `저장 응답: ${res.status()} ${await res.text()}`);
        const people = (await call("GET", "/api/people")).people;
        const names = people.map((p) => p.name);
        expect(names.includes("라팀원"), `추가: ${names}`);
        expect(!names.includes("다팀원"), `빼기: ${names}`);
        const na = people.find((p) => p.name === "나팀원");
        equal([na.left_on, na.left_reason].join(" "), "2026-01-31 전배", "떠난 날 · 사유");
        expect(people.find((p) => p.name === "가팀원").leader, "팀장 그대로");
      });
      await check("서버 PC 는 공유 중이면 머리에 '관리자' (247)", async () => {
        const owner = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await owner.goto(`${inside}/#/`); await owner.waitForTimeout(1200);
          equal((await owner.locator("[data-role-chip]").innerText()).trim(), "관리자", "관리자 딱지");
        } finally {
          await owner.close();
        }
      });
    } finally {
      await member.close();
      await relay.close();
      shared.server.kill();
      await rm(teamVault, { recursive: true, force: true });
    }
  }

  console.log("\n[55] 명부의 팀장 — 작성자가 따라가고 면담 대상에서 빠진다 (TODO 235)");
  {
    const before = (await api.get("/api/people")).people;
    try {
      await check("명부에서 팀장을 고르면 작성자 칸 대신 '팀장 ○○' · 딱지 · 면담 상대에서 빠짐 (235)", async () => {
        const pick = before.find((person) => person.name === "김현우") ?? before[0];
        await go("#/settings");
        equal(await page.locator(".leader-missing").count(), 1, "팀장을 고르지 않았다는 안내");
        await page.locator(".people-table tr", { has: page.locator(`input[value="${pick.name}"]`) }).locator(".leader-pick").check();
        await page.getByRole("button", { name: "명부 저장" }).click();
        await page.waitForTimeout(1200);
        expect((await page.locator(".author-card").innerText()).includes(`팀장 ${pick.name}`), `작성자 칸: ${await page.locator(".author-card").innerText()}`);
        equal((await api.get("/api/meta")).leader, pick.name, "meta 의 팀장");
        // 팀원역량 — 사람별 표에 딱지, 면담 상대 목록에서 빠짐
        await go("#/skills?tab=people");
        await page.reload(); await page.waitForTimeout(900);
        equal(await page.locator(".skills-table tr", { hasText: pick.name }).locator(".leader-tag").count(), 1, "사람별 표의 팀장 딱지");
        await go("#/skills?tab=meetings");
        await page.locator(".meeting-panel").getByRole("button", { name: "면담 추가" }).click();
        const options = await page.locator(".meeting-form datalist option").evaluateAll((els) => els.map((el) => el.value));
        expect(options.length > 0 && !options.includes(pick.name), `면담 상대 목록: ${options}`);
        await page.locator(".meeting-form").getByRole("button", { name: "취소" }).click();
      });
    } finally {
      await api.put("/api/people", { people: before.map((person) => ({ ...person, leader: false })) });
    }
  }

  console.log("\n[56] 담당과 역할 — 역할 · 담당 기간 · 끝날 때 회고 세 줄 · 금액 아닌 성과 (TODO 237)");
  {
    const before = (await api.get("/api/people")).people;
    const leader = before.find((person) => person.name === "권경락") ?? before[0];
    try {
      await api.put("/api/people", { people: before.map((person) => ({ ...person, leader: person.name === leader.name })) });
      const made = await api.post("/api/projects", {
        title: "회고 시험 과제", status: "in_progress", owners: [leader.name, "김현우"], start_date: "2026-03-02",
      });
      await check("과제 상세의 [담당과 역할] — 담당자마다 한 줄, 기록이 없으면 '시작일부터' · 회고 비어 있음 (237)", async () => {
        await go(`#/projects/${made.id}`);
        await page.reload(); await page.waitForTimeout(900);
        const card = page.locator("[data-contributions]");
        equal(await card.locator(".contrib-row").count(), 2, "줄 수");
        const text = await card.locator(`[data-person="${leader.name}"]`).innerText();
        expect(text.includes("2026-03-02 ~ 지금") && text.includes("시작일부터") && text.includes("회고 비어 있음"), `팀장 줄: ${text}`);
        equal(await card.locator(`[data-person="${leader.name}"] .leader-tag`).count(), 1, "팀장 딱지");
      });
      await check("담당자를 바꾸면 기간이 따라 적힌다 — 빠진 사람은 '예전 담당' · 오늘까지 (237 A2)", async () => {
        await api.patch(`/api/projects/${made.id}`, { owners: [leader.name, "이수진"] });
        await page.reload(); await page.waitForTimeout(900);
        const former = await page.locator('[data-person="김현우"]').innerText();
        expect(former.includes("예전 담당") && former.includes(`~ ${FIXED_TODAY}`), `빠진 사람: ${former}`);
        expect((await page.locator('[data-person="이수진"]').innerText()).includes(`${FIXED_TODAY} ~ 지금`), "든 사람은 오늘부터");
      });
      await check("[과제 정보 수정]에서 그 밖의 성과 한 줄 · 완료로 바꾸면 내 줄의 회고 양식이 열린다 (237 A3 · A4)", async () => {
        await page.getByRole("button", { name: "과제 정보 수정" }).click();
        await page.getByLabel("그 밖의 성과").fill("작업 시간 40% 단축");
        await page.locator(".project-form select").first().selectOption("done");
        await page.locator(".project-form button[type=submit]").click();
        await page.waitForSelector(".contrib-done-note", { timeout: 5000 });
        equal(await page.locator(".contrib-form").evaluate((el) => el.closest("li").dataset.person), leader.name, "양식이 열린 줄");
        expect((await page.locator(".outcome-line").innerText()).includes("작업 시간 40% 단축"), "그 밖의 성과 표시");
        // 325 — 열린 양식에 **바로** 써서 저장해도 내 완료 저장에 걸리지 않는다(예전: "이 글을 연 뒤 … 먼저 고쳤습니다" 409)
        await page.locator(".contrib-form").getByLabel("맡은 부분").fill("완료 직후 바로 적음");
        const saving = page.waitForResponse((r) => r.url().includes("/contributions/") && r.request().method() === "PUT", { timeout: 8000 });
        await page.locator(".contrib-form").getByRole("button", { name: "저장", exact: true }).click();
        const res = await saving;
        equal(res.status(), 200, `완료 직후 회고 저장: ${res.status()} ${await res.text()}`);
        await page.waitForTimeout(600);
        expect((await page.locator(`[data-person="${leader.name}"]`).innerText()).includes("완료 직후 바로 적음"), "저장된 줄");
      });
      await check("홈 [할 일]의 '회고를 적을 과제' → 누르면 내 줄의 양식 · 저장하면 홈에서 내려간다 (237)", async () => {
        await go("#/");
        await page.reload(); await page.waitForTimeout(900);
        const due = page.locator(".home-retro");
        expect((await due.innerText()).includes("회고 시험 과제"), `회고를 적을 과제: ${await due.innerText()}`);
        await due.getByRole("link", { name: "회고 시험 과제" }).click();
        await page.waitForSelector(".contrib-form", { timeout: 5000 });
        await page.locator(".contrib-form").getByLabel("역할").selectOption("주관");
        await page.locator(".contrib-form").getByLabel("맡은 부분").fill("집계 자동화 설계");
        await page.locator(".contrib-form").getByLabel("결과").fill("주 4시간 → 30분");
        await page.locator(".contrib-form").getByRole("button", { name: "저장", exact: true }).click();
        await page.waitForTimeout(900);
        const row = await page.locator(`[data-person="${leader.name}"]`).innerText();
        expect(row.includes("주관") && row.includes("집계 자동화 설계") && row.includes("주 4시간 → 30분"), `저장 뒤 줄: ${row}`);
        equal((await api.get("/api/projects/retro-due")).items.some((item) => item.id === made.id), false, "홈 목록에서 내려감");
      });
      await check("과제 [내보내기] 에 담당과 역할 · 회고 · 그 밖의 성과가 함께 나간다 (237)", async () => {
        const text = await (await fetch(`${BASE}/api/projects/${made.id}/export?format=md`)).text();
        expect(text.includes("## 담당과 역할") && text.includes("작업 시간 40% 단축") && text.includes("결과: 주 4시간 → 30분"), "내보낸 md");
      });
    } finally {
      await api.put("/api/people", { people: before.map((person) => ({ ...person, leader: false })) });
    }
  }

  console.log("\n[57] 사람별 이력 · 이력 정리 복사 · 내보내기 백업 항목 (TODO 238)");
  {
    await check("홈 팀원별 표의 [이력] → 맡은 과제를 맡기 시작한 해별로 · 역할 · 회고 · 교육 (238 ①)", async () => {
      await go("#/?tab=status");
      await page.reload(); await page.waitForTimeout(900);
      await page.locator("tr", { hasText: "권경락" }).locator(".person-link").first().click();
      await page.waitForSelector(".person-history", { timeout: 5000 });
      expect((await page.locator(".person-head h1").innerText()).includes("권경락"), "이름");
      const item = page.locator(".person-project", { hasText: "회고 시험 과제" });
      const text = await item.innerText();
      expect(text.includes("주관") && text.includes("집계 자동화 설계") && text.includes("주 4시간 → 30분") && text.includes("작업 시간 40% 단축"), `과제 줄: ${text}`);
      equal(await item.locator('input[type="checkbox"]').isChecked(), true, "회고를 적은 과제는 처음부터 고름");
      expect((await page.locator(".person-year h3").allInnerTexts()).length >= 1, "연도 머리");
    });
    await check("[글로 복사] · [표로 복사] — 고른 과제만, 금액은 넣지 않는다 (238 ②)", async () => {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
      await page.getByRole("button", { name: "글로 복사", exact: true }).click();
      const text = await page.evaluate(() => navigator.clipboard.readText());
      expect(text.includes("■ 회고 시험 과제") && text.includes("결과: 주 4시간 → 30분") && text.includes("그 밖의 성과: 작업 시간 40% 단축"), `글: ${text}`);
      expect(!text.includes("억"), "금액이 없다");
      await page.getByRole("button", { name: "표로 복사" }).click();
      const table = await page.evaluate(() => navigator.clipboard.readText());
      expect(table.startsWith("과제 번호\t과제명\t기간\t역할") && table.includes("회고 시험 과제"), `표: ${table.slice(0, 120)}`);
      // 아무것도 고르지 않으면 단추가 잠긴다
      for (const box of await page.locator('.person-project input[type="checkbox"]:checked').all()) await box.uncheck();
      equal(await page.getByRole("button", { name: "글로 복사", exact: true }).isDisabled(), true, "고른 것이 없으면 잠김");
    });
    await check("과제 [담당과 역할]의 이름 → 그 사람 이력 · [← 과제]로 돌아온다 (238 ①)", async () => {
      const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 과제");
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      await page.locator("[data-contributions] .contrib-name a", { hasText: "권경락" }).click();
      await page.waitForSelector(".person-history", { timeout: 5000 });
      const back = page.locator(".person-history a.back");
      expect((await back.innerText()).includes("과제"), `돌아가기: ${await back.innerText()}`);
      await back.click(); await page.waitForTimeout(700);
      expect(page.url().includes(`projects/${made.id}`), `돌아온 곳: ${page.url()}`);
    });
    await check("팀장 PC 의 [내보내기]에는 과제 폴더 백업이 그대로 (238 ③)", async () => {
      await page.getByRole("button", { name: "내보내기" }).click();
      equal(await page.locator(".export-panel").getByText("과제 폴더 백업 (zip)").filter({ visible: true }).count(), 1, "백업 항목");
      await page.getByRole("button", { name: "내보내기" }).click();
    });
  }

  console.log("\n[58] 이름 옆 [이력] 모양 · 기술 · 도구 · 다듬기 프롬프트 · 담당 기간 기본값 (TODO 239)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 과제");
    await check("이름 옆 [이력] 은 이름과 다른 모양 — 회색 글자 · 테두리 있는 알약 (239 ①)", async () => {
      await go("#/?tab=status");
      await page.reload(); await page.waitForTimeout(900);
      const row = page.locator(".home-member-table tr", { hasText: "권경락" }).first();
      const name = await row.locator("td a").first().evaluate((el) => getComputedStyle(el).color);
      const pill = await row.locator(".person-link").evaluate((el) => {
        const style = getComputedStyle(el);
        return { color: style.color, border: style.borderTopStyle, radius: parseFloat(style.borderTopLeftRadius) };
      });
      expect(pill.color !== name, `이름 ${name} · [이력] ${pill.color} — 같은 색`);
      expect(pill.border === "solid" && pill.radius >= 9, `알약 모양: ${JSON.stringify(pill)}`);
    });
    await check("[담당과 역할]에 기술 · 도구 — 쉼표로 · 팀에서 쓴 것 골라 넣기 · 줄에 딱지 (239 ②)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: "고치기" }).click();
      await row.getByLabel("보유 기술").fill("Python, SQL");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(800);
      equal((await row.locator(".skill-chip").allInnerTexts()).join(","), "Python,SQL", "딱지");
      // 다른 줄의 양식에서 팀에서 쓴 것을 눌러 넣는다
      const other = page.locator('[data-contributions] [data-person="이수진"]');
      await other.getByRole("button", { name: "적기" }).click();
      await other.locator(".contrib-skill-suggest").getByRole("button", { name: "SQL" }).click();
      equal(await other.getByLabel("보유 기술").inputValue(), "SQL", "골라 넣기");
      // 담당 기간의 빈 칸은 과제 기간으로 채워 둔다 (239 ④) — 끝난 과제라 끝은 완료일
      equal(await other.getByLabel("담당 끝").inputValue(), FIXED_TODAY, "담당 끝 기본값 = 완료일");
      expect((await other.innerText()).includes("과제 기간으로 채워 두었습니다"), "채워 두었다는 안내");
      await other.getByRole("button", { name: "취소" }).click();
    });
    await check("이력 화면 — 많이 쓴 기술 · 도구 · 과제 줄 딱지 · 표 복사에 기술 칸 (239 ②)", async () => {
      await page.locator('[data-contributions] .contrib-name a', { hasText: "권경락" }).click();
      await page.waitForSelector(".person-history", { timeout: 5000 });
      expect((await page.locator("[data-testid=experience-tools]").innerText()).includes("Python"), "보유 기술 요약(경험 카드)");
      const item = page.locator(".person-project", { hasText: "회고 시험 과제" });
      equal((await item.locator(".skill-chip").allInnerTexts()).join(","), "Python,SQL", "과제 줄 딱지");
      await item.locator('input[type="checkbox"]').check();
      await page.getByRole("button", { name: "표로 복사" }).click();
      const table = await page.evaluate(() => navigator.clipboard.readText());
      expect(table.startsWith("과제 번호\t과제명\t기간\t역할\t맡은 부분\t보유 기술") && table.includes("Python, SQL"), `표: ${table.slice(0, 160)}`);
    });
    await check("[STAR 정리 프롬프트] — 먼저 보여 주고 [복사], 이름 · 금액은 없다 (239 ③ · 244 B6)", async () => {
      await page.getByRole("button", { name: "STAR 정리 프롬프트" }).click();
      const shown = await page.locator(".refine-text").inputValue();
      expect(shown.includes("[반드시 지킬 것]") && shown.includes("STAR") && shown.includes("회고 시험 과제") && shown.includes("보유 기술(도구): Python, SQL"), `프롬프트: ${shown.slice(0, 200)}`);
      expect(!shown.includes("권경락") && !shown.includes("억"), "이름 · 금액이 없다");
      await page.locator(".refine-panel").getByRole("button", { name: "복사" }).click();
      equal(await page.evaluate(() => navigator.clipboard.readText()), shown, "복사한 글 = 보인 글");
    });
  }

  console.log("\n[59] 회고 칸 긴 글 — 위아래 · 자라는 칸 · 글자 수 · 붙여넣기 정리 · 목록과 접기 (TODO 240)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 과제");
    const longDid = ["- 설비 로그 8종을 매일 모으는 집계 스크립트를 설계하고 작성함", "- 현장 담당자 12명에게 사용법 교육을 두 차례 진행함",
      "- 집계 오류 알림과 점검 절차를 만들어 운영 문서로 정리함", "- 월말 보고 서식을 표준화해 공용 폴더에 올림",
      "- 다른 두 팀에 같은 방식을 소개함", "- 석 달 동안 운영하며 지적 사항 9건을 고침"].join("\n");
    await check("양식의 두 칸은 위아래 · 글에 맞춰 자라고 · 공백 포함 글자 수 (240 ① ② ③)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: "고치기" }).click();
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
      const pasted = "### 결과\n\n* **주 4시간 → 30분**으로 줄임\n* 오류 **0건**\n\n\n\n> 다른 팀도 씀";
      await result.evaluate((el, text) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      }, pasted);
      await page.waitForTimeout(200);
      equal(await result.inputValue(), "결과\n\n- 주 4시간 → 30분으로 줄임\n- 오류 0건\n\n다른 팀도 씀", "정리된 글");
      await row.getByRole("button", { name: "되돌리기" }).click();
      equal(await result.inputValue(), pasted, "되돌린 글");
      await result.fill("- 주 4시간 → 30분으로 줄임\n- 오류 0건\n- 다른 두 팀도 같은 방식\n- 보고 준비 절반\n- 만족도 4.6점\n- 압연 공정으로 넓힘");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(900);
    });
    await check("저장한 글은 목록으로 · 5줄 넘으면 접고 [더 보기] · 이력 화면은 다 보인다 (240 ④)", async () => {
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      equal(await row.locator(".retro-text li").count(), 12, "글머리표 → 목록");
      const more = row.locator(".retro-more").first();
      equal(await more.innerText(), "더 보기 ▾", "[더 보기]");
      await more.click();
      equal(await more.innerText(), "접기 ▴", "[접기]");
      await page.locator('[data-contributions] .contrib-name a', { hasText: "권경락" }).click();
      await page.waitForSelector(".person-history", { timeout: 5000 });
      const item = page.locator(".person-project", { hasText: "회고 시험 과제" });
      await item.locator(".retro-text li").first().waitFor({ timeout: 8000 });   // 이력이 다 그려진 뒤에 센다
      equal(await item.locator(".retro-more").count(), 0, "이력 화면은 접지 않는다");
      equal(await item.locator(".retro-text li").count(), 12, "이력 화면도 목록");
    });
  }

  console.log("\n[60] 팀장의 인정 한 줄 · 이력 채움 · 보고 횟수 (TODO 242)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 과제");
    await check("팀장 양식에 인정 한 줄 — 명부의 팀장 자신의 줄에는 없다 · 저장하면 줄에 보인다 (242 A2)", async () => {
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      const other = page.locator('[data-contributions] [data-person="이수진"]');
      await other.getByRole("button", { name: /적기|고치기/ }).click();
      await other.getByLabel("팀장의 인정 한 줄").fill("현장 일정을 끝까지 챙김");
      await other.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(800);
      expect((await other.locator(".praise-line").innerText()).includes("현장 일정을 끝까지 챙김"), "인정 한 줄");
      const draft = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: "2026-10-12" });
      await api.post(`/api/reports/${draft.id}/freeze`);
    });
    await check("이력 화면 — 올해 보고 · 과제마다 보고 N회 · 채움 n/m · [채울 칸] 거르기 (242 A1 · B1)", async () => {
      await go(`#/person/${encodeURIComponent("이수진")}`);
      await page.reload(); await page.waitForSelector(".person-projects");
      expect((await page.locator(".person-stats").innerText()).includes("올해 보고 1번"), `요약: ${await page.locator(".person-stats").innerText()}`);
      const item = page.locator(".person-project", { hasText: "회고 시험 과제" });
      expect((await item.innerText()).includes("보고 1회"), "과제의 보고 횟수");
      expect(/채움 \d\/\d/.test(await item.locator(".fill-chip").innerText()), "채움");
      const chip = page.locator(".gap-chip", { hasText: "역할 빈 과제" });
      await chip.click();
      const roles = await page.locator(".person-project .person-project-meta").allInnerTexts();
      expect(roles.length > 0 && roles.every((text) => text.includes("역할 미정")), `역할 빈 과제만: ${roles}`);
      await page.getByRole("button", { name: "모두 보기" }).click();
    });
  }

  console.log("\n[61] 중간 성과 · 성과 후보 일지 · 이력 화면에서 바로 고치기 (TODO 243)");
  {
    const made = (await api.get("/api/projects")).find((p) => p.title === "회고 시험 과제");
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
      await row.getByRole("button", { name: /적기|고치기/ }).click();
      expect((await row.locator(".star-entries").innerText()).includes("시범 운영 결과"), "★ 성과 후보 일지");
    });
    await check("중간 성과 — 날짜 + 한 줄 여럿, 저장하면 줄에 날짜 순으로 (243 B2)", async () => {
      const row = page.locator('[data-contributions] [data-person="권경락"]');
      await row.getByRole("button", { name: "+ 중간 성과" }).click();
      await row.getByLabel("중간 성과 1 날짜").fill("2026-06-30");
      await row.getByLabel("중간 성과 1", { exact: true }).fill("상반기 — 재작업 38 → 23건");
      await row.getByRole("button", { name: "+ 중간 성과" }).click();
      await row.getByLabel("중간 성과 2 날짜").fill("2026-03-31");
      await row.getByLabel("중간 성과 2", { exact: true }).fill("1분기 — 데이터 정제 끝");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(900);
      const items = await row.locator(".milestone-list li").allInnerTexts();
      expect(items.length === 2 && items[0].startsWith("2026-03-31") && items[1].startsWith("2026-06-30"), `중간 성과: ${items}`);
    });
    await check("이력 화면에서 바로 고치기 — [고치기] 로 같은 양식이 그 자리에, 저장하면 바로 반영 (243 B4)", async () => {
      await go(`#/person/${encodeURIComponent("권경락")}`);
      await page.reload(); await page.waitForSelector(".person-projects");
      const item = page.locator(".person-project", { hasText: "회고 시험 과제" });
      expect((await item.locator(".milestone-list").innerText()).includes("1분기"), "이력 화면의 중간 성과");
      await item.getByRole("button", { name: "고치기" }).click();
      await item.locator(".contrib-form").waitFor({ timeout: 5000 });
      await item.getByLabel("맡은 부분").fill("이력 화면에서 고침");
      await item.getByRole("button", { name: "저장", exact: true }).click();
      await page.waitForTimeout(900);
      equal(await item.locator(".contrib-form").count(), 0, "양식이 닫힌다");
      expect((await item.innerText()).includes("이력 화면에서 고침"), "바로 반영");
      expect(!page.url().includes("projects/"), "과제로 가지 않았다");
    });
  }

  console.log("\n[62] 나의 한 해 · 마친 과제 띠 · STAR 정리 프롬프트 (TODO 244)");
  {
    await check("과제를 완료로 바꾸면 [담당과 역할] 위에 '과제를 마쳤습니다' 띠 — 기간 · 일지 · 담당 (244 A4)", async () => {
      const made = await api.post("/api/projects", { title: "마침 시험 과제", status: "in_progress", owners: ["김현우"], start_date: "2026-04-01" });
      await api.post(`/api/projects/${made.id}/entries`, { date: "2026-05-01", title: "첫 일지" });
      await go(`#/projects/${made.id}`);
      await page.reload(); await page.waitForTimeout(900);
      equal(await page.locator("[data-done-card]").count(), 0, "진행 중에는 띠가 없다");
      await page.getByRole("button", { name: "과제 정보 수정" }).click();
      await page.locator(".project-form select").first().selectOption("done");
      await page.locator(".project-form button[type=submit]").click();
      await page.waitForSelector("[data-done-card]", { timeout: 5000 });
      const text = await page.locator("[data-done-card]").innerText();
      expect(text.includes("과제를 마쳤습니다") && text.includes("일지 1건") && text.includes("담당 1명"), `마친 과제 띠: ${text}`);
      await page.reload(); await page.waitForTimeout(900);
      const later = await page.locator("[data-done-card]").innerText();
      expect(later.startsWith("마친 과제") && !later.includes("수고하셨습니다"), `다시 열면 차분하게: ${later}`);
    });
    await check("이력 화면 위 '나의 한 해' — 해 고르기 · 숫자마다 지난해 · [글로 복사] (244 A3)", async () => {
      await go(`#/person/${encodeURIComponent("권경락")}`);
      await page.reload(); await page.waitForSelector("[data-year-card] .year-stats", { timeout: 8000 });
      const card = page.locator("[data-year-card]");
      equal(await card.locator(".year-stat").count(), 7, "숫자 일곱");
      expect((await card.innerText()).includes("지난해"), "지난해 비교");
      expect((await card.locator(".year-pick").inputValue()) === "2026", "올해가 먼저");
      await card.getByRole("button", { name: "한 해 글로 복사" }).click();
      const text = await page.evaluate(() => navigator.clipboard.readText());
      expect(text.startsWith("■ 2026년 — 권경락") && text.includes("맡은 과제"), `글: ${text.slice(0, 120)}`);
    });
    await check("이력 화면 — 경험 카드가 '나의 한 해' 위, [+ 과제 밖 경험 직접 쓰기] 와 만드는 길 안내 (271 · 272)", async () => {
      await go(`#/person/${encodeURIComponent("권경락")}`);
      await page.waitForSelector("[data-testid=experience-card]", { timeout: 8000 });
      const first = await page.evaluate(() => {
        const exp = document.querySelector("[data-testid=experience-card]");
        const year = document.querySelector("[data-year-card]");
        return Boolean(exp && year && exp.compareDocumentPosition(year) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      expect(first, "경험이 위");
      const card = page.locator("[data-testid=experience-card]");
      equal(await card.getByRole("button", { name: "+ 과제 밖 경험 직접 쓰기" }).count(), 1, "단추 이름");
      equal(await card.getByRole("button", { name: "+ 새 경험" }).count(), 0, "예전 이름 없음");
      expect((await card.locator("[data-testid=experience-how]").innerText()).includes("AI 로 정리"), "만드는 길 안내");
    });
    await check("'나의 한 해' — 다음 해에 시작하는 과제가 있어도 처음엔 올해 (269)", async () => {
      const next = await api.post("/api/projects", { title: "내년 시작 과제", owners: ["권경락"], status: "planned", start_date: "2027-02-01" });
      try {
        await go(`#/person/${encodeURIComponent("권경락")}`);
        await page.reload(); await page.waitForSelector("[data-year-card] .year-stats", { timeout: 8000 });
        const pick = page.locator("[data-year-card] .year-pick");
        expect(await pick.locator('option[value="2027"]').count() === 1, "2027 도 고를 수 있다");
        equal(await pick.inputValue(), "2026", "처음 값");
      } finally {
        if (next?.id) await fetch(`${BASE}/api/projects/${next.id}/archive`, { method: "POST" });
      }
    });
    await check("[STAR 정리 프롬프트] — 배경 · 목표 · 중간 성과 · 성과 후보 일지까지, 이름 · 금액은 없다 (244 B6)", async () => {
      await api.patch(`/api/projects/${(await api.get("/api/projects")).find((p) => p.title === "회고 시험 과제").id}`, { body: "## 배경\n\n월말 집계를 손으로 함\n\n## 목표\n\n- 주 30분 이하" });
      await page.reload(); await page.waitForSelector(".person-projects");
      for (const box of await page.locator('.person-project input[type="checkbox"]:checked').all()) await box.uncheck();
      await page.locator(".person-project", { hasText: "회고 시험 과제" }).locator('input[type="checkbox"]').check();
      await page.getByRole("button", { name: "STAR 정리 프롬프트" }).click();
      const shown = await page.locator(".refine-text").inputValue();
      for (const part of ["[반드시 지킬 것]", "- 배경: 월말 집계를 손으로 함", "- 목표: 주 30분 이하", "- 중간 성과:", "- 성과 후보 일지:", "말로 설명할 때"]) {
        expect(shown.includes(part), `프롬프트에 ${part}`);
      }
      expect(!shown.includes("권경락") && !shown.includes("억원"), "이름 · 금액이 없다");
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
    await check("[전체 백업]으로 받은 zip → 살펴보기(날짜 · 과제 건수 · 지금 데이터) → [되살리기] → 지금 데이터는 먼저 백업 · 과제 수 그대로", async () => {
      const before = (await api.get("/api/projects")).length;
      const backup = await page.request.get(`${BASE}/api/backup`);
      const name = (backup.headers()["content-disposition"].match(/filename\*=UTF-8''([^;]+)/) || [])[1];
      await page.locator('[data-restore-card] input[type="file"]').setInputFiles({
        name: decodeURIComponent(name || "과제이력-전체백업.zip"), mimeType: "application/zip", buffer: await backup.body(),
      });
      await page.waitForSelector("[data-restore-report]", { timeout: 20000 });
      const report = await page.locator("[data-restore-report]").innerText();
      expect(report.includes(`과제 ${before}건`) && report.includes("바뀝니다"), `살펴보기: ${report}`);
      // 확인 창은 위의 page.on("dialog") 가 받아 준다
      await page.locator("[data-restore-card]").getByRole("button", { name: "되살리기", exact: true }).click();
      await page.waitForSelector("[data-restore-done]", { timeout: 30000 });
      const done = await page.locator("[data-restore-done]").innerText();
      expect(done.includes(`과제 ${before}건`) && done.includes("과제이력-되살리기전-"), `되살린 뒤: ${done}`);
      equal((await api.get("/api/projects")).length, before, "과제 수 그대로");
    });
  }

  console.log("\n[65] 팀원별 경험 — 사람별 이력의 [경험] 카드 · 초안 · 상세 (TODO 257)");

  await check("맡은 과제 줄의 [경험 초안] → 상세로 가고, 담당과 역할 · 효과 금액이 들어와 있다 (257)", async () => {
    await api.put(`/api/projects/${seeded.projectA}/contributions/${encodeURIComponent("권경락")}`,
      { role: "주관", part: "시제품 설계", did: "- 소재 조성 설계\n- 시제품 제작", result: "인장강도 15% 향상" });
    await go(`#/person/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    const card = page.locator("[data-testid=experience-card]");
    equal(await card.count(), 1, "경험 카드");
    expect((await card.innerText()).includes("경험 0건"), "처음엔 0건");
    const row = page.locator(`li[data-project="${seeded.projectA}"]`);
    await row.getByRole("button", { name: "경험 초안" }).click();
    await page.waitForTimeout(1200);
    expect(/#\/experience\/E-\d{3}/.test(page.url()), `상세로: ${page.url()}`);
    const detail = page.locator(".experience-detail");
    expect((await detail.locator(".experience-head").innerText()).includes("초안"), "초안 딱지");
    equal(await detail.locator('input[aria-label="지표"]').first().inputValue(), "과제 기대효과", "효과 금액이 정량으로");
    const questions = await detail.locator('textarea[aria-label="확인 필요"]').inputValue();
    expect(questions.includes("인장강도 15% 향상") && questions.includes("본인이 기여한 몫"), `숫자 · 금액은 질문으로: ${questions}`);
    expect((await detail.locator(".exp-fields").innerText()).length > 0, "본문");
  });

  await check("경험 상세에서 고쳐 저장하면 목록에 바뀐 제목, 지우면 보관함으로 (257)", async () => {
    const detail = page.locator(".experience-detail");
    // 410 — [저장]이 위 단추 줄과 맨 아래 둘 — 위의 것으로(같은 동작)
    const save = detail.locator("[data-testid=exp-save-top]");
    expect(await save.isDisabled(), "고친 것이 없으면 [저장] 꺼짐");
    await detail.locator(".exp-fields label", { hasText: "제목" }).locator("input").fill("시제품 설계와 조성 최적화");
    await save.click();
    await page.waitForTimeout(900);
    expect((await detail.innerText()).includes("저장했습니다"), "저장 알림");
    await detail.locator("a.back").click();
    await page.waitForTimeout(900);
    const table = page.locator(".experience-table");
    expect((await table.innerText()).includes("시제품 설계와 조성 최적화"), "목록에 바뀐 제목");
    equal(await page.locator(`li[data-project="${seeded.projectA}"]`).getByRole("button", { name: "경험 초안" }).count(), 0, "경험이 있는 과제에는 [경험 초안] 이 없다");
    await table.locator("a").first().click();
    await page.waitForTimeout(800);
    nextDialog((d) => d.accept());
    await page.locator(".experience-detail").getByRole("button", { name: "지우기" }).click();
    await page.waitForTimeout(1000);
    expect(page.url().includes("#/person/"), `이력으로 돌아온다: ${page.url()}`);
    expect((await page.locator("[data-testid=experience-card]").innerText()).includes("경험 0건"), "지운 뒤 0건");
    const trash = await api.get("/api/trash");
    expect(trash.some((item) => item.kind === "experience"), "보관함에");
  });

  console.log("\n[66] AI 로 정리 — 응답 되받기 (TODO 258)");
  const FIX = join(REPO, "backend/tests/fixtures/experience");

  await check("[AI 로 정리] → 프롬프트를 먼저 보이고, 이름 · 금액은 없고, 복사된다 (258)", async () => {
    await go(`#/person/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(800);
    await page.locator("[data-testid=experience-card]").getByRole("button", { name: "AI 로 정리" }).click();
    await page.waitForTimeout(1000);
    expect(page.url().includes("#/experience-import/"), `정리 화면: ${page.url()}`);
    const screen = page.locator("[data-testid=experience-import]");
    const box = screen.locator(`input[type=checkbox]`).first();
    expect(await box.isChecked(), "회고가 있는 과제가 처음부터 골라져 있다");
    const text = await screen.locator('textarea[aria-label="경험 정리 프롬프트"]').inputValue();
    expect(text.includes("형식: slow-way-experience/0.1") && text.includes(seeded.projectA), "블록 형식 · 과제 번호");
    expect(!text.includes("권경락") && !text.includes("억원"), "팀원 이름 · 효과 금액은 넣지 않는다");
    expect((await screen.innerText()).includes("사내 AI 로 갑니다"), "고정 문구");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await screen.getByRole("button", { name: "전문 복사" }).click();
    await page.waitForTimeout(300);
    equal(await page.evaluate(() => navigator.clipboard.readText()), text, "복사한 글 = 보인 글");
    const boxes = screen.locator("input[type=checkbox]");
    const was = [];
    for (let i = 0; i < await boxes.count(); i++) was.push(await boxes.nth(i).isChecked());
    for (let i = 0; i < was.length; i++) if (was[i]) { await boxes.nth(i).uncheck(); await page.waitForTimeout(400); }
    await page.waitForTimeout(400);
    equal(await screen.locator('textarea[aria-label="경험 정리 프롬프트"]').inputValue(), "", "과제를 다 빼면 빈 글");
    for (let i = 0; i < was.length; i++) if (was[i]) { await boxes.nth(i).check(); await page.waitForTimeout(400); }
  });

  await check("응답을 붙여 [읽기] → 블록 미리보기 → 저장하면 구조화, 상세에서 원문을 연다 (258)", async () => {
    const screen = page.locator("[data-testid=experience-import]");
    // 과제 A 만 남긴다 — 고른 과제가 하나면 그 과제로 추정(3단계.md ②)
    const labels = screen.locator(".import-projects label");
    for (let i = 0; i < await labels.count(); i++) {
      const box = labels.nth(i).locator("input");
      const mine = (await labels.nth(i).innerText()).includes(seeded.projectA);
      if ((await box.isChecked()) !== mine) { await box.setChecked(mine); await page.waitForTimeout(400); }
    }
    await screen.locator('textarea[aria-label="AI 응답"]').fill(await readFile(join(FIX, "fenced.md"), "utf8"));
    await screen.getByRole("button", { name: "읽기", exact: true }).click();
    await page.waitForTimeout(1000);
    const preview = page.locator("[data-testid=import-preview]");
    equal(await preview.locator(".import-block").count(), 2, "블록 둘");
    expect((await preview.locator(".import-summary").innerText()).includes("블록 2"), "요약 줄");
    equal(await preview.locator('select[aria-label="과제"]').first().inputValue(), seeded.projectA, "고른 과제가 하나면 그 과제");
    await preview.getByRole("button", { name: "펼치기" }).first().click();
    expect((await preview.locator(".import-fields").innerText()).includes("상황"), "[펼치기] 로 모든 칸");
    await preview.getByRole("button", { name: /저장 — 2건/ }).click();
    await page.waitForTimeout(1200);
    const done = page.locator("[data-testid=import-done]");
    expect((await done.innerText()).includes("경험 2건을 저장했습니다"), "저장 알림");
    await done.locator("a").first().click();
    await page.waitForTimeout(900);
    const detail = page.locator(".experience-detail");
    expect((await detail.locator(".experience-head").innerText()).includes("구조화"), "구조화 딱지");
    await detail.locator("button[data-response]").click();
    await page.waitForTimeout(600);
    expect((await page.locator("[data-testid=experience-raw]").innerText()).includes("slow-way"), "재료에서 응답 원문");
    await go(`#/person/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    expect((await page.locator(".experience-counts").innerText()).includes("구조화 2"), "카드의 상태별 수");
  });

  await check("이어서 저장 — 칸이 다르면 나란히, 사람이 고친 경험은 기존 값이 기본 (258)", async () => {
    const base = await api.post("/api/experiences", { person: "권경락", title: "사람이 쓴 제목", situation: "사람이 쓴 상황" });
    await go(`#/experience-import/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    const screen = page.locator("[data-testid=experience-import]");
    await screen.locator('textarea[aria-label="AI 응답"]').fill(await readFile(join(FIX, "span_markers.md"), "utf8"));
    await screen.getByRole("button", { name: "읽기", exact: true }).click();
    await page.waitForTimeout(1000);
    const block = page.locator(".import-block").first();
    await block.getByRole("radio", { name: "기존 경험에 이어서" }).check();
    await block.locator('select[aria-label="이어 붙일 경험"]').selectOption(base.id);
    await page.waitForTimeout(300);
    const title = block.locator('.import-compare tr[data-field="title"]');
    equal(await title.count(), 1, "제목이 다르면 비교 줄");
    expect(await title.locator("td").nth(1).locator("input").isChecked(), "사람이 고친 경험 — 기존 값이 기본");
    await page.locator("[data-testid=import-preview]").getByRole("button", { name: /저장 — 1건/ }).click();
    await page.waitForTimeout(1200);
    const after = await api.get(`/api/experiences/${base.id}`);
    equal(after.title, "사람이 쓴 제목", "제목은 그대로");
    equal(after.status, "구조화", "상태는 구조화");
    expect(after.materials.some((m) => m.startsWith("response:")), "원문이 재료에");
  });

  await check("블록이 없는 응답은 안내 + 원문은 남는다 · [실험 요약 복사]는 값을 담지 않는다 (258)", async () => {
    await go(`#/experience-import/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    const screen = page.locator("[data-testid=experience-import]");
    await screen.locator('textarea[aria-label="AI 응답"]').fill("죄송합니다. 지금은 비밀정리문장 을 정리할 수 없습니다.");
    await screen.getByRole("button", { name: "읽기", exact: true }).click();
    await page.waitForTimeout(900);
    const preview = page.locator("[data-testid=import-preview]");
    expect((await preview.innerText()).includes("형식 블록이 없습니다"), "블록 없음 안내");
    await preview.getByRole("button", { name: "실험 요약 복사" }).click();
    await page.waitForTimeout(400);
    const summary = await page.evaluate(() => navigator.clipboard.readText());
    expect(summary.startsWith("[실험 요약]") && summary.includes("블록 0"), `요약: ${summary}`);
    expect(!summary.includes("비밀정리문장"), "응답 값은 담지 않는다");
  });

  console.log("\n[67] AI 로 정리 — 초안 먼저 · 같은 경험 기본값 (TODO 259)");

  await check("고른 과제에 초안이 없으면 안내 + [초안 만들기] → 안내가 사라진다 (259)", async () => {
    const fresh = await api.post("/api/projects", { title: "초안 없는 과제", owners: ["권경락"], status: "in_progress", start_date: "2026-04-01" });
    await api.put(`/api/projects/${fresh.id}/contributions/${encodeURIComponent("권경락")}`, { role: "주관", did: "- 조건 정리", result: "정리 완료" });
    seeded.freshForImport = fresh.id;
    await go(`#/experience-import/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(1000);
    const notice = page.locator("[data-testid=draft-first]");
    equal(await notice.count(), 1, "초안 먼저 안내");
    expect((await page.locator(".import-projects").innerText()).includes("초안 없음"), "과제 줄에 초안 없음");
    await notice.getByRole("button", { name: "초안 만들기" }).click();
    await page.waitForTimeout(1200);
    equal(await page.locator("[data-testid=draft-first]").count(), 0, "만든 뒤 안내가 사라진다");
    expect(/초안 \d+건을 만들었습니다/.test(await page.locator("[data-testid=experience-import]").innerText()), "만든 알림");
    const list = await api.get(`/api/experiences?person=${encodeURIComponent("권경락")}`);
    expect(list.items.some((item) => item.project === fresh.id && item.status === "초안"), "그 과제의 초안이 생겼다");
  });

  await check("같은 초안을 가리킨 두 블록 — 뒤 블록은 새 경험이 기본, 둘 다 이어서면 알림 (259)", async () => {
    const list = await api.get(`/api/experiences?person=${encodeURIComponent("권경락")}`);
    const draft = list.items.find((item) => item.project === seeded.freshForImport).id;
    const block = (title) => ["```slow-way", "형식: slow-way-experience/0.1", `이어짐: ${draft}`, `제목: ${title}`, "기간: 2026-04 ~ 2026-09",
      "역할: 조건 정리는 본인", "구분: 업무", "상황: 조건이 흩어져 있었다.", "행동:", "- 조건 정리", "확인_필요:", "-", "```", ""].join("\n");
    const screen = page.locator("[data-testid=experience-import]");
    await screen.locator('textarea[aria-label="AI 응답"]').fill(block("조건 정리 앞부분") + block("조건 정리 뒷부분"));
    await screen.getByRole("button", { name: "읽기", exact: true }).click();
    await page.waitForTimeout(1000);
    const blocks = page.locator(".import-block");
    expect(await blocks.nth(0).getByRole("radio", { name: "기존 경험에 이어서" }).isChecked(), "앞 블록은 이어서");
    expect(await blocks.nth(1).getByRole("radio", { name: "새 경험" }).isChecked(), "뒤 블록은 새 경험");
    expect((await blocks.nth(1).locator(".import-reason").innerText()).includes("같은 경험을 앞 블록이 가리켜"), "근거가 보인다");
    equal(await page.locator("[data-testid=shared-warning]").count(), 0, "처음엔 알림 없음");
    await blocks.nth(1).getByRole("radio", { name: "기존 경험에 이어서" }).check();
    await blocks.nth(1).locator('select[aria-label="이어 붙일 경험"]').selectOption(draft);
    await page.waitForTimeout(300);
    equal(await page.locator("[data-testid=shared-warning]").count(), 1, "둘 다 이어서면 알림");
    await page.locator("[data-testid=import-preview]").getByRole("button", { name: /저장 — 2건/ }).click();
    await page.waitForTimeout(1200);
  });

  console.log("\n[68] 역량 사전 · 정합성 · 확정 (TODO 260)");

  await check("[확정하기 (n곳 남음)] → 칸으로 가기 · 칸 표시, [반영] · [확인함] 뒤 확정 → 되돌림 (260 · 412)", async () => {
    const made = await api.post("/api/experiences", {
      person: "권경락", title: "확정 시험용 고유 경험", kind: "업무", start: "2026-02", end: "2026-05", role: "주관",
      situation: "조건이 흩어져 있었다", actions: ["조건 정리"], open_questions: ["본인이 기여한 몫은?"],
      skills: [{ axis: "문제해결", name: "PoC" }, { axis: "기술", name: "사내 점검 도구" }],
    });
    seeded.confirmExp = made.id;
    await go(`#/experience/${made.id}`);
    await page.waitForTimeout(900);
    const detail = page.locator(".experience-detail");
    const button = detail.getByRole("button", { name: /확정하기 \(2곳 남음\)/ });
    equal(await button.count(), 1, "남은 곳 수가 붙은 단추(확인 필요 · 정합성)");
    // 412 — 목록 대신 칸 표시 · 누르면 첫 칸으로
    expect((await detail.locator("#exp-questions").getAttribute("class")).includes("need-fill"), "확인 필요 묶음에 주황 테두리");
    expect((await detail.locator("#exp-consistency").getAttribute("class")).includes("need-fill"), "정합성 경고에 주황 테두리");
    equal(await page.locator("[data-testid=confirm-missing]").count(), 0, "글 목록은 없다");
    await button.click();
    await page.waitForFunction(() => document.getElementById("exp-questions")?.contains(document.activeElement), null, { timeout: 5000 });
    // 확인 필요 [반영] — 답을 결과(정성)에 덧붙이고 질문을 지운다
    const row = detail.locator(".exp-answers li").first();
    equal(await row.locator('select[aria-label="반영할 곳"]').inputValue(), "result_qual", "몫 질문 → 결과(정성)");
    await row.locator('input[aria-label="답"]').fill("판정 기준 정리 전부");
    await row.getByRole("button", { name: "반영" }).click();
    equal(await detail.locator(".exp-answers li").count(), 0, "질문이 지워졌다");
    // 412 — 저장하기 전에도 숫자 · 테두리가 바로 바뀐다
    // 남은 것은 정합성(서버가 저장된 글로 셈)뿐 — 고친 것이 있으니 막지 않고 [저장하고 확정](저장 뒤 다시 셈)
    equal(await detail.getByRole("button", { name: "저장하고 확정" }).count(), 1, "고치는 대로 — [저장하고 확정]");
    expect(!(await detail.locator("#exp-questions").getAttribute("class")).includes("need-fill"), "질문을 지우면 테두리가 사라진다");
    await detail.locator("[data-testid=exp-save-top]").click();
    await page.waitForTimeout(900);
    const saved = await api.get(`/api/experiences/${made.id}`);
    expect(saved.result_qual.includes("판정 기준 정리 전부") && saved.open_questions.length === 0, "답이 결과에 남았다");
    // 정합성 R-07 — [확인함]
    const consistency = page.locator("[data-testid=consistency]");
    expect((await consistency.innerText()).includes("R-07"), "역할 주체 경고");
    await consistency.locator('li[data-code="R-07"]').getByRole("button", { name: "확인함" }).click();
    await page.waitForTimeout(900);
    expect((await consistency.innerText()).includes("확인함 2026"), "확인함 표시");
    await detail.getByRole("button", { name: "확정하기", exact: true }).click();
    await page.waitForTimeout(900);
    expect((await detail.locator(".experience-head").innerText()).includes("확정"), "확정 딱지");
    await detail.getByRole("button", { name: "구조화로 되돌림" }).click();
    await page.waitForTimeout(900);
    equal((await api.get(`/api/experiences/${made.id}`)).status, "구조화", "되돌림");
  });

  await check("역량 태그 — 동의어는 대표 이름으로, 사전에 없음 → [사전에 추가] (260)", async () => {
    const detail = page.locator(".experience-detail");
    const tags = await detail.locator('input[aria-label="역량 태그"]').evaluateAll((els) => els.map((el) => el.value));
    expect(tags.includes("가설 검증·파일럿"), `동의어 PoC → 대표 이름: ${tags}`);
    const unknown = detail.locator('[data-unknown="사내 점검 도구"]');
    equal(await unknown.count(), 1, "사전에 없음 표시");
    await unknown.getByRole("button", { name: "사전에 추가" }).click();
    await page.waitForTimeout(900);
    equal(await detail.locator('[data-unknown="사내 점검 도구"]').count(), 0, "더한 뒤 표시가 사라진다");
    await go(`#/person/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    expect((await page.locator("[data-testid=experience-skills]").innerText()).includes("가설 검증·파일럿"), "사람별 역량 칩");
  });

  await check("410 · 412 — 경험 상세: 단추 한 줄(위에 붙음) · 칸 표시 · 고치는 대로 숫자 · [저장하고 확정]", async () => {
    const made = await api.post("/api/experiences", { person: "권경락", title: "410 단추 시험", kind: "", start: "2026-03", end: "2026-05",
      situation: "검사 기록이 종이에 있었다", actions: ["기록을 표로 옮김"], skills: [], tools: [],
      quants: [{ metric: "점검 시간", value: "30% 단축", baseline: "", baseline_kind: "미확인", when: "2026-05" }] });
    try {
      await go(`#/experience/${encodeURIComponent(made.id)}`);
      const bar = page.locator("[data-testid=exp-actionbar]");
      await bar.waitFor({ timeout: 8000 });
      const names = await bar.getByRole("button").allInnerTexts();
      expect(names[0].includes("저장") && /확정하기/.test(names[1]) && names[2].includes("지우기"), `단추 줄 [저장] · [확정하기] | [지우기]: ${names}`);
      const goto = bar.getByRole("button", { name: /확정하기 \(\d+곳 남음\)/ });
      equal(await goto.count(), 1, "확정하기 (n곳 남음)");
      for (const id of ["exp-f-role", "exp-f-kind"]) expect((await page.locator(`#${id}`).evaluate((el) => el.closest("label")?.className ?? "")).includes("need-fill"), `${id} 테두리`);
      expect((await page.locator("#exp-f-quant-0").getAttribute("class")).includes("need-fill"), "정량 종류 칸 테두리");
      await goto.click();
      await page.waitForFunction(() => document.activeElement?.id === "exp-f-role", null, { timeout: 5000 });
      await page.locator("#exp-f-role").fill("주관 — 표 정리는 본인, 입력은 팀원");
      await page.locator("#exp-f-kind").selectOption("업무");
      await page.locator("#exp-f-quant-0").selectOption("비교");
      expect((await bar.innerText()).includes("고친 것 있음"), "고친 것 있음 표시");
      // 내려가도 단추 줄이 보인다
      await page.mouse.wheel(0, 1500);
      await page.waitForTimeout(300);
      const box = await bar.boundingBox();
      expect(box && box.y >= 0 && box.y < 200, `위에 붙은 단추 줄: ${JSON.stringify(box)}`);
      const confirm = bar.getByRole("button", { name: "저장하고 확정" });
      equal(await confirm.count(), 1, "0곳 + 고친 것 → [저장하고 확정]");
      await confirm.click();
      for (let i = 0; i < 40 && (await api.get(`/api/experiences/${made.id}`)).status !== "확정"; i += 1) await page.waitForTimeout(200);
      const after = await api.get(`/api/experiences/${made.id}`);
      expect(after.status === "확정" || after.confirm_missing.length > 0, `저장하고 확정 — 확정 또는 남은 것 안내: ${after.status} ${after.confirm_missing}`);
      equal(after.role, "주관 — 표 정리는 본인, 입력은 팀원", "저장됨");
    } finally {
      await fetch(`${BASE}/api/experiences/${encodeURIComponent(made.id)}/unconfirm`, { method: "POST" });
      await fetch(`${BASE}/api/experiences/${encodeURIComponent(made.id)}`, { method: "DELETE" });
    }
  });

  await check("409 — 경험 역량 태그: 긴 목록 대신 적으면 좁혀 보기(많아야 8개) · ↑↓ Enter · [사전에서 고르기] 칩", async () => {
    const made = await api.post("/api/experiences", { person: "권경락", title: "409 데이터 수집 자동화", kind: "업무", start: "2026-03", skills: [], tools: [] });
    try {
      await go(`#/experience/${encodeURIComponent(made.id)}`);
      const side = page.locator(".experience-side").first();
      await side.waitFor({ timeout: 8000 });
      equal(await page.locator("datalist#exp-skill-names").count(), 0, "브라우저 긴 목록(datalist) 없음");
      await side.getByRole("button", { name: "+ 역량 태그" }).click();
      const input = side.locator('input[aria-label="역량 태그"]').last();
      await input.click();
      const box = side.locator("[data-testid=skill-tag-suggest]");
      await box.waitFor({ timeout: 5000 });
      const empty = await box.locator("li[role=option]").count();
      expect(empty >= 1 && empty <= 8, `비었을 때 맞을 만한 것 1 ~ 8개: ${empty}`);
      expect((await box.innerText()).includes("데이터"), "제목에 나온 말(데이터)이 든 역량이 먼저");
      await input.fill("데이터");
      const typed = await box.locator("li[role=option]").allInnerTexts();
      expect(typed.length >= 1 && typed.length <= 8 && typed[0].includes("데이터 파이프라인"), `적으면 좁혀 보기: ${typed}`);
      expect(typed[0].includes("데이터 · 시스템"), "줄마다 축 · 중분류");
      await input.press("Enter");
      equal(await input.inputValue(), "데이터 파이프라인", "Enter 로 고르기");
      await input.fill("ㅇㅊ");
      expect((await box.locator("li[role=option]").count()) >= 1, "초성으로도 찾는다");
      await input.press("Escape");
      equal(await box.count(), 0, "Esc 로 닫기");
      await side.locator('input[aria-label="역량 태그"]').last().locator("xpath=../..").getByRole("button", { name: "빼기" }).click();
      // [사전에서 고르기] — 축 탭 · 중분류 묶음 · 칩: 누르면 넣고 다시 누르면 뺀다
      await side.locator("[data-testid=skill-browse]").click();
      const browser = side.locator("[data-testid=skill-tag-browser]");
      await browser.waitFor({ timeout: 5000 });
      equal(await browser.getByRole("tab").count(), 4, "축 넷");
      const chip = browser.locator(".skill-tag-chips .chip").first();
      const name = (await chip.innerText()).trim();
      await chip.click();
      expect((await side.locator('input[aria-label="역량 태그"]').evaluateAll((els) => els.map((el) => el.value))).includes(name), `칩으로 넣기: ${name}`);
      await chip.click();
      expect(!(await side.locator('input[aria-label="역량 태그"]').evaluateAll((els) => els.map((el) => el.value))).includes(name), "다시 누르면 뺀다");
    } finally {
      await fetch(`${BASE}/api/experiences/${encodeURIComponent(made.id)}`, { method: "DELETE" });
    }
  });

  await check("411 · 415 — 글과 고르기 · 입력 상자가 한 줄일 때 세로 가운데가 맞는다(팀역량 · 설정 · 팀원역량 · 과제)", async () => {
    const screensToScan = ["#/skills?tab=team", "#/skills?tab=people", "#/skills?tab=meetings", "#/skills?tab=records", "#/settings", "#/settings?tab=class", "#/projects", "#/reports", "#/report-candidates"];
    const bad = [];
    for (const screen of screensToScan) {
      await go(screen);
      await page.waitForTimeout(900);
      bad.push(...(await page.evaluate(() => {
        const out = [];
        const rectOf = (n) => { if (n.nodeType === 3) { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); } return n.getBoundingClientRect(); };
        for (const ctrl of document.querySelectorAll("select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file])")) {
          if (!ctrl.offsetParent) continue;
          const cr = ctrl.getBoundingClientRect();
          let prev = ctrl.previousSibling, text = null;
          while (prev) {
            if (prev.nodeType === 3 && prev.textContent.trim()) { text = prev; break; }
            if (prev.nodeType === 1) { if (prev.matches("select,input,button") || prev.querySelector("select,input,button")) break; if (prev.textContent.trim()) { text = prev; break; } }
            prev = prev.previousSibling;
          }
          if (!text) continue;
          const tr = rectOf(text);
          if (!tr.height || tr.height > cr.height * 1.6) continue;
          if (!(tr.right <= cr.left + 2 && cr.left - tr.right < 40 && tr.bottom > cr.top && tr.top < cr.bottom)) continue;
          const d = Math.round(tr.top + tr.height / 2 - (cr.top + cr.height / 2));
          if (Math.abs(d) > 2) out.push(`${text.textContent.trim().slice(0, 12)} ${d}px`);
        }
        return out;
      })).map((x) => `${screen} ${x}`));
    }
    equal(bad.length, 0, `어긋난 곳: ${bad.join(" / ")}`);
  });

  await check("407 · 408 — 역량 사전: 중분류 없는 역량 알림 · 제안 / 정리함은 사전 아래 · [정리함] 링크는 그 카드로", async () => {
    await go("#/settings?tab=class");
    const dict = page.locator("[data-testid=skill-dictionary]");
    await dict.waitFor({ timeout: 8000 });
    const order = await page.locator("[data-testid=skill-dictionary], [data-testid=skill-cleanup], [data-testid=tool-dictionary]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    equal(order.join(","), "skill-dictionary,skill-cleanup,tool-dictionary", "408 — 사전 → 정리함 → 보유 기술 사전");
    const unknown = (await api.get("/api/experiences/skills/unknown")).items.length;
    equal(await dict.locator("[data-testid=dict-cleanup-line]").count(), unknown > 0 ? 1 : 0, `정리할 태그 ${unknown}개면 사전 머리에 한 줄`);
    // 407 — 새 역량(중분류 없음) → 알림 · 줄 딱지 · 제안 칩 → 누르면 채워지고 알림이 사라진다
    const before = await dict.locator("[data-testid=dict-nogroup]").count();
    await dict.getByRole("button", { name: "+ 역량" }).click();
    await dict.locator('input[aria-label="역량 대표 이름"]').first().fill("407 데이터 파이프 점검");
    await dict.locator("[data-testid=dict-nogroup]").waitFor({ timeout: 5000 });
    expect((await dict.locator("[data-testid=dict-nogroup]").innerText()).includes("중분류가 없는"), "알림");
    const suggest = dict.locator("[data-testid=dict-group-suggest] .chip");
    expect((await suggest.allInnerTexts()).includes("데이터 · 시스템"), `이름이 가까운 역량의 중분류 제안: ${await suggest.allInnerTexts()}`);
    await suggest.filter({ hasText: "데이터 · 시스템" }).click();
    equal(await dict.locator('input[aria-label="중분류"]').first().inputValue(), "데이터 · 시스템", "제안을 누르면 채움");
    equal(await dict.locator("[data-testid=dict-nogroup]").count(), before, "채우면 알림이 원래대로");
    await dict.locator(".dict-item.open").getByRole("button", { name: "빼기" }).click();
    // 408 — 경험 카드의 [정리함] 링크 주소는 정리함 카드로 바로
    await go("#/settings?tab=class&card=skill-cleanup");
    await page.waitForFunction(() => {
      const el = document.getElementById("skill-cleanup");
      return !!el && Math.abs(el.getBoundingClientRect().top) < 200;
    }, null, { timeout: 8000 });
  });

  await check("설정 → 분류 · 접수의 역량 사전 — 더한 것이 보이고 [기본으로] 되돌린다 (260)", async () => {
    await go("#/settings?tab=class");
    await page.waitForTimeout(900);
    const card = page.locator("[data-testid=skill-dictionary]");
    expect((await card.locator(".icon-title, h2").first().innerText()).includes("역량 사전 47개"), "46 + 더한 하나");
    await card.locator('input[aria-label="역량 찾기"]').fill("사내점검");      // 274 — 찾기(띄어쓰기 무시)
    equal(await card.locator('li[data-entry="사내 점검 도구"]').count(), 1, "더한 역량");
    await card.locator('input[aria-label="역량 찾기"]').fill("");
    await card.getByRole("button", { name: /^리더십 \d+/ }).click();
    equal(await card.locator("li.dict-item").count(), 10, "리더십 10개");
    await card.locator("li.dict-item .dict-line").first().click();
    equal(await card.locator('input[aria-label="역량 대표 이름"]').count(), 1, "누르면 고치는 칸");
    nextDialog((d) => d.accept());
    await card.getByRole("button", { name: "기본으로" }).click();
    await page.waitForTimeout(1000);
    expect((await card.innerText()).includes("역량 사전 46개 (기본)"), "기본으로 돌아왔다");
  });

  console.log("\n[69] 업무 이력 파일 · 익명화 · 태그 정리함 · 도구 칸 (TODO 262)");

  await check("[업무 이력 파일] — 확정 경험이 미리보기에, 근거 ID 끄기, 복사 = 보인 글, 기록 (262)", async () => {
    const made = await api.post("/api/experiences", {
      person: "권경락", title: "내보내기 시험용 확정 경험", kind: "업무", start: "2025-04", end: "2025-10", role: "조건 정리는 본인",
      situation: "흩어진 조건", actions: ["조건 정리"], tools: ["Python"], skills: [{ axis: "기술", name: "알고리즘 개발" }, { axis: "기술", name: "Matlab" }],
    });
    for (const w of made.consistency) await api.post(`/api/experiences/${made.id}/acknowledge`, { code: w.code, key: w.key });
    await api.post(`/api/experiences/${made.id}/confirm`, {});
    seeded.exportExp = made.id;
    await go(`#/person/${encodeURIComponent("권경락")}`);
    await page.waitForTimeout(900);
    await page.locator("[data-testid=experience-card]").getByRole("link", { name: "업무 이력 파일" }).click();
    await page.waitForTimeout(1500);
    const area = page.locator('textarea[aria-label="업무 이력 파일 원문"]');
    const text = await area.inputValue();
    expect(text.startsWith("---\nformat: slow-way-career-context") && text.includes(`## [${made.id}] 내보내기 시험용 확정 경험`), "파일 머리 · 경험");
    expect(text.includes("- 도구: Python") && text.includes("# 기술 · 도구"), "도구 칸 · 절");
    await page.locator(".export-flags label", { hasText: "근거 ID 넣기" }).locator("input").uncheck();
    await page.waitForTimeout(1200);
    expect(!(await area.inputValue()).includes(`[${made.id}]`), "근거 ID 를 끄면 [E-nnn] 이 없다");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await page.locator("[data-testid=export-preview]").getByRole("button", { name: "파일 복사" }).click();
    await page.waitForTimeout(800);
    equal(await page.evaluate(() => navigator.clipboard.readText()), await area.inputValue(), "복사한 글 = 보인 글");
    expect((await page.locator("[data-testid=export-log]").innerText()).includes("복사"), "내보내기 기록");
  });

  await check("익명화 — 후보를 눌러 치환표에 더하면 이름이 바뀐다 (262)", async () => {
    await page.locator(".export-flags label", { hasText: "근거 ID 넣기" }).locator("input").check();   // 앞 시험이 껐다
    await page.locator(".export-flags label", { hasText: "익명화" }).locator("input").check();
    await page.waitForTimeout(1200);
    const box = page.locator("[data-testid=anonymize]");
    await box.getByRole("button", { name: "치환표 · 후보 보기" }).click();
    await box.locator(".export-candidates button", { hasText: "권경락" }).first().click();
    await box.getByRole("button", { name: "치환표 저장" }).click();
    await page.waitForTimeout(1500);
    const text = await page.locator('textarea[aria-label="업무 이력 파일 원문"]').inputValue();
    expect(text.includes("owner: 익명") && !text.includes("권경락"), "이름이 남지 않는다");
    expect(text.includes(seeded.exportExp), "근거 ID 는 그대로");
    await api.put("/api/settings", { anonymize_rules: {} });
  });

  await check("역량 태그 정리함 — 사전에 없는 태그를 빼기 · 보유 기술로, AI 로 맞추기 프롬프트 (262)", async () => {
    await go("#/settings?tab=class");
    await page.waitForTimeout(1200);
    const card = page.locator("[data-testid=skill-cleanup]");
    const row = card.locator('li[data-tag="알고리즘 개발"]');
    equal(await row.count(), 1, "사전에 없는 태그");
    await card.getByRole("button", { name: "AI 로 맞추기" }).click();
    await page.waitForTimeout(600);
    expect((await card.locator('textarea[aria-label="태그 맞추기 프롬프트"]').inputValue()).includes("알고리즘 개발"), "프롬프트에 정리할 태그");
    await card.locator('textarea[aria-label="AI 의 답"]').fill("- 알고리즘 개발 | 버림\n- Matlab | 도구");
    await card.getByRole("button", { name: "답 읽기" }).click();
    await page.waitForTimeout(800);
    // 282 G — AI 의 답은 줄 안의 칩으로, [AI 제안 모두 받기]로 결정
    expect((await row.locator(".ai-chip").innerText()).includes("빼기"), "AI 제안 칩");
    await card.getByRole("button", { name: "AI 제안 모두 받기" }).click();
    expect((await row.locator("[data-testid=cleanup-decision]").innerText()).includes("빼기"), "결정이 줄에 보인다");
    nextDialog((d) => d.accept());
    await card.getByRole("button", { name: /적용 \(\d+\)/ }).click();
    await page.waitForTimeout(1500);
    equal(await card.locator('li[data-tag="알고리즘 개발"]').count(), 0, "정리된 태그는 사라진다");
    const after = await api.get(`/api/experiences/${seeded.exportExp}`);
    expect(after.tools.some((t) => t.toLowerCase() === "matlab") && !after.skills.some((sk) => sk.name === "알고리즘 개발"), `도구로 · 빼기: ${JSON.stringify(after.skills)}`);
  });

  console.log("\n[70] 검색 고도화 1차 · 상세의 태그 한 줄 (TODO 254 · 263)");

  await check("검색 — 종류 칩으로 거르기 · 칸 지정 · 담당과 역할 · 팀원역량 · / 단축키 (254)", async () => {
    await api.put(`/api/projects/${seeded.projectA}/contributions/${encodeURIComponent("권경락")}`, { did: "- 검색시험용 고유 작업" });
    await go(`#/search?q=${encodeURIComponent("검색시험용")}`);
    await page.waitForTimeout(900);
    const tools = page.locator("[data-testid=search-tools]");
    expect((await tools.innerText()).includes("담당과 역할 1"), "종류 칩에 담당과 역할");
    equal(await page.locator("[data-testid=search-contributions] li").count(), 1, "담당과 역할 결과");
    await go(`#/search?q=${encodeURIComponent("시제품 종류:과제")}`);
    await page.waitForTimeout(900);
    expect((await page.locator(".search-conditions").innerText()).includes("종류:과제"), "읽은 조건");
    equal(await page.locator("[data-testid=search-tools] .search-chip").count(), 2, "전체 + 과제 칩만");
    await go(`#/search?q=${encodeURIComponent("시제품")}`);
    await page.waitForTimeout(900);
    const chips = page.locator("[data-testid=search-tools] .search-chip");
    if ((await chips.count()) > 2) {
      await chips.nth(1).click();
      await page.waitForTimeout(200);
      equal(await page.locator(".search-results > .card h2").count(), 1, "칩을 누르면 그 갈래만");
    }
    await page.locator("body").click({ position: { x: 5, y: 300 } });
    await page.keyboard.press("/");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "검색"), "/ 로 검색 칸");
  });

  await check("경험 상세의 역량 태그 — 축 · 태그명 · [빼기] 가 한 줄 (263)", async () => {
    // 296 — 확정한 경험은 [확정 풀기] 뒤에 고친다. 끝나면 태그를 되돌리고 다시 확정해 뒤 시험(업무 이력 파일)이 그대로 쓰게
    const before = await api.get(`/api/experiences/${seeded.exportExp}`);
    if (before.status === "확정") await api.post(`/api/experiences/${seeded.exportExp}/unconfirm`, {});
    await api.patch(`/api/experiences/${seeded.exportExp}`, { skills: [{ axis: "기술", name: "데이터 파이프라인" }, { axis: "업무", name: "아주 긴 사전에 없는 역량 태그 이름" }] });
    try {
    for (const width of [1440, 1100, 900]) {
      await page.setViewportSize({ width, height: 900 });
      await go(`#/experience/${seeded.exportExp}`);
      await page.waitForTimeout(900);
      const rows = page.locator(".exp-skill-list li");
      for (let i = 0; i < await rows.count(); i++) {
        const tops = await rows.nth(i).evaluate((li) => [...li.children].filter((c) => !c.classList.contains("exp-unknown"))
          .map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2)));
        expect(Math.max(...tops) - Math.min(...tops) <= 4, `${width}px ${i}번째 줄이 한 줄이 아니다: ${tops}`);
      }
    }
    } finally {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await api.patch(`/api/experiences/${seeded.exportExp}`, { skills: before.skills });
      if (before.status === "확정") await api.post(`/api/experiences/${seeded.exportExp}/confirm`, {}).catch(() => undefined);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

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

  await check("과제 [내보내기] — 누르면 메뉴 안에 만드는 진행, 다 만들면 내려받기를 시작했다고 말한다 (268)", async () => {
    await go(`#/projects/${seeded.projectA}`);
    await page.getByRole("button", { name: "내보내기", exact: true }).click();
    const panel = page.locator(".export-panel");
    const download = page.waitForEvent("download", { timeout: 30000 });
    await panel.getByText("과제 폴더 백업 (zip)").click();
    await download;
    await page.waitForFunction(() => document.querySelector("[data-testid=export-progress]")?.textContent?.includes("다 만들었습니다"), null, { timeout: 8000 });
    expect(await panel.isVisible(), "메뉴가 남아 진행을 보인다");
    await page.keyboard.press("Escape");
  });

  await check("과제 개요 [📎 파일 첨부] — 올리는 동안 크기 · % 진행 줄 (268)", async () => {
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

  await check("설정 → 분류 · 접수에 보유 기술 사전 — 다른 이름을 더해 저장하면 이미 적힌 것도 맞춘다 (273)", async () => {
    const made = await api.post("/api/experiences", { person: "권경락", title: "보유 기술 시험 경험", kind: "업무", tools: ["현장계측기"], actions: ["SQL 로 이력 추출"] });
    await go("#/settings?tab=class");
    const card = page.locator("[data-testid=tool-dictionary]");
    await card.waitFor({ timeout: 8000 });
    expect((await card.innerText()).includes("무엇으로 했는가"), "정의 안내");
    expect((await card.locator("[data-testid=tool-candidates]").innerText()).includes("현장계측기"), "사전에 없는데 쓰인 이름");
    await card.getByRole("button", { name: "+ 보유 기술" }).click();
    await card.locator('input[aria-label="보유 기술 대표 이름"]').last().fill("계측기");
    await card.locator('input[aria-label="보유 기술 다른 이름"]').last().fill("현장계측기");
    await card.locator('input[aria-label="보유 기술 다른 이름"]').last().press("Enter");     // 274 — 다른 이름은 칩으로
    await card.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=tool-dictionary]")?.textContent?.includes("저장했습니다"), null, { timeout: 15000 });
    const after = await api.get(`/api/experiences/${made.id}`);
    expect(after.tools.includes("계측기") && !after.tools.includes("현장계측기"), `대표 이름으로: ${after.tools}`);
    nextDialog((d) => d.accept());
    await card.getByRole("button", { name: "기본으로" }).click();
    await page.waitForTimeout(1500);
    seeded.toolExp = made.id;
  });

  await check("경험 상세 — 칸 이름 '보유 기술(도구)', 축은 '전문기술', 글에 나오는데 칸에 없으면 알림 (273)", async () => {
    await go(`#/experience/${seeded.toolExp}`);
    const detail = page.locator(".experience-detail");
    await detail.waitFor({ timeout: 8000 });
    equal(await detail.getByLabel("보유 기술(도구)", { exact: true }).count(), 1, "보유 기술(도구) 칸");
    expect((await detail.locator("[data-testid=tool-note]").first().innerText()).includes("SQL"), "글에 나오는 SQL 알림");
    const labels = await detail.locator('select[aria-label="축"] option').allInnerTexts().catch(() => []);
    expect(labels.length === 0 || labels.includes("전문기술"), `축 이름: ${labels.slice(0, 4)}`);
  });

  console.log("\n[75] 설정을 바꾸면 쓰는 곳도 따라가게 · 칸 폭을 글자에 맞게 (TODO 275 · 277)");

  await check("분류 값 정리 — 쓰는 수가 보이고 [이름 바꾸기]가 과제의 값도 함께 바꾼다 (275)", async () => {
    const made = await api.post("/api/projects", { title: "분류 이름 시험 과제", type: "smart", nature: "옛 성격 이름" });
    await go("#/settings?tab=class");
    const panel = page.locator("[data-testid=class-values]");
    await panel.waitFor({ timeout: 8000 });
    const row = panel.locator('li[data-class-value="옛 성격 이름"]');
    expect((await row.innerText()).includes("목록에 없음") && (await row.innerText()).includes("과제 1"), `옛 값 줄: ${await row.innerText()}`);
    await row.getByRole("button", { name: "이름 바꾸기" }).click();
    await row.locator('input[aria-label="옛 성격 이름 새 이름"]').fill("기타");
    nextDialog((d) => d.accept());
    await row.getByRole("button", { name: "합치기" }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=class-values]")?.textContent?.includes("합쳤습니다"), null, { timeout: 8000 });
    equal((await api.get(`/api/projects/${made.id}`)).nature, "기타", "과제의 값도 바뀜");
    await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
  });

  await check("스마트과제 속성의 [빼기]는 잠겨 있다 (275)", async () => {
    await go("#/settings");
    const item = page.locator("li", { has: page.locator(".type-badge", { hasText: /스마트/ }) }).first();
    await item.waitFor({ timeout: 8000 });
    expect(await item.getByRole("button", { name: "빼기" }).isDisabled(), "빼기 꺼짐");
  });

  await check("담당자 명부 — 이름 · 사번 칸이 글자 수에 맞고, [빼기]가 그 줄 칸 바로 옆에 (277)", async () => {
    await go("#/settings");
    const table = page.locator(".people-table");
    await table.waitFor({ timeout: 8000 });
    const nameBox = await table.locator("tbody tr").first().locator("td").first().locator('input:not([type="radio"])').boundingBox();
    expect(nameBox && nameBox.width < 200, `이름 칸 폭: ${nameBox?.width}`);
    const gap = await table.locator("tbody tr").first().evaluate((tr) => {
      const cells = tr.querySelectorAll("td");
      const left = cells[cells.length - 2].querySelector("select")?.getBoundingClientRect();
      const btn = cells[cells.length - 1].querySelector("button.danger")?.getBoundingClientRect();
      return left && btn ? btn.left - left.right : -1;
    });
    expect(gap >= 0 && gap < 60, `사유 상자와 [빼기] 사이: ${gap}px`);
  });

  console.log("\n[76] 표 폭 다시 · 명부 두 단 · 설정 반영 작은 보완 (TODO 278 · 276)");

  await check("보고대상 · 접수 표 — 제목 칸이 절반을 넘지 않고, 다른 칸은 줄바꿈 없이 한 줄 (278)", async () => {
    for (const [route, sel] of [["#/reports", ".report-candidates-table"], ["#/intakes", ".intake-table"]]) {
      await go(route);
      const table = page.locator(sel).first();
      await table.waitFor({ timeout: 8000 });
      const ratio = await table.evaluate((t) => {
        const fill = t.querySelector("th.fill-col") ?? t.querySelector("thead th:nth-child(3)");
        return fill ? fill.getBoundingClientRect().width / t.getBoundingClientRect().width : 1;
      });
      expect(ratio < 0.5, `${route} 제목 칸 비율 ${ratio.toFixed(2)}`);
      const wrapped = await table.evaluate((t) => [...t.querySelectorAll("tbody tr:first-child td:not(.fill-col)")]
        .filter((td) => td.textContent.trim() && td.getBoundingClientRect().height > 64).length);
      equal(wrapped, 0, `${route} 줄바꿈된 칸`);
    }
  });

  await check("담당자 명부 두 단 — 명부에 없는 이름이 명부 표 오른쪽에 (278)", async () => {
    await api.post("/api/experiences", { person: "명부밖사람", title: "명부 밖 경험", kind: "업무" });
    await go("#/settings");
    const side = page.locator(".people-side .unregistered");
    await side.waitFor({ timeout: 8000 });
    const [table, aside] = await Promise.all([page.locator(".people-scroll").boundingBox(), side.boundingBox()]);
    expect(table && aside && aside.x >= table.x + table.width - 1, `오른쪽에: 표 ${table?.x}+${table?.width}, 옆 ${aside?.x}`);
  });

  await check("로드맵 — 단계 · 과제 번호 칸이 넓어졌다(300px 안팎) (278)", async () => {
    await go("#/roadmap");
    await page.waitForTimeout(1200);
    const width = await page.evaluate(() => getComputedStyle(document.querySelector(".roadmap") ?? document.body).getPropertyValue("--rm-label").trim());
    expect(["300px", "276px", "405px"].includes(width), `라벨 칸: ${width}`);
  });

  console.log("\n[77] 역량 태그 정리함 — 적용 뒤 사전 카드가 따라오고, 못 바꾼 것은 알린다 (TODO 280)");

  await check("정리함 [적용] 뒤 역량 사전 카드가 다시 읽혀 더한 다른 이름이 보이고 · [저장]으로 덮지 않는다 (280)", async () => {
    const made = await api.post("/api/experiences", { person: "권경락", title: "정리함 시험 경험", kind: "업무", skills: [{ axis: "기술", name: "현장측정정리" }] });
    await go("#/settings?tab=class");
    const cleanup = page.locator("[data-testid=skill-cleanup]");
    const row = cleanup.locator('li[data-tag="현장측정정리"]');
    await row.waitFor({ timeout: 8000 });
    await row.locator('select[aria-label="다른 역량으로"]').selectOption("기술|데이터 파이프라인");
    nextDialog((d) => d.accept());
    await cleanup.getByRole("button", { name: /적용 \(\d+\)/ }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=skill-cleanup]")?.textContent?.includes("정리했습니다"), null, { timeout: 10000 });
    const dict = page.locator("[data-testid=skill-dictionary]");
    await dict.locator('input[aria-label="역량 찾기"]').fill("현장측정정리");
    await page.waitForTimeout(400);
    expect((await dict.locator("li.dict-item").count()) >= 1, "사전 카드가 다시 읽혀 더한 다른 이름으로 찾아진다");
    const after = await api.get(`/api/experiences/${made.id}`);
    expect(!after.skills.some((sk) => sk.name === "현장측정정리"), `경험 태그가 바뀜: ${JSON.stringify(after.skills)}`);
  });

  console.log("\n[78] 역량 태그 정리함 편의 · 쉼표로 묶인 이름 (TODO 282 · 281)");

  await check("정리함 — 추천 단추 한 번에 결정 · 줄에 결정 · 맥락 펼치기 · 여럿 고르기 · 새 역량 이름 다듬기 · 진행 (282)", async () => {
    for (const name of ["편의시험 넓은말", "편의시험 회의진행"]) {
      await api.post("/api/experiences", { person: "권경락", title: `${name} 경험`, kind: "업무", actions: ["첫 줄 행동"], skills: [{ axis: "업무", name }] });
    }
    await go("#/settings?tab=class");
    const card = page.locator("[data-testid=skill-cleanup]");
    const a = card.locator('li[data-tag="편의시험 넓은말"]');
    await a.waitFor({ timeout: 8000 });
    const before = await card.locator("[data-testid=cleanup-progress]").innerText();
    await a.getByRole("button", { name: "빼기", exact: true }).click();
    expect((await a.locator("[data-testid=cleanup-decision]").innerText()).includes("빼기"), "줄에 결정");
    expect((await card.locator("[data-testid=cleanup-progress]").innerText()) !== before, "진행이 바뀐다");
    await a.locator(".cleanup-name").click();
    expect((await a.locator("[data-testid=cleanup-uses]").innerText()).includes("편의시험 넓은말 경험"), "맥락 — 경험 제목");
    const b = card.locator('li[data-tag="편의시험 회의진행"]');
    await b.getByRole("button", { name: "새 역량", exact: true }).click();
    await b.locator('input[aria-label="새 역량 이름"]').fill("편의시험 회의");
    await a.locator('input[type="checkbox"]').check();
    expect((await card.locator("[data-testid=cleanup-bulk]").innerText()).includes("1개 고름"), "여럿 고르기 띠");
    await card.locator("[data-testid=cleanup-bulk]").getByRole("button", { name: "고르기 풀기" }).click();
    let asked = "";
    nextDialog((d) => { asked = d.message(); d.accept(); });
    await card.getByRole("button", { name: /적용 \(\d+\)/ }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=skill-cleanup]")?.textContent?.includes("정리했습니다"), null, { timeout: 10000 });
    expect(asked.includes("새 역량으로 사전에 더함 1개") && asked.includes("빼기 1개"), `적용 전 요약: ${asked.slice(0, 160)}`);
    const dict = await api.get("/api/experiences/skills");
    expect(dict.dictionary.some((d) => d.name === "편의시험 회의" && d.aliases.includes("편의시험 회의진행")), "다듬은 이름 · 옛 태그는 다른 이름");
    await go("#/settings?tab=class");
  });

  await check("명부에 없는 이름 — 쉼표로 여럿 적은 접수 리더가 사람마다 한 줄 (281)", async () => {
    await api.post("/api/intakes", { title: "쉼표 리더 접수", leader: "쉼표가, 쉼표나" });
    await go("#/settings");
    const side = page.locator("[data-testid=unregistered]");
    await side.waitFor({ timeout: 8000 });
    const text = await side.innerText();
    expect(text.includes("쉼표가") && text.includes("쉼표나") && !text.includes("쉼표가, 쉼표나"), `나뉘어 보인다: ${text.slice(0, 200)}`);
  });

  console.log("\n[79] 결과 · 정량 작성 예시 (TODO 283)");

  await check("경험 상세 — [작성 예시 ▾]에 칸 뜻 · 전극봉 대표 예시 · 여러 경우, [표에 넣기]로 줄이 들어간다 (283)", async () => {
    const made = await api.post("/api/experiences", { person: "권경락", title: "정량 예시 시험 경험", kind: "업무" });
    await go(`#/experience/${made.id}`);
    const box = page.locator("[data-testid=quant-guide-box]");
    await box.waitFor({ timeout: 8000 });
    await box.locator("> summary").click();
    const text = await box.innerText();
    for (const word of ["단위를 꼭", "전극봉 원단위", "0.8억원/년", "조건", "여러 경우 예시", "자주 하는 실수"]) expect(text.includes(word), `${word} 없음`);
    await box.locator(".quant-guide-table").first().getByRole("button", { name: "표에 넣기" }).first().click();
    equal(await page.locator('.exp-quant-table input[aria-label="지표"]').last().inputValue(), "전극봉 원단위", "표에 들어감");
    nextDialog((d) => d.accept());
    await page.locator(".experience-detail [data-testid=exp-save-top]").click().catch(() => undefined);
    await page.waitForTimeout(600);
  });

  await check("도움말에도 같은 작성 예시가 있다 (283)", async () => {
    await go("#/help");
    expect((await page.locator(".quant-guide-box").first().innerText()).includes("결과 · 정량 작성 예시"), "도움말");
  });

  console.log("\n[80] 연말 회고 카드 — 엽서 한 장 · A4 에 네 장 (TODO 285)");

  await check("팀원역량 → [연말 카드] — 편지를 저장하면 미리보기 엽서에 나오고, 인쇄는 A4 한 장에 엽서 칸 (285)", async () => {
    const roster = await api.get("/api/people");
    if (!roster.people.some((p) => p.name === "권경락")) await api.put("/api/people", { people: [...roster.people, { name: "권경락" }] });
    const made = await api.post("/api/projects", { title: "연말카드 시험 과제", owners: ["권경락"], status: "in_progress", start_date: "2026-02-02" });
    await api.put(`/api/projects/${made.id}/contributions/${encodeURIComponent("권경락")}`, { did: "- 카드 시험 수행 하나\n- 카드 시험 수행 둘\n- 카드 시험 수행 셋", result: "- 카드 시험 결과 하나" });
    await go("#/skills?tab=people");
    await page.locator(".skills-tabs").getByRole("tab", { name: "연말카드" }).click();
    const edit = page.locator("[data-testid=yc-edit]");
    await edit.waitFor({ timeout: 8000 });
    await page.locator(".yc-people").getByRole("button", { name: /권경락/ }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=yc-edit] h3")?.textContent?.includes("권경락"), null, { timeout: 8000 });
    // 286 — 고른 과제마다 수행 2줄 · 결과 2줄, 카드에서만 다듬기
    const box = edit.locator(`.yc-line-block[data-project="${made.id}"]`);
    if (!(await box.count())) await edit.getByRole("checkbox", { name: "연말카드 시험 과제 넣기" }).check();
    await box.waitFor({ timeout: 5000 });
    equal(await box.locator(`input[aria-label="연말카드 시험 과제 수행 2"]`).inputValue(), "카드 시험 수행 둘", "원본 앞 두 줄");
    await box.locator(`input[aria-label="연말카드 시험 과제 수행 1"]`).fill("카드에서 다듬은 수행");
    expect((await page.locator(".yc-preview [data-testid=postcard]").innerText()).includes("카드에서 다듬은 수행"), "미리보기에 다듬은 줄");
    expect(!(await page.locator(".yc-preview [data-testid=postcard]").innerText()).includes("카드 시험 수행 셋"), "셋째 줄은 안 나간다");
    await edit.locator(".yc-message").fill("한 해 동안 고마웠어요 — 시험 편지");
    await edit.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=yc-edit]")?.textContent?.includes("저장했습니다"), null, { timeout: 8000 });
    const card = page.locator(".yc-preview [data-testid=postcard]");
    const text = await card.innerText();
    const project = await api.get(`/api/projects/${made.id}`);
    expect(project.contributions.find((r) => r.name === "권경락").did.includes("카드 시험 수행 하나"), "원본 과제는 그대로");
    expect(await box.locator(".tag", { hasText: "다듬음" }).count() === 1, "다듬음 표시");
    expect(text.includes("권경락 님") && text.includes("시험 편지"), `엽서: ${text.slice(0, 160)}`);
    const rect = await card.boundingBox();
    expect(rect && Math.abs(rect.width / rect.height - 100 / 148) < 0.01, `엽서 비율 100 × 148: ${JSON.stringify(rect)}`);
    await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
    await edit.getByRole("button", { name: "이 카드만 인쇄 · PDF" }).click();
    await page.waitForFunction(() => window.__printed === true, null, { timeout: 5000 });
    equal(await page.locator(".yc-print-root .yc-sheet .yc-slot").count(), 1, "엽서 한 칸");
    expect(await page.evaluate(() => document.body.classList.contains("yc-printing")), "인쇄 중 표시");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await page.waitForFunction(() => !document.querySelector(".yc-print-root") && !document.body.classList.contains("yc-printing"), null, { timeout: 5000 });
  });

  await check("연말 카드 대상자 — TBD 같은 자리 이름은 없고, 떠난 사람은 접혀 있다 (288) · 칩은 줄을 넘어도 첫 칩에 맞춘다 (287)", async () => {
    const roster = await api.get("/api/people");
    await api.put("/api/people", { people: [...roster.people, { name: "TBD" }, { name: "미정(신규)" }, { name: "연말퇴사", left_on: "2026-06-30", left_reason: "퇴사" }] });
    await go("#/skills?tab=people");
    await page.locator(".skills-tabs").getByRole("tab", { name: "연말카드" }).click();
    const list = page.locator(".yc-people");
    await list.locator("[data-testid=yc-left-toggle]").waitFor({ timeout: 8000 });
    let text = await list.innerText();
    expect(!text.includes("TBD") && !text.includes("미정(신규)") && !text.includes("연말퇴사"), `숨김: ${text.slice(0, 200)}`);
    expect(text.includes("떠난 사람 1명 숨김"), "떠난 사람 접기");
    await list.locator("[data-testid=yc-left-toggle]").click();
    text = await list.innerText();
    expect(text.includes("연말퇴사") && text.includes("퇴사"), "펼치면 보인다");
    const rows = page.locator(".yc-preview .pc-chip-row");
    for (let i = 0; i < await rows.count(); i++) {
      const lefts = await rows.nth(i).locator(".pc-chip").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
      const tops = await rows.nth(i).locator(".pc-chip").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      const lineStarts = lefts.filter((_, j) => j === 0 || tops[j] > tops[j - 1]);
      expect(new Set(lineStarts).size <= 1, `줄 첫 칩이 같은 자리: ${lineStarts}`);
    }
    await api.put("/api/people", { people: roster.people });
  });

  console.log("\n[81] 팀 역량 · 기술 스택 (TODO 284)");

  const openTeam = async () => {
    await go("#/skills?tab=people");
    await page.locator(".skills-tabs").getByRole("tab", { name: "팀역량" }).click();
    const box = page.locator("[data-testid=team-skills]");
    await box.locator("[data-testid=ts-summary]").waitFor({ timeout: 8000 });
    return box;
  };
  const openEvidence = async (box) => {
    if ((await box.locator("[data-testid=ts-evidence]").getAttribute("open")) === null) await box.locator("[data-testid=ts-evidence] > summary").click();
    await box.locator("[data-testid=ts-skill-map]").waitFor({ timeout: 5000 });
  };

  await check("[팀 역량] 맵 아래 질문 카드 다섯 — 순서 · 두 칸 · 번호 없음 · 근거 자료 · 데이터 점검은 접힘 (291 · 403)", async () => {
    const box = await openTeam();
    equal(await box.locator("[data-testid=ts-summary] .ts-kpi").count(), 5, "숫자 다섯");
    expect((await box.locator("[data-testid=ts-headline]").count()) === 1, "한 줄 결론");
    const order = await box.locator("[data-testid=ts-map], [data-testid=ts-summary], [data-testid^=ts-q-], [data-testid=ts-evidence], [data-testid=ts-completeness]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    equal(order.join(","), "ts-summary,ts-map,ts-q-strength,ts-q-weak,ts-q-risk,ts-q-growth,ts-q-actions,ts-evidence,ts-completeness", "카드 순서(405 — 올해 팀은 … 카드 → 맵 → 강점 · 약점, 변화 카드는 뺌)");
    const [a, b] = await Promise.all([box.locator("[data-testid=ts-q-strength]").boundingBox(), box.locator("[data-testid=ts-q-weak]").boundingBox()]);
    expect(a && b && Math.abs(a.y - b.y) < 4 && a.x < b.x, `두 칸: ${JSON.stringify([a, b])}`);
    const titles = await box.locator(".ts-q h3").allInnerTexts();
    expect(titles.length === 5 && titles.every((t) => !/^\d/.test(t.trim())), `번호 없음: ${titles}`);
    for (const id of ["ts-evidence", "ts-completeness"]) equal(await box.locator(`[data-testid=${id}]`).getAttribute("open"), null, `${id} 접힘`);
    // [근거 보기] — 근거 자료를 펼쳐 그 자리로
    await box.locator("[data-testid=ts-q-strength] .ts-more").click();
    await box.locator("[data-testid=ts-skill-map]").waitFor({ timeout: 5000 });
    // 413 — [역량 지도 →] 로 옮기면 제목이 머리 고정 줄 아래에 보인다(전에는 머리 밑에 숨었다)
    await page.waitForFunction(() => {
      const head = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
      const top = document.querySelector("[data-testid=ts-skill-map]")?.getBoundingClientRect().top ?? -1;
      // 헤더에 가리지 않고(헤더 아래) 화면 안에 보인다 — 끝 가까운 자리는 더 올라갈 수 없어 헤더 바로 아래가 아닐 수 있다
      return top >= head - 1 && top < window.innerHeight - 40;
    }, null, { timeout: 5000 });
    // 403 — 맵과 겹치는 네 상자 · 축마다 다섯 해는 뺐고, 중분류 지난해 ↔ 올해 표는 남는다
    expect((await box.locator("[data-testid=ts-change] .ts-change-table tbody tr").count()) >= 1, "근거 — 중분류 표");
    equal(await box.locator(".ts-change-box, [data-testid=ts-trend]").count(), 0, "근거 — 네 상자 · 다섯 해 없음");
    const toggle = box.locator(".ts-group-toggle").first();
    if (await toggle.count()) {
      const before = await box.locator(".ts-skill-line").count();
      await toggle.click();
      expect((await box.locator(".ts-skill-line").count()) > before, "중분류 줄을 누르면 역량이 펼쳐진다");
    }
  });

  await check("[팀 역량] 근거 자료 — 역량 지도 · 혼자만 가진 것, 이름 가리기 · 인쇄는 카드 한 장 (284 · 291)", async () => {
    const box = await openTeam();
    await openEvidence(box);
    for (const id of ["ts-skill-map", "ts-only-one", "ts-shape"]) equal(await box.locator(`[data-testid=${id}]`).count(), 1, id);
    equal(await box.locator("[data-testid=ts-stack], [data-testid=ts-new-by-year]").count(), 0, "403 — 기술 스택 · 처음 나온 해는 맵으로");
    expect((await box.locator("[data-testid=ts-completeness]").innerText()).includes("세는 경험"), "데이터 점검 줄");
    await box.locator("[data-testid=ts-completeness] > summary").click();
    const firstPerson = await box.locator(".ts-complete-table tbody th").first().innerText();
    await box.getByLabel("이름 가리기").check();
    const masked = await box.locator(".ts-complete-table tbody th").first().innerText();
    expect(masked.startsWith("팀원 A") && masked !== firstPerson, `이름 가리기: ${firstPerson} → ${masked}`);
    await box.getByLabel("이름 가리기").uncheck();
    await page.evaluate(() => { window.print = () => { window.__tsPrinted = true; }; });
    await box.getByRole("button", { name: "인쇄 · PDF" }).click();
    await page.waitForFunction(() => window.__tsPrinted === true, null, { timeout: 5000 });
    equal(await page.locator(".ts-print-root [data-testid=ts-q-strength]").count(), 1, "인쇄 — 질문 카드");
    equal(await page.locator(".ts-print-root [data-testid=ts-map]").count(), 1, "인쇄 — 맵도 위에");
    // 405 — 인쇄 맵은 viewBox 로 쪽 폭에 맞춰 줄어든다(화면 폭으로 그려 쪽 밖으로 나가던 것)
    expect(await page.locator(".ts-print-root [data-testid=ts-map-skills] svg").evaluate((el) => !!el.getAttribute("viewBox") && Number(el.getAttribute("width")) <= 700), "인쇄 맵 viewBox · 정한 폭");
    equal(await page.locator(".ts-print-root [data-testid=ts-evidence]").count(), 0, "인쇄 — 근거는 고를 때만");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await page.waitForFunction(() => !document.querySelector(".ts-print-root"), null, { timeout: 5000 });
    // 406 — 브라우저 인쇄(Ctrl+P)도 같은 인쇄 화면 — beforeprint 안에서 곧바로 그리고(맵은 화면 맵의 자료 그대로), afterprint 에 치운다
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    equal(await page.evaluate(() => document.body.classList.contains("ts-printing")), true, "Ctrl+P — 인쇄 화면으로");
    expect((await page.locator(".ts-print-root [data-testid=ts-map-word]").count()) > 0, "Ctrl+P — 맵 글자가 곧바로 있다");
    expect(await page.locator(".ts-print-root [data-testid=ts-map-skills] svg").evaluate((el) => !!el.getAttribute("viewBox")), "Ctrl+P — 맵 viewBox");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await page.waitForFunction(() => !document.querySelector(".ts-print-root") && !document.body.classList.contains("ts-printing"), null, { timeout: 5000 });
  });

  await check("403 — 역량 · 기술 맵: 강점 · 약점 위 가로 전체 · 두 맵 · 기간 단추 · 칩으로 좁히기 · 마우스 흐름 · 누르면 근거", async () => {
    const box = await openTeam();
    const map = box.locator("[data-testid=ts-map]");
    await map.locator("[data-testid=ts-map-word]").first().waitFor({ timeout: 8000 });
    const [m, q] = await Promise.all([map.boundingBox(), box.locator("[data-testid=ts-q-strength]").boundingBox()]);
    const whole = await box.boundingBox();
    expect(m && q && whole && m.y < q.y && m.width > whole.width * 0.9, `맵이 위 · 가로 전체: ${JSON.stringify([m, q])}`);
    const [ls, rs] = await Promise.all([map.locator("[data-testid=ts-map-skills]").boundingBox(), map.locator("[data-testid=ts-map-tools]").boundingBox()]);
    expect(ls && rs && Math.abs(ls.y - rs.y) < 4 && ls.x < rs.x, "왼쪽 역량 · 오른쪽 기술");
    expect((await map.locator("[data-testid=ts-map-summary]").innerText()).includes("새로 생김"), "맵 위 한 줄(변화 카드 대신)");
    // 서버 값과 글자 — 맵에 놓인 역량은 API 의 역량
    const data = await api.get("/api/team-skills/map");
    const placed = await map.locator("[data-testid=ts-map-skills] [data-testid=ts-map-word]").evaluateAll((els) => els.map((el) => el.getAttribute("data-name")));
    expect(placed.length > 0 && placed.every((n) => data.skills.some((s) => s.name === n)), `역량 글자: ${placed}`);
    // 기간 — 최근 3년 · 직접 입력
    await map.getByRole("button", { name: "최근 3년" }).click();
    await page.waitForResponse((r) => r.url().includes("/api/team-skills/map") && r.url().includes("start="), { timeout: 8000 }).catch(() => {});
    equal(await map.getByRole("button", { name: "최근 3년" }).getAttribute("aria-pressed"), "true", "3년 눌림");
    await map.getByRole("button", { name: "직접 입력" }).click();
    await map.locator("[data-testid=ts-map-custom] select").first().waitFor({ timeout: 5000 });
    equal(await map.locator("[data-testid=ts-map-custom] select").count(), 2, "시작 · 끝 해");
    await map.getByRole("button", { name: "최근 5년" }).click();
    // 칩으로 좁히기 — 고른 축의 글자만
    const tools = map.locator("[data-testid=ts-map-tools]");
    const before = await tools.locator("[data-testid=ts-map-word]").count();
    const chips = tools.getByRole("group").getByRole("button");
    if ((await chips.count()) > 2) {
      await chips.nth(1).click();
      expect((await tools.locator("[data-testid=ts-map-word]").count()) <= before, "칩으로 좁히면 같거나 적게");
      await chips.first().click();
    }
    // 마우스 — 흐름 · 누르면 근거
    const word = map.locator("[data-testid=ts-map-skills] [data-testid=ts-map-word]").first();
    await word.hover();
    await map.locator("[data-testid=ts-map-tip]").waitFor({ timeout: 5000 });
    expect((await map.locator("[data-testid=ts-map-tip]").innerText()).includes("처음"), "마우스 — 처음 나온 해");
    // 405 — 올린 글자만 진하게(나머지 흐리게) · 글자 크기는 축 글자(11px)부터 네 단계
    expect((await word.getAttribute("class")).includes("hover"), "올린 글자 표시");
    const sizes = await map.locator("[data-testid=ts-map-word]").evaluateAll((els) => els.map((el) => Number(el.getAttribute("font-size"))));
    expect(sizes.every((n) => n >= 10 && n <= 15), `글자 크기 10 ~ 15: ${sizes}`);
    await word.click();
    await map.locator("[data-testid=ts-map-uses]").waitFor({ timeout: 5000 });
    expect((await map.locator("[data-testid=ts-map-uses] li a").count()) >= 1, "누르면 근거 경험 · 과제");
    // 상태 색 — data-status 는 다섯 가지 중 하나
    const statuses = await map.locator("[data-testid=ts-map-word]").evaluateAll((els) => els.map((el) => el.getAttribute("data-status")));
    expect(statuses.every((s) => ["new", "up", "same", "down", "gone", "idle"].includes(s)), `상태: ${statuses}`);
  });

  await check("[팀 역량] 근거 자료 — 축별 모양 · 과제 분류 × 역량 · 목표 고치기 (284)", async () => {
    const box = await openTeam();
    await openEvidence(box);
    equal(await box.locator("[data-testid=ts-shape] .ts-shape-row").count(), 4, "축 넷");
    expect(await box.getByRole("group", { name: "과제 분류" }).getByRole("button").count() >= 1, "분류 칩");
    const targets = box.locator("[data-testid=ts-targets]");
    await targets.getByRole("button", { name: "목표 고치기" }).click();
    await targets.getByRole("button", { name: "+ 목표" }).click();
    await targets.locator('input[aria-label="목표 이름"]').last().fill("화면시험 목표 역량");
    await targets.locator('input[aria-label="목표 사람 수"]').last().fill("2");
    await targets.getByRole("button", { name: "저장", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=ts-q-weak]")?.textContent?.includes("화면시험 목표 역량"), null, { timeout: 8000 });
    await api.put("/api/team-skills/targets", { targets: [] });
  });

  await check("설정 → 보유 기술(도구) 사전 — 층 칩으로 거르고, 고치는 칸에 층 (284)", async () => {
    await go("#/settings?tab=class");
    const card = page.locator("[data-testid=tool-dictionary]");
    await card.waitFor({ timeout: 8000 });
    const chip = card.getByRole("group", { name: "층으로 거르기" }).getByRole("button", { name: /^언어/ });
    await chip.click();
    const names = await card.locator(".dict-item .dict-name").allInnerTexts();
    expect(names.includes("Python") && !names.includes("Excel"), `언어 층: ${names.slice(0, 10)}`);
    await card.locator('.dict-item[data-entry="Python"] .dict-line').click();
    equal(await card.locator('.dict-item[data-entry="Python"] input[aria-label="층"]').inputValue(), "언어", "고치는 칸의 층");
    await card.locator('.dict-item[data-entry="Python"] .dict-line').click();
  });

  await check("[팀 역량] 떠나면 무엇을 잃나 · 쓰임 알림 · 근거의 단단함 점 (292)", async () => {
    const box = await openTeam();
    expect((await box.locator("[data-testid=ts-notice]").innerText()).includes("평가 · 다른 사람과의 비교에 쓰지 않습니다"), "쓰임 알림");
    const pick = box.getByLabel("떠나면 무엇을 잃나");
    const options = await pick.locator("option").allInnerTexts();
    expect(options.length >= 2, `사람 목록: ${options}`);
    await pick.selectOption({ index: 1 });
    const leave = box.locator("[data-testid=ts-leave]");
    await leave.waitFor({ timeout: 5000 });
    expect((await leave.innerText()).includes("님이 떠나면"), "떠나면 — 요약 줄");
    await pick.selectOption("");
    equal(await box.locator("[data-testid=ts-leave]").count(), 0, "팀 전체 보기로 돌아옴");
  });

  console.log("\n[82] 자동 백업 띠는 관리자(서버 PC)만 (TODO 289)");

  await check("홈의 자동 백업 노란 띠 — 서버 PC 에는 뜨고, 팀장 PC 에는 뜨지 않는다 (289)", async () => {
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
      equal(await page.locator(".home-backup-warn").count(), 0, "팀장 PC — 띠 없음");
    } finally {
      await page.unroute("**/api/me");
      await page.unroute("**/api/settings/backup/status");
      await page.reload({ waitUntil: "networkidle" });
    }
  });

  console.log("\n[83] 들어갔다 돌아오기 — [← 돌아가기]가 온 곳으로 (TODO 293)");

  await check("이력 → 경험 → [← 이력] → [← 팀원 역량] — 경험을 거쳐도 이력의 돌아갈 곳이 그대로 (293)", async () => {
    const made = await api.post("/api/experiences", { person: "권경락", title: "돌아가기 시험 경험", kind: "업무" });
    await go(`#/person/${encodeURIComponent("권경락")}?back=skills`);
    const link = page.locator(`a[href^="#/experience/${made.id}"]`).first();
    await page.locator("[data-testid=experience-drafts-toggle], a[href^='#/experience/']").first().waitFor({ timeout: 8000 });
    if (!(await link.isVisible()) && await page.locator("[data-testid=experience-drafts-toggle]").count()) await page.locator("[data-testid=experience-drafts-toggle]").click();   // 초안은 접혀 있다
    await link.click();
    await page.waitForFunction((id) => location.hash.startsWith(`#/experience/${id}`), made.id, { timeout: 8000 });
    expect(decodeURIComponent(await page.evaluate(() => location.hash)).includes("back=person/"), "경험 주소에 온 곳");
    await page.locator("a.back").first().click();
    await page.waitForFunction(() => location.hash.startsWith("#/person/"), null, { timeout: 8000 });
    equal(decodeURIComponent(await page.evaluate(() => location.hash)), `#/person/권경락?back=skills`, "이력 — 처음 주소 그대로");
    // 경험 화면의 [← 이력] 이 사라지고 이력 화면이 다 그려질 때까지
    const ok = await page.waitForFunction(() => [...document.querySelectorAll("a.back")].some((el) => el.textContent.includes("팀원역량")), null, { timeout: 8000 }).then(() => true).catch(() => false);
    expect(ok, `이력의 돌아가기는 팀원역량: ${await page.locator("a.back").allInnerTexts()}`);
    await go("#/");   // 이력 화면을 떠난 뒤 지운다 — 보고 있는 목록이 막 사라진 파일을 읽지 않게
    await api.delete(`/api/experiences/${made.id}`).catch(() => undefined);
  });

  await check("거른 목록 → 과제(일지 탭) → 담당자 이력 → [← 과제] → [← 과제 목록] — 탭 · 거르기 그대로 (293)", async () => {
    const made = await api.post("/api/projects", { title: "돌아가기 시험 과제", owners: ["권경락"], status: "in_progress" });
    await go(`#/projects/${made.id}?tab=entries&back=${encodeURIComponent("projects?status=in_progress")}`);
    await page.locator('a[href^="#/person/"]').first().click();
    await page.waitForFunction(() => location.hash.startsWith("#/person/"), null, { timeout: 8000 });
    await page.locator("a.back").first().click();
    await page.waitForFunction(() => location.hash.startsWith("#/projects/"), null, { timeout: 8000 });
    expect((await page.evaluate(() => location.hash)).includes("tab=entries"), "보던 탭 그대로");
    await page.locator("a.back").first().click();
    await page.waitForFunction(() => location.hash.startsWith("#/projects?") || location.hash === "#/projects", null, { timeout: 8000 });
    equal(decodeURIComponent(await page.evaluate(() => location.hash)), "#/projects?status=in_progress", "거르던 목록으로");
  });

  await check("이름표가 없던 화면(설정 · 경험)에서 왔어도 그리로 — 과제 목록으로 새지 않는다 (293)", async () => {
    await go(`#/person/${encodeURIComponent("권경락")}?back=settings`);
    const back = page.locator("a.back").first();
    expect((await back.innerText()).includes("설정") && (await back.getAttribute("href")) === "#/settings", `설정: ${await back.innerText()}`);
    await go(`#/person/${encodeURIComponent("권경락")}?back=${encodeURIComponent("settings?tab=class")}`);
    equal(await page.locator("a.back").first().getAttribute("href"), "#/settings?tab=class", "설정 탭까지");
  });

  console.log("\n[84] 탭을 바꾼 직후의 링크 · 높이 통일 (TODO 294)");

  await check("[팀 역량] 탭에서 [사람별]로 바꾼 뒤 이력 링크 — 돌아갈 곳이 팀원 역량(사람별)이지 팀 역량 탭이 아니다 (294)", async () => {
    await go("#/skills?tab=people");
    await page.locator(".skills-tabs").getByRole("tab", { name: "팀역량" }).click();
    await page.locator("[data-testid=team-skills]").waitFor({ timeout: 8000 });
    await page.locator(".skills-tabs").getByRole("tab", { name: "사람별" }).click();
    const link = page.locator('a.person-link[href^="#/person/"]').first();
    await link.waitFor({ timeout: 8000 });
    // 주소를 고친 뒤 한 번 더 그린다 — 그 다시 그림까지 기다린다(사람이 누를 때는 이미 끝나 있다)
    await page.waitForFunction(() => decodeURIComponent(document.querySelector('a.person-link[href^="#/person/"]')?.getAttribute("href") ?? "").endsWith("back=skills?tab=people"), null, { timeout: 3000 }).catch(() => undefined);
    const href = decodeURIComponent(await link.getAttribute("href"));
    expect(href.endsWith("back=skills?tab=people"), `이력 링크: ${href}`);   // 303 — 사람별에도 탭 표시(처음 탭이 팀역량이라)
  });

  await check("단추 · 글 칸 · 고르기 상자 높이는 36px, 작은 단추 · 칩은 28px (294)", async () => {
    const odd = [];
    for (const screen of ["#/", "#/projects", "#/intakes", "#/skills", "#/settings", "#/settings?tab=class"]) {
      await go(screen);
      await page.waitForTimeout(500);
      odd.push(...await page.evaluate((where) => {
        const out = [];
        const big = "button:not([class]), button.ghost:not(.small), button.report:not(.small), button.attach-button, input[type=text], input[type=search], input[type=number], input[type=date], select";
        const small = "button.small, .copy-table, .button-link, .chip, .stat-chip, .dash-chip, .search-chip, .people-pill, .gap-chip";
        for (const [sel, want] of [[big, 36], [small, 28]]) {
          for (const el of document.querySelectorAll(sel)) {
            const r = el.getBoundingClientRect();
            if (!r.height || el.closest(".sortable, .view-tab, th, .ts-print-root, .yc-print-root")) continue;
            if (Math.round(r.height) !== want) out.push(`${where} ${el.tagName}.${el.className} ${Math.round(r.height)}≠${want} "${(el.innerText || el.value || "").slice(0, 12)}"`);
          }
        }
        return out;
      }, screen));
    }
    expect(odd.length === 0, `높이가 다른 것: ${odd.slice(0, 8).join(" | ")}`);
  });

  console.log("\n[85] 체험 자료 · 내 자료 (TODO 295) · 확정한 경험 잠금 (TODO 296)");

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
      // 다른 PC(팀장)에서는 안내만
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

  await check("팀원역량 (303) — 처음은 팀역량 탭 · TBD 는 어느 탭에도 없음 · 팀장은 면담 · 연말카드에서만 못 고름 · 면담 내용은 기본 펼침", async () => {
    const roster = await api.get("/api/people");
    const lead = roster.people.find((p) => !p.left_on && p.name !== "권경락")?.name ?? roster.people[0].name;
    const member = roster.people.find((p) => !p.left_on && p.name !== lead)?.name ?? "권경락";
    await api.put("/api/people", { people: [...roster.people.map((p) => ({ ...p, leader: p.name === lead })), { name: "TBD" }, { name: "미정(신규)" }] });
    const made = await api.post("/api/meetings", { person: member, date: "2026-03-02", summary: `펼침 시험 ${Date.now() % 10000}`, body: "면담 본문 — 기본으로 보여야 한다" });
    try {
      await go("#/skills");
      await page.reload();
      await page.locator(".skills-tabs [role=tab][aria-selected=true]").waitFor({ timeout: 8000 });
      equal((await page.locator(".skills-tabs [role=tab][aria-selected=true]").innerText()).trim(), "팀역량", "처음 여는 탭");
      // 사람별 · 기록 — TBD 없음, 팀장은 고를 수 있음
      for (const tab of ["사람별", "기록"]) {
        await page.locator(".skills-tabs").getByRole("tab", { name: tab }).click();
        const strip = page.locator(".skills-people-strip");
        await strip.waitFor({ timeout: 8000 });
        const text = await strip.innerText();
        expect(!text.includes("TBD") && !text.includes("미정(신규)"), `${tab} 사람 줄: ${text.slice(0, 160)}`);
        expect(await strip.locator(".people-pill", { hasText: lead }).isEnabled(), `${tab} 에서 팀장은 고를 수 있다`);
      }
      expect(!(await page.locator(".skills-table").innerText().catch(() => "")).includes("TBD"), "사람별 표에 TBD 없음");
      // 기록 탭에서 팀장을 고른 채 면담 탭으로 → 팀 전체로, 팀장 칩은 꺼짐
      await page.locator(".skills-people-strip .people-pill", { hasText: lead }).click();
      await page.locator(".skills-tabs").getByRole("tab", { name: "면담" }).click();
      const strip = page.locator(".skills-people-strip");
      await page.waitForFunction(() => document.querySelector(".skills-people-strip .people-pill.on")?.textContent?.includes("팀 전체"), null, { timeout: 8000 });
      expect(await strip.locator(".people-pill", { hasText: lead }).isDisabled(), "면담 탭의 팀장 칩은 꺼져 있다");
      expect(!(await strip.innerText()).includes("TBD"), "면담 탭에 TBD 없음");
      // 면담 내용은 기본 펼침 · [내용] 으로 접기
      await strip.locator(".people-pill", { hasText: member }).click();
      const item = page.locator(".meeting-item", { hasText: "펼침 시험" });
      await item.locator(".meeting-body").waitFor({ timeout: 8000 });
      await item.getByRole("button", { name: "내용" }).click();
      equal(await item.locator(".meeting-body").count(), 0, "[내용] 을 누르면 접힘");
      // 연말카드 — 팀장은 흐리게, 고를 수 없음 · TBD 없음
      await page.locator(".skills-tabs").getByRole("tab", { name: "연말카드" }).click();
      const yc = page.locator(".yc-people");
      await yc.waitFor({ timeout: 8000 });
      const leadButton = yc.locator(".yc-person", { hasText: lead });
      expect(await leadButton.isDisabled() && (await leadButton.innerText()).includes("카드 대상 아님"), "연말카드의 팀장");
      expect(!(await yc.innerText()).includes("TBD"), "연말카드에 TBD 없음");
    } finally {
      await api.delete(`/api/meetings/${made.id}`).catch(() => undefined);
      await api.put("/api/people", { people: roster.people });
    }
  });

  await check("도움말 — 검색 사용법: 기본 규칙 표 · 사례 열 · 요령 (304)", async () => {
    await go("#/help");
    const box = page.locator("[data-testid=help-search]");
    await box.waitFor({ timeout: 8000 });
    equal(await box.locator(".help-table tbody tr").count(), 5, "기본 규칙 다섯");
    equal(await box.locator(".help-cases dt").count(), 10, "사례 열");
    expect((await box.innerText()).includes("종류:활동 Python"), "팀원역량 찾기 사례");
  });

  await check("홈 '팀원이 고친 것' — [바뀐 곳] 미리보기 · 눌러 가면 띠와 바뀐 줄 · 본 것은 흐리게 (305)", async () => {
    const pid = seeded.projectA;
    const item = { at: "2026-11-17T09:30:00", name: "가팀원", action: "개요 수정", project_id: pid, project_title: "고친 곳 시험 과제", entry_id: null,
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
      await line.getByRole("button", { name: /바뀐 곳/ }).click();
      const preview = page.locator("[data-testid=edit-preview]");
      await preview.waitFor({ timeout: 8000 });
      await page.waitForFunction(() => !document.querySelector("[data-testid=edit-preview]")?.textContent?.includes("불러오는 중"), null, { timeout: 8000 });
      expect((await preview.innerText()).includes("더함 1줄 · 고침 1줄") && (await preview.innerText()).includes("고친 뒤 첫 줄"), `미리보기: ${await preview.innerText()}`);
      equal(await preview.locator(".edit-diff-old").count(), 1, "고치기 전 줄(취소선)");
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
      await page.locator("[data-testid=edit-line]").first().waitFor({ timeout: 8000 });
      expect(await page.locator("[data-testid=edit-line]").first().evaluate((el) => el.classList.contains("edit-seen")), "눌러 간 줄은 '확인함'(흐림)");
    } finally {
      await page.unroute("**/api/edits/recent");
      await page.unroute("**/api/edits/diff**");
    }
  });

  await check("팀역량 (292 2차) — 기록 남기기 · 보기 · [계획으로] → 계획 저장 → '계획 있음' · 면담 탭 육성 목표 → 사람별 칸", async () => {
    await go("#/skills?tab=team");
    await page.locator("[data-testid=ts-snapshots]").waitFor({ timeout: 10000 });
    const year = String(new Date().getFullYear());
    page.once("dialog", (d) => d.accept().catch(() => {}));
    await page.locator("[data-testid=ts-snapshot-save]").click();
    await page.waitForFunction(() => document.querySelector("[data-testid=ts-snapshot-save]")?.textContent?.includes("다시 남기기"), null, { timeout: 10000 });
    await page.locator("[data-testid=ts-snapshots] .link-button").first().click();
    const view = page.locator("[data-testid=ts-snapshot-view]");
    await view.waitFor({ timeout: 8000 });
    expect((await view.innerText()).includes("팀 역량 기록") && (await view.innerText()).includes("역량 — 가진 사람"), "기록 보기");
    await view.getByRole("button", { name: "닫기" }).click();
    // [계획으로] — 위험 카드에 단추가 있으면
    const add = page.locator("[data-testid=ts-q-risk] .ts-plan-add").first();
    if (await add.count()) {
      await add.click();
      const form = page.locator("[data-testid=ts-plan-form]");
      await form.waitFor({ timeout: 8000 });
      if (!(await form.getByLabel("배울 사람").inputValue())) {
        await form.getByLabel("배울 사람").selectOption({ index: 1 });
      }
      await page.locator("[data-testid=ts-plan-save]").click();
      await page.locator("[data-testid=ts-succession] tr[data-plan]").first().waitFor({ timeout: 8000 });
      await page.locator("[data-testid=ts-q-risk] .ts-plan-tag").first().waitFor({ timeout: 8000 });
      // 정리 — 시험이 남긴 계획을 지운다
      const id = await page.locator("[data-testid=ts-succession] tr[data-plan]").first().getAttribute("data-plan");
      await api.delete(`/api/team-skills/succession/${id}`);
    }
    // 육성 목표 — 면담 탭에서 사람을 고르면 카드
    await go("#/skills?tab=meetings&person=" + encodeURIComponent("권경락"));
    const card = page.locator("[data-testid=growth-card]");
    await card.waitFor({ timeout: 8000 });
    await card.getByRole("button", { name: /목표 적기|고치기/ }).click();
    await page.getByLabel("목표 1 역량").fill("시험 역량 하나");
    await page.locator("[data-testid=growth-save]").click();
    await page.waitForFunction(() => document.querySelector("[data-testid=growth-card]")?.textContent?.includes("1개 중"), null, { timeout: 8000 });
    await go("#/skills?tab=people");
    await page.locator("[data-testid=growth-cell]").first().waitFor({ timeout: 8000 });
    await api.put(`/api/growth/${encodeURIComponent("권경락")}/${year}`, { goals: [] });
  });

  await check("292 3차 — 과제의 필요 역량 · [후보 보기] · 교육 수요 · 효과 카드 · 역량 모양", async () => {
    const pid = seeded.projectA;
    await api.patch(`/api/projects/${pid}`, { need_skills: ["데이터 분석"] });
    await go(`#/projects/${pid}`);
    const line = page.locator("[data-testid=need-skills]");
    await line.waitFor({ timeout: 8000 });
    expect((await line.innerText()).includes("데이터 분석"), "필요 역량 칩");
    await line.getByRole("button", { name: /후보 보기/ }).click();
    await page.locator("[data-testid=candidates]").waitFor({ timeout: 8000 });
    await page.waitForFunction(() => !document.querySelector("[data-testid=candidates]")?.textContent?.includes("찾는 중"), null, { timeout: 8000 });
    // 319 — 띠지(팀장 · 담당)는 이름과 다른 칸, 모든 줄에서 같은 왼쪽 자리
    if (await page.locator(".candidates-table tbody tr").count()) {
      // 320 — 열 순서 · "역량 키우는 중"
      equal((await page.locator(".candidates-table thead th").allInnerTexts()).map((t) => t.replace(/\(.*\)/, "").trim()).join("|"), "구분|사람|맡은 진행 과제|가진 역량|역량 키우는 중", "열 순서");
      const lefts = await page.evaluate(() => [...document.querySelectorAll(".candidates-table .cand-marks .tag:first-child")].map((el) => Math.round(el.getBoundingClientRect().left)));
      expect(new Set(lefts).size <= 1, `띠지 시작 자리가 같다: ${lefts}`);
    }
    await go("#/skills?tab=team");
    await page.locator("[data-testid=ts-education]").waitFor({ timeout: 10000 });
    await go("#/skills?tab=meetings&person=" + encodeURIComponent("권경락"));
    await page.locator("[data-testid=person-shape]").waitFor({ timeout: 8000 });
    equal(await page.locator("[data-testid=person-shape] .shape-bars li").count(), 4, "축 넷");
    await api.patch(`/api/projects/${pid}`, { need_skills: [] });
  });

  await check("사람별 이력 (307 · 308) — 나의 한 해 · 역량 모양 한 줄 두 칸, 맡은 과제 한 칸 · 간격 16px, 개인 역량 강화 활동 두 칸", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await go(`#/person/${encodeURIComponent("권경락")}`);
    await page.locator("[data-testid=person-shape]").waitFor({ timeout: 8000 });
    const tops = await page.evaluate(() => [...document.querySelectorAll("[data-testid=person-year-row] > .card")].map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(tops.length === 2 && tops[0] === tops[1], `한 줄: ${tops}`);
    // 308 — 맡은 과제는 원래대로 한 칸, 나의 한 해 줄과 다음 카드 사이는 다른 카드 사이와 같은 16px
    const display = await page.evaluate(() => getComputedStyle(document.querySelector(".person-project-list")).display);
    equal(display, "flex", "맡은 과제는 한 칸(원래대로)");
    const gap = await page.evaluate(() => { const row = document.querySelector("[data-testid=person-year-row]"); const next = row.nextElementSibling; return Math.round(next.getBoundingClientRect().top - row.getBoundingClientRect().bottom); });
    equal(gap, 16, "나의 한 해 줄 ↔ 다음 카드 간격");
    const acts = await page.evaluate(() => { const el = document.querySelector(".person-activity-list"); return el ? getComputedStyle(el).gridTemplateColumns.split(" ").length : 2; });
    equal(acts, 2, "개인 역량 강화 활동 두 칸");
  });

  await check("화면의 주 단추(파랑)는 머리줄 오른쪽 (308) — 접수 [접수 등록] · 과제목록 [과제 추가]", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [hash, name] of [["#/intakes", "접수 등록"], ["#/projects", "과제 추가"]]) {
      await go(hash);
      const btn = page.locator(".page-head").getByRole("button", { name, exact: true });
      await btn.waitFor({ timeout: 8000 });
      const pos = await btn.evaluate((el) => { const head = el.closest(".page-head").getBoundingClientRect(); const r = el.getBoundingClientRect(); const desc = el.closest(".page-head").querySelector(".page-desc").getBoundingClientRect(); return { right: Math.round(head.right - r.right), bottomGap: Math.round(r.bottom - desc.bottom) }; });
      expect(pos.right <= 1, `${name} 오른쪽 끝: ${JSON.stringify(pos)}`);
      expect(Math.abs(pos.bottomGap) <= 12, `${name} 설명 줄과 같은 높이: ${JSON.stringify(pos)}`);
    }
  });

  await check("필요 역량 고르기 (309) — 추천(글에 나옴) · 적는 중 맞는 것 · 사전 전체 축별 · 누르면 넣고 다시 누르면 뺌", async () => {
    await go("#/projects?new=1");
    await page.waitForSelector("form .next-id-hint");
    await page.getByLabel("과제명").fill("수요 예측 모델링 시험");
    const input = page.getByLabel("필요 역량");
    await page.locator("[data-testid=need-suggest]").getByRole("button", { name: /예측 모델링/ }).waitFor({ timeout: 8000 });
    await input.fill("시뮬");
    await page.locator("[data-testid=need-typing]").getByRole("button", { name: /최적화·시뮬레이션/ }).click();
    equal(await input.inputValue(), "최적화·시뮬레이션", "적다 만 조각을 고른 이름으로");
    await page.locator("[data-testid=need-all] summary").click();
    const dict = (await (await fetch(`${BASE}/api/experiences/skills`)).json()).dictionary.length;
    equal(await page.locator("[data-testid=need-all] .tag-pick").count(), dict, "사전 전체가 다 보인다");
    await page.locator("[data-testid=need-all]").getByRole("button", { name: "제조 공정 이해", exact: true }).click();
    equal(await input.inputValue(), "최적화·시뮬레이션, 제조 공정 이해", "누르면 더함");
    await page.locator("[data-testid=need-all]").getByRole("button", { name: /최적화·시뮬레이션/ }).click();
    equal(await input.inputValue(), "제조 공정 이해", "고른 것을 다시 누르면 뺌");
    await page.locator("form").getByRole("button", { name: "취소" }).click();
  });

  await check("역량 입력 잇기 (310) — 활동의 관련 역량 · 배운 보유 기술 칩 · 역량 모양 '배운 것' · 목표 '교육 다녀옴' · 안 잡힌 회고 안내", async () => {
    const who = "권경락";
    const made = await (await fetch(`${BASE}/api/activities`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ person: who, kind: "education", title: "제약 우회 실습 310", date: "2026-10-01", skills: ["제약 우회"], tools: ["pytorch"] }) })).json();
    const madeId = (made.ids ?? made.items?.map((x) => x.id) ?? [made.id])[0];
    await fetch(`${BASE}/api/growth/${encodeURIComponent(who)}/2026`, { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ goals: [{ skill: "제약 우회", way: "교육" }] }) });
    try {
      await go(`#/person/${encodeURIComponent(who)}`);
      const chips = page.locator("[data-testid=activity-chips]", { hasText: "PyTorch" });
      await chips.first().waitFor({ timeout: 8000 });
      expect((await chips.first().innerText()).includes("제약 우회"), "관련 역량 칩");
      await page.locator("[data-testid=shape-learned]", { hasText: "제약 우회" }).first().waitFor({ timeout: 8000 });
      const hist = await (await fetch(`${BASE}/api/person-history?name=${encodeURIComponent(who)}`)).json();
      const pending = (hist.unconverted?.draft ?? 0) + (hist.unconverted?.none ?? 0);
      equal(await page.locator("[data-testid=person-unconverted]").count(), pending > 0 ? 1 : 0, "안 잡힌 회고 안내(있을 때만)");
      await go("#/skills?tab=meetings");
      await page.locator("[data-testid=growth-trained]").first().waitFor({ timeout: 8000 }).catch(() => {});
      const team = await (await fetch(`${BASE}/api/team-skills`)).json();
      await go("#/skills?tab=team");
      await page.locator("[data-testid=ts-summary]").waitFor({ timeout: 10000 });
      equal(await page.locator("[data-testid=ts-unconverted]").count(), (team.unconverted?.total ?? 0) > 0 ? 1 : 0, "팀역량의 안 잡힌 회고 줄");
      const goal = (await (await fetch(`${BASE}/api/growth?person=${encodeURIComponent(who)}&year=2026`)).json()).goals[0];
      expect(goal.trained?.length === 1 && goal.started === false, `목표의 교육 다녀옴(시작함으로 치지 않음): ${JSON.stringify(goal)}`);
    } finally {
      await fetch(`${BASE}/api/growth/${encodeURIComponent(who)}/2026`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ goals: [] }) });
      if (madeId) await fetch(`${BASE}/api/activities/${madeId}`, { method: "DELETE" });
    }
  });

  await check("연말 카드 (311) — 숫자 줄은 함께한 과제 · 동료 · 부서(마친 과제 · 중간 성과 없음), 날짜 칸 · 모든 카드에 같은 날짜", async () => {
    const made = await api.post("/api/projects", { title: "연말카드 311 과제", owners: ["권경락", "가팀원311"], status: "in_progress", start_date: "2026-03-02",
      partners: [{ team: "품질팀" }] });
    try {
      await go("#/skills?tab=people");
      await page.locator(".skills-tabs").getByRole("tab", { name: "연말카드" }).click();
      await page.locator("[data-testid=yc-edit]").waitFor({ timeout: 8000 });
      await page.locator(".yc-people").getByRole("button", { name: /권경락/ }).click();
      await page.waitForFunction(() => document.querySelector("[data-testid=yc-edit] h3")?.textContent?.includes("권경락"), null, { timeout: 8000 });
      const card = page.locator(".yc-preview [data-testid=postcard]");
      const text = await card.innerText();
      expect(text.includes("함께한 동료") && text.includes("함께한 부서"), `동료 · 부서 칸: ${text.slice(0, 120)}`);
      expect(!text.includes("마친 과제") && !text.includes("중간 성과"), "마친 과제 · 중간 성과는 없다");
      expect(text.includes("2026. 12."), "날짜 기본값");
      // 숫자 칸이 넷이어도 이름 옆 한 줄(두 줄로 접히지 않음)
      const tops = await page.evaluate(() => [...document.querySelectorAll(".yc-preview .pc-stats span")].map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(tops).size <= 1, `숫자 칸 한 줄: ${tops}`);
      // 과제명 — 카드에서만 줄이기
      const firstTitle = page.locator("[data-testid=yc-lines] input[aria-label$='카드 과제명']").first();
      if (await firstTitle.count()) {
        await firstTitle.fill("짧게 고친 과제명 311");
        await page.waitForFunction(() => document.querySelector(".yc-preview [data-testid=postcard]")?.textContent?.includes("짧게 고친 과제명 311"), null, { timeout: 4000 });
        await firstTitle.fill("");
      }
      await page.getByLabel("카드 날짜").fill("2026. 12. 24.");
      await page.waitForFunction(() => document.querySelector(".yc-preview [data-testid=postcard]")?.textContent?.includes("2026. 12. 24."), null, { timeout: 4000 });
      await page.locator("[data-testid=yc-sign-all]").click();          // 확인 창은 위의 page.on("dialog") 가 받는다
      await page.waitForFunction(() => document.querySelector("[data-testid=yc-edit]")?.textContent?.includes("모두의 날짜를"), null, { timeout: 8000 });
      const after = await api.get(`/api/yearcards/card?name=${encodeURIComponent("권경락")}&year=2026`);
      equal(after.signed_default, "2026. 12. 24.", "해의 기본 날짜");
    } finally {
      await fetch(`${BASE}/api/yearcards/signed-on`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ year: "2026", signed_on: "" }) });
      await fetch(`${BASE}/api/projects/${made.id}/archive`, { method: "POST" });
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
      // 이 창(A) — 과제 화면을 새로 열면 그 줄에 연필
      await go(`#/projects/${seeded.projectA}`);
      await page.locator(".timeline .entry").first().locator("[data-testid=pencil-badge]").waitFor({ timeout: 10000 });
      // 318 — A 가 [수정]을 누르면 편집기 대신 "읽기 모드" 안내(부드러운 잠금) → [그래도 고치기](확인 창은 위의 dialog 처리기가 받음)
      await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      const notice = page.locator("[data-testid=lock-notice]").first();
      await notice.waitFor({ timeout: 10000 });
      expect((await notice.innerText()).includes("읽기 모드로만 볼 수 있습니다"), "읽기 모드 안내");
      equal(await page.locator(".entry-editor").count(), 0, "편집기는 열리지 않는다");
      await notice.getByRole("button", { name: "그래도 고치기" }).click();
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

  await check("많아질 때 (316 · 315) — 과제목록 머리 고정 · 100줄이 안 되면 [더 보기] 없음 · 로드맵 [3년 · 5년 · 전체]", async () => {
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
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 고치기" }).click();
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

  await check("마크다운 2단계 (321) — 읽기 화면 할 일 체크 → 파일에 [x] · >> 로 과제 연결", async () => {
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
    // >> 과제 연결 — 편집 칸에서 >>공정 → 목록 → Enter
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
    const notice = page.locator("[data-testid=lock-notice]");
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 고치기" }).click();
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
    if (await notice.count()) await notice.getByRole("button", { name: "그래도 고치기" }).click();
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

  await check("떠난 사람 띠지 (323) — 홈 팀원별 성과 · 과제목록 담당자 거르기", async () => {
    const before = (await api.get("/api/people")).people;
    const owner = (await api.get("/api/projects")).flatMap((p) => p.owners)[0];
    try {
      await api.put("/api/people", { people: [...before.filter((p) => p.name !== owner).map((p) => ({ ...p })), { name: owner, left_on: "2026-01-02", left_reason: "퇴사" }] });
      await page.reload(); await page.waitForTimeout(800);
      await go("#/?tab=status&year=all");
      const row = page.locator(".home-member-table tbody tr", { has: page.getByRole("link", { name: owner, exact: true }) }).first();
      await row.waitFor({ timeout: 8000 });
      equal((await row.locator(".left-tag").innerText()).trim(), "퇴사", "팀원별 성과의 퇴사 띠지");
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
      await page.waitForTimeout(1200);
      await boxes.nth(1).click();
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
    // 331 — 맞는 것이 없으면 "조건에 맞는 과제가 없습니다" + [조건 지우기]
    await go("#/projects?year=all&q=&tag=%EC%97%86%EB%8A%94%ED%83%9C%EA%B7%B8xyz");
    await page.locator(".project-table").waitFor({ timeout: 8000 });
    const empty = page.locator(".project-table td.empty");
    expect((await empty.innerText()).includes("조건에 맞는 과제가 없습니다"), `빈 목록 안내: ${await empty.innerText()}`);
    await empty.getByRole("button", { name: "조건 지우기" }).click();
    await page.waitForTimeout(800);
    expect(await page.locator(".project-table tbody tr").count() > 1, "조건을 지우면 다시 보인다");
    // 332 — 과제 상세는 "진행일지"
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline").waitFor({ timeout: 8000 });
    equal(await page.getByText("수행 이력", { exact: false }).count(), 0, "수행 이력이라는 말 없음");
    // 333 — 첨부 목록을 못 불러오면 "0건"이 아니라 알림 + [다시 시도]
    const retry = page.locator(".entry-editor [data-testid=inline-retry]");
    await expectingFailures(["/attachments"], async () => {
      await page.route("**/api/entries/*/attachments", (route) => route.request().method() === "GET" ? route.fulfill({ status: 500, body: "{}" }) : route.continue());
      await page.locator(".timeline .entry").first().getByRole("button", { name: "수정" }).click();
      const notice = page.locator("[data-testid=lock-notice]");
      if (await notice.count()) await notice.getByRole("button", { name: "그래도 고치기" }).click();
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

  await check("2번 묶음 (335 · 338 · 339 · 340 · 341 · 342) — 첨부 최대 크기 · 마지막 보고 칸 · 번호 · 이름 찾기 · 머리 숫자 · 그룹 태그 정리 · 빠른 기간", async () => {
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
    // 338 — 보고 경과일순이면 "마지막 보고" 칸
    equal(await page.locator("[data-testid=last-report-cell]").count(), 0, "다른 정렬에는 없다");
    await page.locator(".filters select").filter({ has: page.locator("option[value=reported]") }).selectOption("reported");
    await page.locator("[data-testid=last-report-cell]").first().waitFor({ timeout: 8000 });
    expect(/D\+|미보고|년 넘음/.test(await page.locator("[data-testid=last-report-cell]").first().innerText()), "마지막 보고 칸의 내용");
    // 340 — 머리 숫자를 누르면 그 부분으로
    await go(`#/projects/${seeded.projectA}`);
    await page.locator(".timeline").waitFor({ timeout: 8000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator(".summary-bar").getByRole("button", { name: /건$/ }).first().click();
    await page.waitForTimeout(900);
    expect(await page.evaluate(() => window.scrollY) > 50, "눌러서 내려감");
    // 342 — 보고이력 [이번 달]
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
    expect((await labels.innerText()).includes("그룹") && (await labels.innerText()).includes("과제 태그"), "그룹 · 태그 정리 카드");
  });

  await check("345 · 346 · 347 — 남은 할 일 · 마감 바꾼 흔적과 까닭 · 보류 사유와 재검토일", async () => {
    const made = await api.post("/api/projects", { title: "흔적 시험 과제", status: "in_progress", start_date: "2026-01-05", due_date: "2026-06-30", body: "- [ ] 개요 할 일" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-02", title: "할 일 일지", body: "- [ ] 측정 다시\n- [x] 끝낸 것" });
    try {
      // 345 — 과제 머리 [남은 할 일 2건] → 펼치면 두 줄
      await go(`#/projects/${made.id}`);
      const toggle = page.locator("[data-testid=open-tasks-toggle]");
      await toggle.waitFor({ timeout: 8000 });
      equal((await toggle.innerText()).trim(), "2건", "남은 할 일 수");
      await toggle.click();
      const list = page.locator("[data-testid=open-task-list]");
      expect((await list.innerText()).includes("측정 다시") && (await list.innerText()).includes("개요 할 일"), `남은 할 일 목록: ${await list.innerText()}`);
      // 346 — [과제 정보 수정]에서 마감을 바꾸면 까닭 칸이 서고, 진행일지에 한 줄
      await page.getByRole("button", { name: "과제 정보 수정" }).click();
      const form = page.locator(".project-form");
      await form.locator('input[type=date]').nth(1).fill("2026-09-30");
      // 349 — 까닭 칸은 마감일과 같은 줄에(바로 옆), 나타날 때 표시
      const sameRow = await form.getByLabel("바꾼 까닭").evaluate((el) => {
        const row = el.closest(".form-row");
        return Boolean(row && [...row.querySelectorAll('input[type=date]')].some((d) => d.value === "2026-09-30"));
      });
      expect(sameRow, "까닭 칸이 마감일 옆에");
      equal(await form.locator(".reason-appear").count(), 1, "나타난 칸 표시");
      await form.getByLabel("바꾼 까닭").fill("설비 납기 지연");
      await form.locator("button[type=submit]").click();
      await page.waitForTimeout(1200);
      const entries = await api.get(`/api/projects/${made.id}/entries`);
      const moved = entries.find((e) => e.title === "(마감) 2026-06-30 → 2026-09-30");
      expect(moved && moved.body.includes("설비 납기 지연"), `마감 흔적: ${entries.map((e) => e.title)}`);
      expect((await page.locator(".meta-line").allInnerTexts()).some((t) => t.includes("처음 마감 2026-06-30")), "처음 마감 표시");
      // 347 — 보류로 바꾸면 사유 · 재검토일 칸, 홈에 재검토일 지난 보류
      await page.getByRole("button", { name: "과제 정보 수정" }).click();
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
      expect((await review.innerText()).includes("흔적 시험 과제"), `재검토일 지난 보류: ${await review.innerText()}`);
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

  await check("353 — 과제 목록에서 여러 개를 골라 상태 · 태그를 한꺼번에 바꾼다", async () => {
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
    const made = await api.post("/api/projects", { title: "되돌리기 시험 과제", status: "in_progress" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-03-02", title: "되돌릴 일지", body: "내용" });
    try {
      await go(`#/projects/${made.id}`);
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

  await check("355 — 명부 카드: [찾기] 한 줄 · 첫 줄 명부 | 명부에 없는 이름, 둘째 줄 가로 전체 오늘 접속한 주소", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ name: `배치시험${i + 1}` }));
    const before = await api.get("/api/people");
    await api.put("/api/people", { people: [...before.people, ...many] });
    await page.route("**/api/people/visitors", (route) => route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ items: [{ ip: "10.0.0.37", last_at: "2026-11-30T11:40:00", requests: 3, name: "" }] }) }));
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await go("#/settings");
      const card = page.locator(".card", { hasText: "담당자 명부" }).first();
      const visitors = card.locator(".people-visitors");
      await visitors.waitFor({ timeout: 8000 });
      const box = async (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; });
      const find = await box(card.locator(".people-find"));
      expect(find.height < 44, `찾기가 두 줄: ${find.height}px`);
      const main = await box(card.locator(".people-main"));
      const unreg = await box(card.locator("[data-testid=unregistered]"));
      const wide = await box(visitors);
      expect(Math.abs(main.top - unreg.top) < 2, "명부와 명부에 없는 이름이 같은 줄");
      expect(wide.top >= Math.max(main.bottom, unreg.bottom) - 1, "오늘 접속한 주소는 그 아래 줄");
      expect(Math.abs(wide.left - main.left) < 2 && Math.abs(wide.right - unreg.right) < 2, "오늘 접속한 주소는 두 단을 합친 폭");
    } finally {
      await page.unroute("**/api/people/visitors");
      await api.put("/api/people", { people: before.people });
    }
  });

  await check("356 ~ 366 — 4번 묶음: 정렬 · 검색 ↑↓ · 창 Esc · 인쇄 · 접수 통계 · 회신 문구 · 팀원 요청 · 팀 성과 정리 · 한도", async () => {
    // 364 — 서버가 입력 한도를 알려 준다
    const meta = await api.get("/api/meta");
    equal(meta.limits.title, 100, "제목 한도");
    // 357 — 홈 팀원별 표: [담당 과제] 머리를 누르면 많은 사람부터
    await go("#/?tab=status");
    const memberTable = page.locator(".home-member-table").filter({ has: page.getByRole("button", { name: /담당 과제/ }) }).first();
    await memberTable.waitFor({ timeout: 8000 });
    await memberTable.getByRole("button", { name: /담당 과제/ }).click();
    const totals = (await memberTable.locator("tbody tr td:nth-child(2)").allInnerTexts()).map((t) => Number(t.trim()) || 0);
    expect(totals.every((n, i) => i === 0 || totals[i - 1] >= n), `담당 과제 많은 순: ${totals}`);
    await page.evaluate(() => localStorage.removeItem("sort:home-members"));
    // 358 — 검색 미리보기 ↑↓ · Enter
    await go("#/projects");
    const search = page.locator(".search-box input");
    await search.fill("공정");
    await page.locator("[data-testid=search-preview] .search-preview-item").first().waitFor({ timeout: 8000 });
    await search.press("ArrowDown");
    equal(await page.locator(".search-preview-item.picked").count(), 1, "↓ 로 첫 줄 고름");
    const href = await page.locator(".search-preview-item.picked").getAttribute("href");
    await search.press("Enter");
    await page.waitForTimeout(600);
    expect(page.url().endsWith(href), `고른 줄로 감: ${page.url()} / ${href}`);
    // 359 — 인쇄 모양: 머리 · 단추를 숨긴다 · 보고 편집기에 [이 보고 인쇄]
    await page.emulateMedia({ media: "print" });
    expect(!(await page.locator(".app-header").isVisible()), "인쇄 때 머리 숨김");
    await page.emulateMedia({ media: "screen" });
    const report = (await api.get("/api/reports?state=frozen"))[0];
    await go(`#/projects/${report.project_id}?report=${report.id}`);
    await page.locator("[data-testid=report-print]").waitFor({ timeout: 8000 });
    // 367 — 인쇄 때 보고 이력 줄은 글로 남는다(예전: 단추를 모두 숨겨 빈 줄만)
    await page.emulateMedia({ media: "print" });
    expect(await page.locator(".report-list li .report-date").first().isVisible(), "인쇄 때 보고 이력 날짜");
    equal(await page.locator(".report-list li button.danger:visible").count(), 0, "인쇄 때 삭제 단추는 숨김");
    await page.emulateMedia({ media: "screen" });
    // 361 — 접수 통계
    await go("#/intakes");
    await page.locator("[data-testid=intake-stats-toggle]").click();
    const stats = page.locator("[data-testid=intake-stats]");
    await stats.getByText("해마다").waitFor({ timeout: 8000 });
    expect((await stats.innerText()).includes("요청 팀별"), "팀별 표");
    // 362 — 회신 문구 복사
    const rejected = await api.post("/api/intakes", { title: "회신 시험 접수", leader: "현업이", received_on: "2026-10-01" });
    await api.post(`/api/intakes/${rejected.id}/status`, { status: "rejected", note: "효과가 작아 이번에는 보류" });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await go(`#/intakes/${rejected.id}`);
    await page.locator("[data-testid=reply-copy]").click();
    await page.locator("[data-testid=toast-info]", { hasText: "회신 문구를 복사했습니다" }).waitFor({ timeout: 8000 });
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.includes("현업이님") && copied.includes("사유: 효과가 작아"), `회신 문구: ${copied}`);
    // 360 — 공통 창: Esc 로 닫히고 연 단추로 포커스가 돌아간다
    const before = await api.get("/api/people");
    const gone = await api.post("/api/projects", { title: "창 시험 과제", status: "in_progress", owners: ["창시험인"] });
    await api.put("/api/people", { people: [...before.people, { name: "창시험인", left_on: "2026-09-30", left_reason: "전배" }] });
    try {
      await go("#/settings");
      const opener = page.locator('tr[data-name="창시험인"]').getByRole("button", { name: "넘기기" });
      await opener.click();
      await page.locator("[data-testid=handover-dialog]").waitFor({ timeout: 5000 });
      await page.keyboard.press("Escape");
      equal(await page.locator("[data-testid=handover-dialog]").count(), 0, "Esc 로 닫힘");
      expect(await opener.evaluate((el) => el === document.activeElement), "연 단추로 포커스");
    } finally {
      await api.put("/api/people", { people: before.people });
      await api.patch(`/api/projects/${gone.id}`, { status: "dropped" });
    }
    // 365 — 요청이 팀장 홈에 서고 [그대로 두기]로 내려간다
    const asked = await api.post("/api/projects", { title: "요청 시험 과제", status: "in_progress" });
    await api.post(`/api/projects/${asked.id}/request`, { kind: "done", note: "검증 끝" });
    try {
      await go("#/");
      const requests = page.locator("[data-testid=home-member-requests]");
      await requests.waitFor({ timeout: 8000 });
      expect((await requests.innerText()).includes("요청 시험 과제"), "홈 팀원 요청");
      await requests.locator("li", { hasText: "요청 시험 과제" }).getByRole("button", { name: "그대로 두기" }).click();
      await page.locator("[data-testid=toast-info]", { hasText: "요청을 내렸습니다" }).waitFor({ timeout: 8000 });
      equal((await api.get("/api/projects/requests/pending")).items.length, 0, "요청이 내려감");
    } finally {
      await api.patch(`/api/projects/${asked.id}`, { status: "dropped" });
    }
    // 368 · 369 — 보고 탭: 요일과 기준 주기가 한 줄, 기준 주기를 고치면 저장된다
    await go("#/settings?tab=report");
    const dayTop = await page.locator(".settings-grid > .card").first().evaluate((el) => el.getBoundingClientRect().top);
    const cycleCard = page.locator("[data-testid=report-cycle-card]");
    equal(Math.round(await cycleCard.evaluate((el) => el.getBoundingClientRect().top)), Math.round(dayTop), "기준 주기 카드가 요일 카드 옆");
    await cycleCard.locator("input").fill("14");
    await cycleCard.getByRole("button", { name: "저장" }).click();
    await cycleCard.locator(".notice").waitFor({ timeout: 8000 });
    equal((await api.get("/api/meta")).report_cycle_days, 14, "기준 주기 14일 저장");
    await api.put("/api/settings", { report_cycle_days: 7 });
    // 366 — 팀 성과 정리
    await go("#/settings?tab=report");
    const card = page.locator("[data-testid=team-summary-card]");
    await card.locator("select").selectOption("2026");
    await card.getByRole("button", { name: "만들기" }).click();
    const preview = page.locator("[data-testid=team-summary-preview]");
    await preview.waitFor({ timeout: 8000 });
    expect((await preview.innerText()).includes("2026년 팀 성과 정리") && (await preview.innerText()).includes("담당자별"), "팀 성과 정리 미리보기");
  });

  await check("370 ~ 373 — 팀장 메모와 답 · 과제 하나 되살리기 · 설정 찾기 · 좁은 창 메뉴", async () => {
    const made = await api.post("/api/projects", { title: "메모 시험 과제", status: "in_progress" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "메모 받을 일지", body: "측정함" });
    try {
      // 370 — [메모] → 본문 끝 인용 줄, [답하기] → 답 줄
      await go(`#/projects/${made.id}`);
      const entry = page.locator("li.entry", { hasText: "메모 받을 일지" });
      await entry.waitFor({ timeout: 8000 });
      page.removeAllListeners("dialog");
      page.once("dialog", (dialog) => dialog.accept("측정 온도는?"));
      await entry.locator("[data-testid=entry-memo]").click();
      await entry.getByText("측정 온도는?").waitFor({ timeout: 8000 });
      page.once("dialog", (dialog) => dialog.accept("25도입니다"));
      await entry.locator("[data-testid=entry-memo-answer]").click();
      await entry.getByText("25도입니다").waitFor({ timeout: 8000 });
      equal(await entry.locator("[data-testid=entry-memo-answer]").count(), 0, "답한 뒤 [답하기] 가 사라진다");
      page.on("dialog", (dialog) => dialog.accept());
      // 371 — 과제 백업 ZIP 을 올려 새 번호로 되살린다
      const zip = Buffer.from(await (await fetch(`${BASE}/api/projects/${made.id}/export?format=backup`)).arrayBuffer());
      await go("#/settings?tab=backup");
      const card = page.locator("[data-testid=restore-project-card]");
      await card.locator("[data-testid=restore-project-file]").setInputFiles({ name: "과제-백업.zip", mimeType: "application/zip", buffer: zip });
      await card.getByText("같은 번호 있음").waitFor({ timeout: 8000 });
      await card.locator("[data-testid=restore-project-apply]").click();
      await card.locator(".notice").waitFor({ timeout: 8000 });
      expect((await card.locator(".notice").innerText()).includes("새 번호"), `되살린 결과: ${await card.locator(".notice").innerText()}`);
      const copies = (await api.get("/api/projects")).filter((p) => p.title === "메모 시험 과제");
      equal(copies.length, 2, "원래 것과 되살린 것");
      for (const copy of copies) if (copy.id !== made.id) await api.patch(`/api/projects/${copy.id}`, { status: "dropped" });
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
    // 372 — 설정 찾기: 모든 묶음에서 그 말이 든 카드만
    await go("#/settings");
    const find = page.locator("[data-testid=settings-find] input");
    await find.fill("면담 주기");
    await page.waitForTimeout(600);
    const shown = await page.locator(".settings-grid > .card:visible").count();
    expect(shown >= 1, `찾은 카드 수: ${shown}`);
    expect((await page.locator(".settings-grid > .card:visible").first().innerText()).includes("면담"), "면담 카드가 보인다");
    await find.fill("백업 폴더");
    await page.waitForTimeout(600);
    expect(await page.locator(".settings-grid[data-group-label='보관과 백업']:visible").count() === 1, "다른 묶음(보관과 백업)의 카드도 찾는다");
    await find.fill("");
    // 373 — 넓은 창에는 [메뉴 ▾] 가 없다(375 때 고침 — 넓은 창에도 보였다)
    expect(!(await page.locator("[data-testid=nav-toggle]").isVisible()), "넓은 창의 메뉴 단추");
    // 373 — 좁은 창: 메뉴가 [메뉴 ▾] 하나로 접히고 머리 고정이 풀린다
    await page.setViewportSize({ width: 900, height: 900 });
    try {
      await go("#/projects");
      const toggle = page.locator("[data-testid=nav-toggle]");
      expect(await toggle.isVisible(), "메뉴 단추");
      expect(!(await page.locator("#main-nav").isVisible()), "접힌 메뉴");
      equal(await page.locator(".app-header").evaluate((el) => getComputedStyle(el).position), "static", "머리 고정 풂");
      await toggle.click();
      await page.locator("#main-nav").getByRole("link", { name: "과제접수" }).click();
      await page.waitForTimeout(500);
      expect(page.url().includes("#/intakes"), "펼친 메뉴로 이동");
      expect(!(await page.locator("#main-nav").isVisible()), "고르면 다시 접힌다");
    } finally {
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });

  await check("375 ~ 377 — 접속 현황(관리자 탭) · 과제 상세 일지만 다시 읽기", async () => {
    // 375 — 서버 PC 의 설정에 [접속 현황] 탭, 숫자 칸 · 차트 · 보안 · 사람 · 원본
    await go("#/settings?tab=access");
    const board = page.locator("[data-testid=access-dashboard]");
    await board.locator("[data-testid=ax-kpis]").waitFor({ timeout: 15000 });
    equal(await board.locator(".ax-kpi").count(), 6, "숫자 칸 여섯");
    equal(await board.locator("[data-testid=ax-security] li").count(), 5, "보안 규칙 다섯");
    expect(await board.locator("[data-testid=ax-log]").isVisible(), "접속 기록 표");
    expect((await board.locator("[data-testid=ax-csv]").getAttribute("href")).startsWith("/api/access-stats/log.csv"), "CSV 링크");
    await board.getByRole("button", { name: "30일" }).click();
    await page.waitForTimeout(600);
    expect((await board.innerText()).includes("날마다 요청"), "기간을 바꿔도 그려진다");
    // 376 — 일지에 메모를 달면 일지만 다시 읽는다(보고 · 첨부 목록은 다시 받지 않는다)
    const made = await api.post("/api/projects", { title: "다시 읽기 시험", status: "in_progress" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "읽기 일지", body: "본문" });
    try {
      await go(`#/projects/${made.id}`);
      const entry = page.locator("li.entry", { hasText: "읽기 일지" });
      await entry.waitFor({ timeout: 8000 });
      const asked = [];
      const watch = (req) => { const u = new URL(req.url()); if (u.pathname.startsWith(`/api/projects/${made.id}`)) asked.push(u.pathname); };
      page.on("request", watch);
      page.removeAllListeners("dialog");
      page.once("dialog", (dialog) => dialog.accept("다시 읽기?"));
      await entry.locator("[data-testid=entry-memo]").click();
      await entry.getByText("다시 읽기?").waitFor({ timeout: 8000 });
      page.off("request", watch);
      expect(asked.some((p) => p.endsWith("/entries")), `일지는 다시 읽는다: ${asked}`);
      expect(!asked.some((p) => p.endsWith("/reports") || p.endsWith("/attachments")), `보고 · 첨부는 다시 받지 않는다: ${asked}`);
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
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
    expect(await page.locator(".home-week .wk-col-title").count() >= 1, "단 이름");
  });

  await check("382 · 383 — 인쇄 때 보고 본문을 펼친다 · 메모 줄마다 [수정] · [삭제]", async () => {
    // 382 — 보고 본문은 화면에서는 숨고, 인쇄 때만 보인다
    const report = (await api.get("/api/reports?state=frozen"))[0];
    const full = await api.get(`/api/reports/${report.id}`);
    await go(`#/projects/${report.project_id}`);
    const printBody = page.locator(".report-list .report-print-body").first();
    await page.locator(".report-list li").first().waitFor({ timeout: 8000 });
    expect(!(await printBody.isVisible()), "화면에서는 보고 본문이 숨어 있다");
    await page.emulateMedia({ media: "print" });
    expect(await printBody.isVisible(), "인쇄 때 보고 본문이 보인다");
    const firstLine = (full.body || "").split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find((l) => l.length > 3) || "";
    expect(!firstLine || (await page.locator(".report-list .report-print-body").allInnerTexts()).join(" ").includes(firstLine.slice(0, 8)), `보고 본문: ${firstLine}`);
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
      page.removeAllListeners("dialog");
      page.once("dialog", (dialog) => dialog.accept("고친 메모"));
      await thread.locator("[data-testid=memo-edit]").first().click();
      await thread.getByText("고친 메모").waitFor({ timeout: 8000 });
      equal(await thread.getByText("오타 메모").count(), 0, "옛 글이 사라짐");
      page.once("dialog", (dialog) => dialog.accept());
      await thread.locator("[data-testid=memo-delete]").first().click();
      await page.waitForTimeout(1200);
      equal(await item.locator("[data-testid=memo-thread]").count(), 0, "지우면 메모 칸이 사라짐");
      expect((await api.get(`/api/entries/${entry.id}`)).body.trim() === "본문 줄", "본문만 남음");
    } finally {
      page.removeAllListeners("dialog");
      page.on("dialog", (dialog) => dialog.accept());
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("385 — Ctrl+S 는 어느 편집기에서나 저장(설정 카드 · 과제 정보 폼 · 저장 단추 없는 칸)", async () => {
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
    // 과제 정보 수정(폼) — 폼을 낸다
    const made = await api.post("/api/projects", { title: "단축키 시험 과제", status: "in_progress" });
    try {
      await go(`#/projects/${made.id}`);
      await page.getByRole("button", { name: "과제 정보 수정" }).click();
      const title = page.locator("form input").first();
      await title.waitFor({ timeout: 8000 });
      const titleInput = page.locator("form").getByLabel(/^과제명/).first();
      const target = (await titleInput.count()) ? titleInput : title;
      await page.waitForTimeout(1000);   // 폼이 과제 값을 채운 뒤에 고친다
      await target.fill("단축키로 저장한 과제");
      await target.press("Control+s");
      for (let i = 0; i < 40 && (await api.get(`/api/projects/${made.id}`)).title !== "단축키로 저장한 과제"; i += 1) await page.waitForTimeout(200);
      equal((await api.get(`/api/projects/${made.id}`)).title, "단축키로 저장한 과제", "Ctrl+S 로 과제 정보 저장");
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

  await check("386 · 387 — 팀원역량 기록에 자료 첨부(끌어다 놓기 포함) · 목록 줄에 보임 · 지우기", async () => {
    const made = await api.post("/api/activities", { person: "권경락", date: "2026-09-15", kind: "education", title: "첨부 시험 교육" });
    try {
      await go("#/skills?tab=records");
      const row = page.locator("li", { hasText: "첨부 시험 교육" }).first();
      await row.waitFor({ timeout: 8000 });
      await row.getByRole("button", { name: "수정" }).first().click();
      await page.locator("[data-testid=activity-file-input]").setInputFiles({ name: "수료증.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 386") });
      const box = page.locator(".activity-files.editing");
      await box.locator("a", { hasText: "수료증.pdf" }).waitFor({ timeout: 8000 });
      // 387 — 끌어다 놓기(첨부 칸 · 수정 칸 어디든)
      for (const [where, name] of [[".activity-files.editing", "끌어온.pdf"], [".activity-form h2", "수정칸에.pdf"]]) {
        const dt = await page.evaluateHandle((n) => { const d = new DataTransfer(); d.items.add(new File(["%PDF " + n], n, { type: "application/pdf" })); return d; }, name);
        await page.locator(where).first().dispatchEvent("dragover", { dataTransfer: dt });
        await page.locator(where).first().dispatchEvent("drop", { dataTransfer: dt });
        await box.locator("a", { hasText: name }).waitFor({ timeout: 8000 });   // 링크(올라간 파일) — "○○ 올리는 중…" 안내 글이 아니라
      }
      await page.getByRole("button", { name: "취소" }).click();
      const link = row.locator(".activity-files:not(.editing) a", { hasText: "수료증.pdf" });
      await link.waitFor({ timeout: 8000 });
      const got = await fetch(BASE + (await link.getAttribute("href")));
      equal(got.status, 200, "첨부 열기");
      equal((await got.text()).slice(0, 8), "%PDF-1.4", "첨부 내용");
      // 지우기 — 고치는 자리의 [×]
      await row.getByRole("button", { name: "수정" }).first().click();
      await page.locator(".activity-files.editing").getByRole("button", { name: "수료증.pdf 지우기" }).click();
      for (let i = 0; i < 40 && (await api.get(`/api/activities/${made.id}/attachments`)).length > 2; i += 1) await page.waitForTimeout(200);
      equal((await api.get(`/api/activities/${made.id}/attachments`)).length, 2, "하나 지운 뒤 2개(끌어온 둘)");
      await page.getByRole("button", { name: "취소" }).click();
    } finally {
      await fetch(`${BASE}/api/activities/${made.id}`, { method: "DELETE" });
    }
  });

  await check("388 — 홈 다가오는 팀원 일정의 오늘 일정을 누르면 예정만 목록에 그 기록이 보인다", async () => {
    const made = await api.post("/api/activities", { person: "권경락", date: FIXED_TODAY, kind: "education", title: "오늘 가는 교육 388" });
    try {
      await go("#/");
      await page.locator(".home-upcoming").first().waitFor({ timeout: 8000 });
      await openUpcoming(); // 3줄을 넘으면 "나머지 n건 ▾" 안에 있다 (249 ④)
      const link = page.locator(".home-upcoming a", { hasText: "오늘 가는 교육 388" });
      await link.waitFor({ timeout: 8000 });
      await link.click();
      await page.waitForTimeout(1200);
      expect(page.url().includes("when=planned"), `예정만으로 건넴: ${page.url()}`);
      await page.locator(".activity-planned", { hasText: "오늘 가는 교육 388" }).first().waitFor({ timeout: 8000 });
    } finally {
      await fetch(`${BASE}/api/activities/${made.id}`, { method: "DELETE" });
    }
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

  await check("391 · 392 — 같은 행사는 홈에 한 줄(이름 나란히) · 한 사람 고치면 행사 정보는 모두에게 · 저장할 과제는 편집기 단추 줄에", async () => {
    const day = new Date(Date.parse(`${FIXED_TODAY}T00:00:00Z`) + 5 * 864e5).toISOString().slice(0, 10);
    const made = await api.post("/api/activities", { person: "권경락, 김현우", date: day, kind: "education", title: "391 함께 교육" });
    const one = (await api.post("/api/projects", { title: "392 1단계", status: "in_progress" })).id;
    const two = (await api.post("/api/projects", { title: "392 2단계", status: "planned", predecessors: [one] })).id;
    try {
      await go("#/");
      await page.locator(".home-upcoming").first().waitFor({ timeout: 8000 });
      await openUpcoming();
      const lines = page.locator(".home-upcoming li", { hasText: "391 함께 교육" });
      equal(await lines.count(), 1, "홈에 한 줄");
      expect((await lines.innerText()).includes("(2명)"), `이름 나란히: ${await lines.innerText()}`);
      // 한 사람 것을 고치면(함께 적용 기본 켬) 장소가 두 기록 모두에
      await api.patch(`/api/activities/${made.ids[0]}`, { place: "본사 교육장", apply_to_event: true });
      const rows = (await api.get("/api/activities")).filter((row) => row.title === "391 함께 교육");
      expect(rows.length === 2 && rows.every((row) => row.place === "본사 교육장"), "행사 정보 함께");
      // 392 — 저장할 과제가 편집기 카드의 단추 줄 안, 고르면 [저장] 글이 바뀐다
      await go(`#/projects/${one}`);
      await page.getByRole("button", { name: "기록 추가" }).click();
      const pick = page.locator(".entry-editor .form-actions [data-testid=entry-save-to] select");
      await pick.waitFor({ timeout: 8000 });
      await pick.selectOption(two);
      expect((await page.locator(".entry-editor .form-actions button").last().innerText()).includes(`${two}에 저장`), "저장 단추 글");
      await page.locator(".entry-editor input").nth(1).fill("392 다음 단계로 바로");
      await page.locator(".entry-editor .form-actions button").last().click();
      for (let i = 0; i < 40 && (await api.get(`/api/projects/${two}/entries`)).length === 0; i += 1) await page.waitForTimeout(200);
      equal((await api.get(`/api/projects/${two}/entries`)).length, 1, "고른 과제에 저장");
    } finally {
      for (const id of made.ids) await fetch(`${BASE}/api/activities/${id}`, { method: "DELETE" });
      await api.patch(`/api/projects/${two}`, { status: "dropped" });
      await api.patch(`/api/projects/${one}`, { status: "dropped" });
    }
  });

  await check("393 · 394 — 같은 날 일지는 나중에 쓴 것이 위 · 작성 / 수정 일시", async () => {
    const made = await api.post("/api/projects", { title: "393 같은 날 과제", status: "in_progress" });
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
      expect(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} 작성$/.test(await stamp()), `작성 일시: ${await stamp()}`);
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
      expect(/작성 \/ \d{4}-\d{2}-\d{2} \d{2}:\d{2} 수정$/.test(await stamp()), `수정 일시: ${await stamp()} (API ${after?.created_at} / ${after?.updated_at})`);
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("395 — 확정 보고는 2단 그대로 왼쪽 단(반쪽 폭)에서 읽고, 쓰는 초안만 넓게", async () => {
    const frozen = (await api.get("/api/reports?state=frozen"))[0];
    await go(`#/projects/${frozen.project_id}?report=${frozen.id}`);
    await page.locator(".report-editor.frozen").waitFor({ timeout: 8000 });
    const cols = page.locator(".detail-columns");
    expect(!(await cols.getAttribute("class")).includes("editing"), "확정 보고는 2단 유지");
    const box = await page.locator(".report-editor").boundingBox();
    const whole = await cols.boundingBox();
    expect(box.width < whole.width * 0.7, `반쪽 폭: ${Math.round(box.width)} / ${Math.round(whole.width)}`);
    // 단추가 카드 밖으로 넘치지 않는다
    const over = await page.evaluate(() => { const c = document.querySelector(".report-editor").getBoundingClientRect(); return [...document.querySelectorAll(".report-editor > .card-head button")].filter((b) => b.getBoundingClientRect().right > c.right + 1).length; });
    equal(over, 0, "넘친 단추");
    // 초안 — 넓게(편집 칸 + 미리보기)
    const made = await api.post("/api/projects", { title: "395 초안 과제", status: "in_progress", start_date: "2026-09-01" });
    await api.post(`/api/projects/${made.id}/entries`, { date: "2026-10-01", title: "395 일지", body: "본문" });
    try {
      const draft = await api.post(`/api/projects/${made.id}/reports/draft`, { report_date: FIXED_TODAY });
      await go(`#/projects/${made.id}?report=${draft.id}`);
      await page.locator(".report-editor").waitFor({ timeout: 8000 });
      expect((await cols.getAttribute("class")).includes("editing-left"), "초안은 넓게");
    } finally {
      await api.patch(`/api/projects/${made.id}`, { status: "dropped" });
    }
  });

  await check("396 · 397 — 승계 [새 계획]에 무엇을 적으면 가진 사람이 찾아지고 · 교육 수요는 어디서 오는지 안내 · 도움말", async () => {
    await go("#/skills?tab=team");
    const card = page.locator("[data-testid=ts-succession]");
    await card.waitFor({ timeout: 10000 });
    // 화면이 연 범위(처음은 올해)의 자료에서 가진 사람이 있는 역량을 고른다 — 화면도 그 범위로 찾는다
    const period = new URLSearchParams(page.url().split("?")[1] || "").get("period") || "year";
    const ts = await api.get(`/api/team-skills?period=${period}`);
    const skill = ts.skills.find((row) => row.holders > 0);
    await card.getByRole("button", { name: "새 계획" }).click();
    if (skill) {
      await page.getByLabel("배울 것").fill(skill.name.replace(/ /g, ""));   // 띄어쓰기 없이 적어도
      const holders = (await page.locator("[data-testid=ts-plan-holders]").innerText()).trim();
      const expected = Object.entries(skill.cells).filter(([, c]) => c.count > 0).map(([n]) => n);
      expect(expected.some((name) => holders.includes(name)), `가진 사람: ${holders} / ${expected}`);
    }
    await page.getByLabel("배울 것").fill("세상에 없는 역량");
    expect((await page.locator("[data-testid=ts-plan-holders]").innerText()).includes("없습니다"), "없으면 안내");
    expect((await page.locator("[data-testid=ts-edu-demand-how]").innerText()).includes("육성 목표"), "교육 수요 안내");
    await go("#/help");
    expect((await page.locator("main").innerText()).includes("앞 단계에서 넘어온 확인 사항"), "도움말 보완");
  });

  await check("399 · 400 — 과제 필요 역량이 빈 곳 · 교육 수요에 · 면담 하기로 한 것 → 육성 목표 · 승계 계획", async () => {
    const proj = await api.post("/api/projects", { title: "399 필요 역량 과제", status: "in_progress", need_skills: ["399 아무도 없는 역량"] });
    const meeting = await api.post("/api/meetings", { person: "권경락", date: FIXED_TODAY, summary: "400 면담",
      followups: [{ text: "400 데이터 분석 교육 듣기", done: null }, { text: "400 짝으로 배우기", done: null }] });
    try {
      await go("#/skills?tab=team");
      const gaps = page.locator("[data-testid=ts-need-gaps]");
      await gaps.waitFor({ timeout: 10000 });
      expect((await gaps.innerText()).includes("399 아무도 없는 역량"), "빈 곳 카드에 과제 필요 역량");
      expect((await page.locator("[data-testid=ts-edu-demand]").innerText()).includes("399 아무도 없는 역량"), "교육 수요에");
      // 면담 줄 → 육성 목표
      await go(`#/skills?tab=meetings&person=${encodeURIComponent("권경락")}`);
      const row = page.locator(".meeting-followups li", { hasText: "400 데이터 분석 교육 듣기" });
      await row.waitFor({ timeout: 8000 });
      await row.locator("[data-testid=followup-to-plan]").click();
      await page.locator("[data-testid=followup-plan-name]").fill("400 데이터 분석");
      await page.locator("[data-testid=followup-plan-save]").click();
      await row.locator(".followup-linked").waitFor({ timeout: 8000 });
      expect((await row.locator(".followup-linked").innerText()).includes("육성 목표"), "줄에 → 육성 목표 표시");
      const year = FIXED_TODAY.slice(0, 4);
      // 둘째 줄 → 승계 계획
      const row2 = page.locator(".meeting-followups li", { hasText: "400 짝으로 배우기" });
      await row2.locator("[data-testid=followup-to-plan]").click();
      await page.getByText("승계 · 짝 계획 — 이 사람이 배울 사람").click();
      await page.locator("[data-testid=followup-plan-name]").fill("400 짝 역량");
      await page.locator("[data-testid=followup-plan-save]").click();
      await row2.locator(".followup-linked").waitFor({ timeout: 8000 });
      const plans = (await api.get("/api/team-skills/succession")).plans.filter((x) => x.name === "400 짝 역량");
      equal(plans.length, 1, "승계 계획 생김");
      for (const plan of plans) await fetch(`${BASE}/api/team-skills/succession/${plan.id}`, { method: "DELETE" });
      void year;
    } finally {
      await api.patch(`/api/projects/${proj.id}`, { status: "dropped" });
      await fetch(`${BASE}/api/meetings/${meeting.id}`, { method: "DELETE" });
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
  console.log(`\n${results.length - failed.length}건 통과, ${failed.length}건 실패`);
  if (failed.length > 0) {
    for (const item of failed) console.log(`  ✗ ${item.name}\n      ${item.reason}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`\n시험을 마치지 못했습니다 (${current}):\n`, err);
  process.exit(2);
});

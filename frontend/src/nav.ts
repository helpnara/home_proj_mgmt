import { useEffect, useRef, useState } from "react";

/**
 * 화면 이동 — 어디서 왔는지와 무엇을 걸러 놨는지를 **주소가 기억한다.**
 *
 * 과제 상세로 들어오는 길은 다섯이다 (메인·정리 대상·정리 이력·검색·과제 목록).
 * 그런데 나가는 길은 "과제 목록" 하나뿐이라, 정리 이력에서 과제를 열어 본 뒤에는
 * 메뉴를 다시 눌러 돌아가야 했다.
 *
 * 클릭 이력을 따로 들고 있는 방법도 있지만 쓰지 않는다. 기억과 주소가 따로 놀기
 * 시작하면 새로고침·주소 복사·탭 두 개에서 어긋나고, 그때 나는 오류는 재현이 안 된다.
 * 대신 **온 곳을 주소에 실어 보낸다.** 기억할 것이 없으면 어긋날 것도 없다.
 *
 * 거른 조건도 같은 이유로 주소에 둔다. 되돌아왔을 때 조건이 그대로 살아 있고,
 * 덤으로 자주 보는 조건을 즐겨찾기해 둘 수 있다.
 */

/** 되돌아갈 곳을 담는 주소 칸. */
export const BACK_PARAM = "back";

/**
 * 홈에서 왔다는 표시 (TODO 127).
 *
 * 홈의 주소는 `#/` 라 `currentLocation()` 이 **빈 글자**를 돌려준다. 그것을 그대로 실으면
 * "온 곳을 모른다"(빈 값)와 구분되지 않아 홈으로 돌아갈 수 없었다. 이름을 따로 준다.
 */
export const HOME_BACK = "home";

const LABELS: Record<string, string> = {
  "": "홈",
  [HOME_BACK]: "홈",
  // 313 — 메뉴 이름과 같게(붙여 씀)
  projects: "과제목록",
  reports: "주간 정리",
  history: "정리 이력",
  roadmap: "로드맵",
  search: "검색 결과",
  help: "도움말",
  // 293 — 이름표가 없어 모두 "과제 목록" 으로 가던 화면
  settings: "설정",
};

/**
 * 이 도구 안의 화면 주소 앞부분 (TODO 293). 이름표가 없는 화면에서 왔어도 이 안이면 **그 주소 그대로** 돌아간다 —
 * 예전에는 모르는 화면이면 모두 과제 목록으로 보내, "들어갔다 돌아오면 다른 곳" 이 됐다.
 */
const KNOWN_SCREENS = ["projects", "roadmap", "reports", "history", "settings", "help", "search"];

/** 지금 주소에서 `#/` 를 뗀 부분. 되돌아갈 곳으로 그대로 쓴다. */
export function currentLocation(): string {
  return window.location.hash.replace(/^#\/?/, "");
}

/**
 * 지금 화면을 `back` 에 실을 때 쓸 값. 홈이면 빈 글자가 아니라 `home` 이다 (TODO 127).
 *
 * 이미 과제 상세에 있으면 **그 화면의 back 을 그대로 물려준다** — 그러지 않으면
 * 상세 → 상세로 이어질 때 되돌아갈 곳이 상세 자신이 되어 제자리를 맴돈다.
 */
export function backValue(): string {
  const here = currentLocation();
  if (here.split("?")[0].startsWith("projects/")) {
    return queryOf(here).get(BACK_PARAM) ?? "";
  }
  // 홈의 기준 연도 · 기간도 주소에 있다 (TODO 210 ④) — `?year=2025` 만 실으면 "온 곳 모름" 과 섞이므로 `home?…` 으로
  if (here.split("?")[0].replace(/\/$/, "") === "") {
    const query = here.split("?")[1] ?? "";
    return query ? `${HOME_BACK}?${query}` : HOME_BACK;
  }
  return here;
}

/** 주소의 물음표 뒷부분. */
export function queryOf(location: string): URLSearchParams {
  return new URLSearchParams(location.split("?")[1] ?? "");
}

/**
 * 과제 상세로 가는 주소. 지금 화면을 `back` 에 실어 보낸다.
 *
 * 이미 상세 화면에 있을 때(정리 문서 열기 등)는 **그 화면의 back 을 그대로 물려준다.**
 * 그러지 않으면 상세 → 상세로 이어질 때 되돌아갈 곳이 상세 자신이 되어 제자리를 맴돈다.
 */
export function projectLink(projectId: string, extra?: Record<string, string | number | undefined>): string {
  const back = backValue();

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  if (back) params.set(BACK_PARAM, back);
  const query = params.toString();
  return `#/projects/${projectId}${query ? `?${query}` : ""}`;
}

/**
 * 어느 화면으로든 가는 주소 (TODO 127 · 128).
 *
 * **`projectLink` 와 같은 규칙으로 `back` 을 싣는다.** 예전에는 홈과 과제 상세가 각자
 * 같은 함수를 따로 들고 있었고 둘 다 온 곳을 안 실었다 — 그래서 홈에서 숫자를 누르면
 * 화면은 제대로 걸러지는데 돌아올 길이 없었다. 주소를 만드는 자리를 하나로 모아 두면
 * 다음에 링크를 붙일 때 저절로 따라온다.
 */
export function screenLink(
  screen: string,
  params: Record<string, string | number | undefined> = {},
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const back = backValue();
  // 같은 화면 안에서 조건만 바뀌는 경우는 온 곳을 덮어쓰지 않는다 — 덮어쓰면
  // 되돌아갈 곳이 자기 자신이 되어 제자리를 맴돈다.
  if (back && back.split("?")[0].replace(/\/$/, "") !== screen) {
    query.set(BACK_PARAM, back);
  } else {
    const inherited = queryOf(currentLocation()).get(BACK_PARAM);
    if (inherited) query.set(BACK_PARAM, inherited);
  }
  const text = query.toString();
  return `#/${screen}${text ? `?${text}` : ""}`;
}

/** 과제 목록으로 가는 주소 — 가장 많이 쓰는 길이라 이름을 따로 둔다. */
export function listLink(params: Record<string, string | number | undefined> = {}): string {
  return screenLink("projects", params);
}

/** 뒤로 가기가 가리킬 곳과 거기에 쓸 문구. */
export function backTarget(back: string | null | undefined): { href: string; label: string } {
  // 어디서 왔는지 모르면 과제 목록으로 보낸다. 홈이 아니라 목록인 이유는,
  // 과제 상세를 여는 길이 대부분 목록이기 때문이다.
  if (!back) return { href: "#/projects", label: "과제목록" };
  const path = back.split("?")[0].replace(/\/$/, "");
  // 홈은 주소가 `#/` 라 이름을 따로 쓴다 (TODO 127). 연도 · 기간이 실려 있으면 그대로 되살린다 (TODO 210 ④)
  if (path === HOME_BACK || path === "") {
    const query = back.split("?")[1] ?? "";
    return { href: query ? `#/?${query}` : "#/", label: "홈" };
  }
  // 과제 상세에서 온 경우 — 함께하는 곳 링크처럼 상세에서 목록으로 가는 길이 있다.
  if (path.startsWith("projects/")) return { href: `#/${back}`, label: "과제" };
  const label = LABELS[path];
  if (label === undefined) {
    // 이 도구 안의 주소면 그대로 돌아간다 (TODO 293). 정말 모르는 주소(손으로 고친 것)만 과제 목록으로.
    if (KNOWN_SCREENS.some((prefix) => path === prefix.replace(/\/$/, "") || path.startsWith(prefix))) return { href: `#/${back}`, label: "이전 화면" };
    return { href: "#/projects", label: "과제목록" };
  }
  return { href: `#/${back}`, label };
}

function buildQuery(values: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value);
  }
  return params.toString();
}

/**
 * 거른 조건을 주소에 반영한다.
 *
 * `replaceState` 를 쓰는 이유: 조건을 하나 고를 때마다 방문 기록이 쌓이면
 * 브라우저 뒤로가기를 열 번 눌러야 이전 화면으로 나가게 된다. 조건 바꾸기는
 * "이동"이 아니라 "지금 화면을 다듬는 일"이므로 기록을 남기지 않는다.
 */
export function syncQuery(screen: string, values: Record<string, string>): boolean {
  const query = buildQuery(values);
  const next = `#/${screen}${query ? `?${query}` : ""}`;
  if (window.location.hash !== next) {
    // 기록 칸의 차례 번호(App 의 history.state.idx)는 그대로 둔다 — 지우면 "머물기" 가 방향을 잃는다 (TODO 210 ⑥)
    window.history.replaceState(window.history.state, "", next);
    return true;
  }
  return false;
}

/**
 * 화면의 조건과 주소를 양쪽으로 맞춘다.
 *
 * 나가는 쪽: 조건이 바뀌면 주소에 적는다.
 * 들어오는 쪽: **우리가 적지 않은 주소 변화**(상단 메뉴를 눌렀다든가)면 조건을 그리로 맞춘다.
 *   이게 없으면 `#/?status=done` 에서 [과제] 메뉴를 눌렀을 때 주소는 `#/` 인데
 *   목록은 여전히 걸러진 채로 남아, 주소가 화면을 속이게 된다.
 */
export function useAddressBar(
  screen: string,
  values: Record<string, string>,
  onAddressChanged: (params: URLSearchParams) => void,
): void {
  const written = useRef<string | null>(null);
  // 주소를 고친 뒤 한 번 더 그린다 (TODO 294). 화면 안의 링크(이력 · 과제 …)는 **그릴 때의 주소**를 back 에 싣는데,
  // 주소는 그린 **뒤에** 고쳐진다 — 탭 · 거르기를 바꾼 직후의 링크가 옛 주소(예: 가족 역량 탭)를 물고 있었다.
  // 홈에만 있던 같은 고침(232)을 여기로 모아 주소를 쓰는 모든 화면이 따라오게 한다.
  const [, redraw] = useState(0);
  const handler = useRef(onAddressChanged);
  handler.current = onAddressChanged;
  const signature = JSON.stringify(values);

  useEffect(() => {
    written.current = buildQuery(values);
    if (syncQuery(screen, values)) redraw((n) => n + 1);
    // values 는 매번 새 객체라 내용(signature)으로 비교한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, signature]);

  // 들어오는 쪽은 **주소를 직접 읽는다.**
  //
  // 화면 위쪽에서 넘겨주는 값을 믿으면 안 된다. 조건을 바꿀 때 쓰는 replaceState 는
  // hashchange 를 일으키지 않아, 위쪽이 기억하는 주소가 실제 주소보다 뒤처져 있다.
  // 그 상태로 비교하면 "메뉴를 눌러 조건 없는 주소로 왔다"를 알아채지 못한다.
  useEffect(() => {
    const onHashChange = () => {
      const here = currentLocation();
      // 다른 화면으로 떠나는 중이면 이 화면의 조건을 건드릴 이유가 없다.
      if (here.split("?")[0].replace(/\/$/, "") !== screen) return;
      const params = queryOf(here);
      if (written.current !== null && buildQuery(Object.fromEntries(params)) !== written.current) {
        handler.current(params);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [screen]);
}


/** 메뉴 화면의 브라우저 탭 제목 (TODO 169). 탭 이름과 같다. */
export const SCREEN_TITLES: Record<string, string> = {
  home: "홈",
  list: "과제목록",
  reports: "주간 정리",
  history: "정리 이력",
  roadmap: "로드맵",
  settings: "설정",
  help: "도움말",
  search: "검색",
};

/** 브라우저 탭 제목 — 과제를 여러 탭으로 열어도 구분되게 (TODO 169). */
export function setPageTitle(text: string): void {
  document.title = text ? `${text} · 느린 가족` : "느린 가족";
}


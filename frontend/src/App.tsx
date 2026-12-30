import { flushSync } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyServerLimits } from "./inputRules";
import { api } from "./api";
import Home from "./components/Home";
import ProjectDetail from "./components/ProjectDetail";
import { changeFromParams } from "./components/EditChanges";
import type { ChangeMark } from "./components/EditChanges";
import ProjectList from "./components/ProjectList";
import ReportCandidates from "./components/ReportCandidates";
import ReportHistory from "./components/ReportHistory";
import Roadmap from "./components/Roadmap";
import ScrollTop from "./components/ScrollTop";
import PhotoViewer from "./components/PhotoViewer";
import Settings from "./components/Settings";
import ModeLayer from "./components/ModeLayer";
import { ServerUpdatingCover, UpdateBand, UpdateCover } from "./components/Update";
import Help from "./components/Help";
import SearchResults from "./components/SearchResults";
import type { Me, Meta } from "./types";
import { canSettings, canWrite, getMe, setMe } from "./me";
import { BACK_PARAM, SCREEN_TITLES, listLink, setPageTitle } from "./nav";
import SearchPreview from "./components/SearchPreview";
import type { PreviewKeys } from "./components/SearchPreview";
import { confirmLeave, hasUnsaved, LEAVE_MESSAGE, migrateBrowserDrafts } from "./unsaved";
import ErrorBoundary from "./components/ErrorBoundary";
import Login from "./components/Login";
import Toast from "./components/Toast";
import { setLeftPeople } from "./people";
import { installSaveShortcut } from "./saveShortcut";
import FontSizeToggle from "./components/FontSizeToggle";
import MobileTabs from "./components/MobileTabs";
import MyPassword from "./components/MyPassword";
import { Bell } from "lucide-react";
import NotifyDialog from "./components/NotifyDialog";
import { listenPushOpen } from "./push";
import Modal from "./components/Modal";
import { RecoveryCodes } from "./components/SecondParts";
import { dropCodes, keptCodes } from "./secondKeep";
import SaveFileDialog from "./components/SaveFileDialog";
import { usePhone } from "./phone";

type Route =
  // 홈이 `#/` 를 쓰고, 우리집일은 `#/projects` 로 내려간다 (TODO 56).
  // 기준 연도 · 기간은 주소에 (TODO 210 ④)
  | { name: "home"; query: string }
  // 목록 화면은 거른 조건을 주소에 두고 그대로 돌려받는다 (nav.ts).
  | { name: "list"; query: string }
  | { name: "project"; id: string; reportId?: number; entryId?: number; memo?: string | null; back: string | null; edit?: boolean; draft?: string | null; changed?: ChangeMark }
  | { name: "search"; query: string; back: string | null }
  | { name: "reports"; query: string }
  | { name: "history"; query: string }
  // 다년도 일 로드맵 (TODO 174)
  | { name: "roadmap"; query: string }
  | { name: "settings"; back: string | null; query: string }
  | { name: "help" };

/** 주소 조각을 풀어 쓴다 — 잘못 적힌 `%` 가 있어도 넘어지지 않게 (그때는 그대로) */
function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function readRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, "");
  const [path, queryString] = hash.split("?");
  const params = new URLSearchParams(queryString ?? "");

  if (path.startsWith("projects/")) {
    const reportId = params.get("report");
    const entryId = params.get("entry");
    return {
      name: "project",
      // 브라우저는 주소의 한글을 `%ED%8C%80` 처럼 바꿔 돌려준다. 그대로 쓰면 번호 앞 코드에 한글이 든 일
      // (`2026-ABC가족-001`)에서 화면이 쓰는 번호와 서버가 준 번호가 **서로 다른 글자**가 된다 — v7 B-6 에서
      // "작성 중이던 기록 있음" 이 안 뜬 까닭이 이것이었다(보관은 한글 번호로, 표시는 바뀐 번호로 찾았다). 접수처럼 풀어 쓴다.
      id: safeDecode(path.slice("projects/".length)),
      reportId: reportId ? Number(reportId) : undefined,
      entryId: entryId ? Number(entryId) : undefined,
      // 가정용 TODO 112 — 그 일지의 어느 메모로 갈지: 사람 이름(그 사람이 남긴 마지막 메모 · 답) · "open"(답이 없는 메모) · "mine"(내 메모)
      memo: params.get("memo"),
      back: params.get(BACK_PARAM),
      edit: params.get("edit") === "1",
      // 홈의 "작성 중이던 글" 에서 — 그 편집기를 연다 (TODO 170)
      draft: params.get("draft"),
      // 홈 "구성원이 고친 것" 에서 — 바뀐 곳을 표시한다 (TODO 305)
      changed: changeFromParams(params),
    };
  }
  if (path.startsWith("search"))
    return { name: "search", query: params.get("q") ?? "", back: params.get(BACK_PARAM) };
  if (path.startsWith("history")) return { name: "history", query: queryString ?? "" };
  if (path.startsWith("roadmap")) return { name: "roadmap", query: queryString ?? "" };
  if (path.startsWith("reports")) return { name: "reports", query: queryString ?? "" };
  if (path.startsWith("settings")) return { name: "settings", back: params.get(BACK_PARAM), query: queryString ?? "" };
  if (path.startsWith("help")) return { name: "help" };
  if (path.replace(/\/$/, "") === "projects") return { name: "list", query: queryString ?? "" };
  // 아는 주소가 아니면 홈으로. 손으로 고친 주소에서 빈 화면을 만나는 것보다 낫다.
  return { name: "home", query: path.replace(/\/$/, "") === "" ? queryString ?? "" : "" };
}

/** 가정용 TODO 5 — 머리의 역할 딱지 */
// 가정용 TODO 38 — 서버 PC = 관리자, 로그인 = 대표 · 구성원 · 보기만
const ROLE_NAMES: Record<string, string> = { leader: "대표", family: "구성원", viewer: "보기만" };
const ROLE_TITLES: Record<string, string> = {
  leader: "로그인한 대표 — 서버 관리(데이터 위치 · 업데이트 · 되살리기)만 빼고 모두",
  family: "로그인한 구성원 — 어느 일에나 일지 · 메모를 쓰고, 본인이 쓴 것과 담당인 일만 고칩니다. 설정 · 백업 · 업데이트는 대표 · 관리자가",
  viewer: "로그인한 보기만 — 읽기만 합니다",
};

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  // 지금 누구인가 (TODO 233) — 머리 띠에 쓰고, 바뀌면 화면을 다시 그린다(단추는 me.ts 에서 읽는다)
  const [meInfo, setMeInfo] = useState<Me>(getMe());
  // 가정용 TODO 5 — 다른 PC · 휴대폰에서 로그인하기 전(또는 로그인이 풀림)
  const [needLogin, setNeedLogin] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);   // 가정용 TODO 41 — 내 비밀번호 창
  const [notifyOpen, setNotifyOpen] = useState(false);       // 가정용 TODO 109 — 휴대폰 알림 창
  useEffect(() => { listenPushOpen(); }, []);                 // 알림을 누르면 그 글로
  // 가정용 TODO 58 — 대표인데 2단계 인증이 아직 꺼져 있나. 켜는 것은 로그인할 때 시키지만, 이미 들어와 있는 기기(로그인은 30일 간다)에는
  // 그 화면이 뜨지 않는다 — 위에 한 줄로 알리고 [비밀번호] 창으로 데려간다. 창을 닫을 때 다시 본다(켰으면 사라진다)
  // 가정용 TODO 60 — 방금 받은 복구 코드를 "적어 두었습니다" 하기 전에 화면이 새로 열렸다(아이폰이 다른 앱에 다녀오면 그런다): 다시 보여 준다
  const [codesLeft, setCodesLeft] = useState<string[] | null>(() => keptCodes());
  const [secondDue, setSecondDue] = useState(false);
  useEffect(() => {
    if (!meInfo.hosted || !meInfo.login || passwordOpen) return;
    let alive = true;
    api.secondStatus().then((state) => { if (alive) setSecondDue(state.available && state.required && !state.enabled); }).catch(() => undefined);
    return () => { alive = false; };
  }, [meInfo.hosted, meInfo.login, meInfo.name, passwordOpen]);
  useEffect(() => {
    const ask = () => setNeedLogin(true);
    window.addEventListener("login-required", ask);
    return () => window.removeEventListener("login-required", ask);
  }, []);
  const [route, setRoute] = useState<Route>(readRoute());
  const [term, setTerm] = useState(() => {
    const initial = readRoute();
    return initial.name === "search" ? initial.query : "";
  });
  const [error, setError] = useState<string | null>(null);
  const [author, setAuthor] = useState<string | null>(null);
  const [authorNoticeClosed, setAuthorNoticeClosed] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  // 검색 단축키 `/` (TODO 254 D) — 글 칸에서 친 / 는 그대로 둔다
  const searchRef = useRef<HTMLInputElement>(null);
  const previewKeys: PreviewKeys = useRef(null); // 358 — 미리보기가 ↑↓ · Enter 를 받는 자리
  // 입력 중 미리보기 (254 2차) — 칸에 있을 때만 펼친다
  const [previewOpen, setPreviewOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable));
      if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // 385 — Ctrl+S 는 어느 편집기에서나 저장(편집기가 따로 받지 않은 곳은 가까운 [저장] 단추를 누른다)
  useEffect(() => installSaveShortcut(), []);

  // 상단 헤더는 화면이 좁아지면 두세 줄로 접혀 67px에서 183px까지 자란다.
  // 편집기로 화면을 옮길 때(util.ts) 제목이 헤더에 가리지 않도록 실제 높이를 CSS에 알려 준다.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    // 373 — 좁은 창에서 머리 고정을 풀면(position: static) 표 머리 등이 머리 높이만큼 비켜 설 까닭이 없다 → 0
    const publish = () =>
      document.documentElement.style.setProperty(
        "--header-h",
        getComputedStyle(header).position === "sticky" ? `${Math.round(header.getBoundingClientRect().height)}px` : "0px",
      );
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => observer.disconnect();
  });

  // 화면을 옮기면 맨 위에서 시작한다.
  //
  // 해시 이동은 같은 문서 안에서 일어나 **스크롤이 그대로 남는다.** 그래서 목록을 한참
  // 내려보다 일을 열면 상세가 중간부터 보였다. 옮긴 화면은 처음부터 보여야 한다.
  //
  // 다만 정리·진행일지를 지정해 여는 경우(`?report=` `?entry=`)는 건드리지 않는다 —
  // 그쪽은 해당 문서 자리로 데려가는 것이 목적이고(util.ts scrollEditorIntoView),
  // 여기서 맨 위로 올리면 그 동작을 덮어써 버린다.
  const screenKey =
    route.name === "project" ? `project:${route.id}` : route.name;
  const targeted = route.name === "project" && (route.reportId !== undefined || route.entryId !== undefined);
  useEffect(() => {
    // 브라우저는 같은 문서 안 이동에서 스크롤 위치를 **되살린다.** 그대로 두면
    // 아래에서 맨 위로 올려 놓아도 곧바로 원래 자리로 되돌려 놓는다.
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);

  // 가정용 TODO 36 — 인쇄 모양은 화면마다 다르다(넓은 표는 가로 용지 · 쪽 아래에 화면 이름). CSS 가 고르게 이름을 알려 준다
  useEffect(() => {
    document.documentElement.dataset.screen = route.name;
  }, [route.name]);

  useEffect(() => {
    if (!targeted) window.scrollTo(0, 0);
    // 같은 화면 안에서 조건만 바뀐 경우는 제외하려고 화면 이름만 본다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenKey]);

  // 편집 중에 떠나면 묻는다 (TODO 162). 화면 안 이동은 주소가 이미 바뀐 뒤에 알 수 있으므로,
  // 머물기로 하면 **바뀐 주소를 되돌린다.**
  //
  // 예전에는 replaceState(직전 주소) 로 덮었다 — 뒤로가기로 왔으면 **앞 칸이 지금 화면으로 덮여** 다음 뒤로가기가
  // 한 단계 건너뛰고, 링크로 왔으면 같은 칸이 둘 쌓여 뒤로가기가 한 번 헛돌았다 (TODO 210 ⑥). 이제 칸마다 차례
  // 번호(history.state.idx)를 달아 두고, 머물면 **그만큼 되짚어 간다**(history.go) — 쌓인 기록이 그대로다.
  const position = useRef(0);
  const restoring = useRef<string | null>(null);
  useEffect(() => {
    const state = window.history.state as { idx?: unknown } | null;
    if (typeof state?.idx === "number") position.current = state.idx;
    else window.history.replaceState({ ...(state ?? {}), idx: 0 }, "");
  }, []);
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsaved()) return;
      event.preventDefault();
      event.returnValue = LEAVE_MESSAGE;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    const onHashChange = (event: HashChangeEvent) => {
      // "머물기" 로 되짚어 온 것 — 묻지도, 화면을 바꾸지도 않는다
      if (restoring.current !== null && window.location.href === restoring.current) {
        restoring.current = null;
        return;
      }
      const state = window.history.state as { idx?: unknown } | null;
      const idx = typeof state?.idx === "number" ? state.idx : null;
      if (!confirmLeave()) {
        const before = event.oldURL.includes("#") ? event.oldURL.slice(event.oldURL.indexOf("#")) : "#/";
        // idx 가 없으면 방금 새로 쌓인 칸(링크 · 메뉴) — 한 칸 뒤로. 있으면 뒤로/앞으로 온 만큼 되돌아간다
        const delta = idx === null ? -1 : position.current - idx;
        if (delta !== 0) {
          restoring.current = event.oldURL;
          // 되짚기가 hashchange 를 못 내는 일(같은 주소 칸)이 있어도 표시가 남아 다음 이동을 삼키지 않게
          window.setTimeout(() => {
            if (restoring.current === event.oldURL) restoring.current = null;
          }, 1500);
          window.history.go(delta);
        } else {
          window.history.replaceState(state, "", before);
        }
        return;
      }
      if (idx === null) {
        position.current += 1;
        window.history.replaceState({ ...(state ?? {}), idx: position.current }, "");
      } else {
        position.current = idx;
      }
      const next = readRoute();
      setRoute(next);
      // 검색 결과를 떠나면 검색창을 비운다 (TODO 115). 지난 검색어가 남아 있으면
      // 다음 화면에서 그것이 지금 걸린 조건처럼 보인다.
      setTerm(next.name === "search" ? next.query : "");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const phone = usePhone();   // 가정용 TODO 40 — 아래 탭 줄은 휴대폰 폭에서만 그린다
  const loadMeta = useCallback(() => {
    // 지금 누구인가 (TODO 233) — meta 와 함께 받아 화면이 서기 전에 둔다. 못 받으면(옛 서버) 읽기 전용이면 읽기, 아니면 대표
    api.me().catch(() => null)
      .then((who) => {
        // 가정용 TODO 5 — 로그인 전이면 로그인 화면만(다른 끝점은 401)
        if (who?.role === "guest" || who?.role === "setup") {   // setup — 가정용 TODO 41: 설치 열쇠로 연 처음 설정
          setNeedLogin(true);
          return null;
        }
        return api.meta().then((loaded) => [loaded, who] as const);
      })
      .then((pair) => {
        if (!pair) return;
        const [loaded, who] = pair;
        setMe(who ?? { role: loaded.readonly ? "viewer" : "owner", name: "", projects: [], ip: "", share: false });
        setMeInfo(getMe());
        // 읽기 전용 공유 (191) — 화면이 서기 **전에** body 에 건다. 자식 화면의 effect 가 부모보다 먼저 돌기 때문이다.
        // 구성원이 담당 일을 고치는 중이면(ProjectDetail 이 readonly 를 뗐다, TODO 233) 다시 걸지 않는다 — 저장 뒤 meta 를 다시 읽어도 단추가 사라지지 않게
        document.body.classList.toggle("readonly", Boolean(loaded.readonly) && !document.body.classList.contains("member-editing"));
        applyServerLimits(loaded.limits); // 364 — 입력 한도는 서버의 것
        setMeta(loaded);
        // 작성자를 정하지 않으면 기록에 작성자가 비어 쌓인다. 한 번 알려 준다. 바깥(읽기 전용)에는 설정이 닫혀 있으니 묻지 않는다.
        if (loaded.readonly) setAuthor(null);
        else if (who?.login) setAuthor(who.name);   // 가정용 TODO 5 — 로그인한 사람이 작성자
        else {
          // 구성원 목록의 대표가 있으면 작성자가 정해진 것이다 (TODO 235)
          api.settings().then((settings) => setAuthor(settings.leader || settings.author)).catch(() => setAuthor(null));
          // 162 때 브라우저 안에 남은 쓰던 글을 데이터 폴더로 옮긴다 — 한 번, 조용히 (TODO 170). 바깥에서는 올릴 수 없다
          void migrateBrowserDrafts();
        }
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(loadMeta, [loadMeta]);

  // 276 ⑦ — 다른 PC(대표 · 구성원 · 읽기)의 열린 화면은 설정이 바뀌어도 새로 고칠 때까지 옛 목록(속성 이름 · 분류 · 면담 구분)이었다.
  // 창으로 돌아올 때(포커스 · 탭 보임) 메타만 다시 읽어 바뀌었으면 바꾼다 — 30초에 한 번까지, 설정 끝점은 부르지 않는다(바깥에서 막혀 있다)
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      api.meta()
        .then((loaded) => setMeta((now) => (now && JSON.stringify(now) === JSON.stringify(loaded) ? now : loaded)))
        .catch(() => undefined);
      // 가정용 TODO 30 (기업용 463) — 이름으로 로그인한 화면의 "내 일 · 참여 일"도 다시 받는다(그사이 맡거나 넘겨준 일)
      api.me().then((who) => { if (who) setMe(who); }).catch(() => undefined);
    };
    // 가정용 TODO 44 — 같은 브라우저의 다른 탭에서 **다른 사람이 로그인**했으면, 이 탭은 앞사람의 화면(이름 · 단추)인데 쓰는 것은 새 사람 이름으로 적힌다.
    // 창으로 돌아올 때마다 가볍게 확인해 사람 · 자격이 달라졌으면 홈부터 다시 연다. 쓰던 글이 있으면 그대로 둔다(저장 때 서버가 지금 사람으로 적는다)
    const whoNow = () => {
      if (document.visibilityState !== "visible") return;
      const before = getMe();
      api.me().then((who) => {
        if (!who || (who.name === before.name && who.role === before.role)) return;
        if (hasUnsaved()) setMe(who);
        else window.location.replace("/");
      }).catch(() => undefined);
    };
    window.addEventListener("focus", whoNow);
    document.addEventListener("visibilitychange", whoNow);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", whoNow);
      document.removeEventListener("visibilitychange", whoNow);
    };
  }, []);

  // 브라우저 탭 제목 (TODO 169) — 일을 여러 탭으로 열어도 구분되게. 일 화면은
  // 제목을 알고 나서 스스로 고친다(pageTitle).
  useEffect(() => {
    if (route.name === "project") return;
    setPageTitle(SCREEN_TITLES[route.name] ?? "");
  }, [route.name]);

  if (needLogin) return <Login />;
  if (error)
    return (
      <div className="app-error">
        <p>{error}</p>
        <button
          onClick={() => {
            setError(null);
            loadMeta();
          }}
        >
          다시 시도
        </button>
      </div>
    );
  if (!meta) return <div className="app-loading">불러오는 중…</div>;
  const logout = () => {
    if (hasUnsaved() && !window.confirm(LEAVE_MESSAGE)) return;
    // 가정용 TODO 44 — 로그아웃하면 **홈 주소로** 돌아간다. 예전에는 보던 주소(#/settings …)가 남아, 다음 사람이 로그인하면
    // 앞사람이 마지막에 보던 화면이 그대로 떴다(그 사람에게 없는 화면이면 빈 화면)
    void api.logout().finally(() => window.location.replace("/"));
  };
  // 323 — 떠난 사람 띠지 · 빼기를 화면 어디서나 같은 목록으로(meta 를 받지 않는 카드도)
  setLeftPeople(meta.people_left);

  return (
    <div className="app">
      {/* 가정용 TODO 35 S6 — 키보드로는 메뉴 · 찾기 14칸을 지나야 본문이었다. Tab 을 처음 누르면 보이는 단추 */}
      <button type="button" className="skip-link" data-testid="skip-link"
        onClick={() => {
          const main = document.querySelector<HTMLElement>("main");
          main?.focus();
          main?.scrollIntoView({ block: "start" });
        }}>
        본문으로 건너뛰기
      </button>
      {/* 가정용 TODO 57 — 휴대폰: 화면 맨 위의 붙박이 띠(머리 줄의 위 여백과 같은 높이 · 색). 아이폰이 맨 위에 씌우는 흐림이 찾기 칸에 걸리지 않게 */}
      <div className="top-strip" aria-hidden="true" data-testid="top-strip" />
      <header className="app-header" ref={headerRef}>
        <a className="brand" href="#/">
          <img className="brand-mark" src="/favicon.svg" alt="" width="26" height="26" />
          <span className="brand-name">느린 가족</span>
        </a>
        {/* 가정용 TODO 54 — 태블릿 폭(721~1099px)에서도 메뉴를 접지 않는다: 첫 줄에 메뉴, 둘째 줄에 찾기 · 계정.
            (전에는 [메뉴 ▾] 하나로 접어, 아이패드 세로에서 데스크톱과 다른 화면처럼 보였다) */}
        <nav className="nav" id="main-nav">
          <a href="#/" className={route.name === "home" ? "active" : undefined}>
            홈
          </a>
          <a href="#/projects" className={route.name === "list" ? "active" : undefined}>
            우리집일
          </a>
          {/* 다년도 일의 줄기를 한 화면에 (TODO 174) — 우리집일 바로 뒤: 일을 다른 모양으로 보는 자리다 */}
          <a href="#/roadmap" className={route.name === "roadmap" ? "active" : undefined}>
            로드맵
          </a>
          <a href="#/reports" className={route.name === "reports" ? "active" : undefined}>
            정리
          </a>
          <a href="#/history" className={route.name === "history" ? "active" : undefined}>
            정리이력
          </a>
          {!meta.readonly && canSettings(meInfo) && (
            <a href="#/settings" className={route.name === "settings" ? "active" : undefined}>
              설정
            </a>
          )}
          <a href="#/help" className={route.name === "help" ? "active" : undefined}>
            도움말
          </a>
        </nav>
        <form
          className="search-box"
          onSubmit={(event) => {
            event.preventDefault();
            setPreviewOpen(false);
            const query = term.trim();
            // 검색어를 비우고 누르면 검색을 그만두는 것이므로 우리집일로 돌려보낸다.
            window.location.hash = query ? `#/search?q=${encodeURIComponent(query)}` : "#/projects";
          }}
        >
          <input
            type="search"
            value={term}
            onChange={(event) => { setTerm(event.target.value); setPreviewOpen(true); }}
            onFocus={() => setPreviewOpen(true)}
            onBlur={() => setPreviewOpen(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setPreviewOpen(false);
              else if (previewKeys.current?.(event)) event.stopPropagation(); // 358 — ↑↓ · 고른 줄의 Enter
            }}
            placeholder="찾기 ( / )"
            title="낱말 여럿 · 담당:이름 · 태그: · 상태: · 연도: — 자세한 쓰는 법은 도움말 › 검색"
            aria-label="검색"
            ref={searchRef}
          />
          {/* 검색 결과 화면에서도 — 지금 결과와 다른 말을 칠 때(v56 확인: 결과 화면에서 새로 치면 안 떴다) */}
          <SearchPreview term={term} active={previewOpen && (route.name !== "search" || term.trim() !== route.query.trim())}
            onClose={() => setPreviewOpen(false)} keys={previewKeys} />
          <button type="submit" className="ghost">
            검색
          </button>
        </form>
        {/* 가정용 TODO 23(기업용 442) — 글자 크게(이 PC 에 기억) */}
        <FontSizeToggle />
        {/* 공유를 켠 주인에게 — 가족에게 알려 줄 주소와 오늘 접속 수 (TODO 192 · 가정용 TODO 18: 로그인한 가족은 함께 쓴다) */}
        {meta.share && (
          <span className="share-chip" title="가족은 이 주소로 들어와 자기 이름으로 로그인하면 함께 쓸 수 있습니다(설정 · 백업 · 업데이트는 대표 · 관리자만). 이 PC 에서는 그대로 쓸 수 있습니다.">
            공유 중 <code>{meta.share.url}</code> · 오늘 {meta.share.visitors}명
          </span>
        )}
        {/* 가정용 TODO 35 D5 — 데이터 폴더 경로는 맨 위 띠에서 뺐다(설정 › 보관과 백업 › 데이터 위치에 있다) */}
        {/* 누구로 열었나 (TODO 247) — 대표 PC 는 "대표 · 주소", 공유를 켠 서버 PC 는 "관리자" */}
        {/* 가정용 TODO 5 — 로그인한 사람: 역할 · 이름 · [로그아웃] */}
        {meInfo.login && (
          <span className="login-chip">
            <span className={`role-chip role-${meInfo.role}`} data-role-chip title={ROLE_TITLES[meInfo.role] ?? ""}>
              {ROLE_NAMES[meInfo.role] ?? meInfo.role} · {meInfo.name}
            </span>
            {/* 가정용 TODO 41 — 본인이 비밀번호를 바꾼다 · 내 모든 기기에서 로그아웃 */}
            {/* 가정용 TODO 109 — 휴대폰 알림 켜고 끄기 */}
            <button type="button" className="ghost small notify-open" data-testid="notify-open" title="휴대폰 알림 — 이 기기에서 켜고 끄기" aria-label="알림 설정"
              onClick={() => setNotifyOpen(true)}>
              <Bell size={16} aria-hidden="true" />
            </button>
            <button type="button" className="ghost small" data-testid="my-password-open" title="내 비밀번호 바꾸기 · 내 모든 기기에서 로그아웃"
              onClick={() => setPasswordOpen(true)}>
              비밀번호
            </button>
            <button
              type="button"
              className="ghost small"
              data-testid="logout"
              onClick={logout}
            >
              로그아웃
            </button>
          </span>
        )}
        {meInfo.role === "leader" && !meInfo.login && (
          <span className="role-chip role-leader" data-role-chip title="구성원 목록의 대표 PC 로 알아봤습니다 — 서버 운영(데이터 위치 · 자동 백업 폴더 · 되살리기 · 대표 지정)은 서버 PC 에서 합니다">
            대표{meInfo.ip ? ` · ${meInfo.ip}` : ""}
          </span>
        )}
        {meInfo.role === "owner" && meInfo.share && (
          <span className="role-chip role-admin" data-role-chip title="서버 PC 에서 연 화면 — 모든 것 + 서버 운영">
            관리자
          </span>
        )}
      </header>
      {/* 체험 자료 · 내 자료 (TODO 295) — 처음 고르기 · 바꾸는 중 · 체험 띠 · 다른 PC 안내 */}
      <ModeLayer />
      {/* 업데이트 (TODO 298) — 서버 PC 에 새 판 알림 · 다시 켜는 동안 덮개 */}
      <UpdateBand />
      <UpdateCover />
      <ServerUpdatingCover />
      {meta.readonly && meInfo.role === "member" ? (
        // 구성원 PC (TODO 233) — 누구로 알아봤는지 · 무엇을 고칠 수 있는지
        <div className="readonly-band member-band" role="status">
          {/* 가정용 TODO 49 — 띠 안의 글은 한 덩이(span)로: 띠가 flex 라 글 조각과 굵은 글자가 따로 칸이 되면 좁은 화면에서 한 글자씩 세로로 꺾인다 */}
          <b>{meInfo.name}</b> 님으로 접속 — 맡은 일 <b>{meInfo.projects.length}건</b>의 진행일지 · 첨부 · 개요, [담당과 역할]의 내 줄을 고칠 수 있습니다.
          다른 것은 보기만 됩니다.
          {meInfo.projects.length > 0 && <a href={listLink({ owner: meInfo.name, year: "all" })}>내 일 보기 →</a>}
        </div>
      ) : meta.readonly && meInfo.login ? (
        <div className="readonly-band" role="status">
          <span><b>보기만</b>으로 들어왔습니다 — 고치거나 더하려면 {meInfo.hosted ? "대표에게" : "대표나 관리자에게"} 역할을 <b>구성원</b>으로 바꿔 달라고 하세요.</span>
        </div>
      ) : meta.readonly ? (
        <div className="readonly-band" role="status">
          <span><b>읽기 전용</b>으로 보고 있습니다 — 고치거나 더하려면 서버 PC 에서 여세요. 설정 · 삭제 보관함은 여기서 보이지 않습니다.</span>
        </div>
      ) : null}
      {secondDue && (
        <div className="author-notice second-notice" role="status" data-testid="second-notice">
          <span>
            <strong>대표 계정의 2단계 인증이 아직 꺼져 있습니다.</strong> 비밀번호가 새어도 내 휴대폰이 없으면 못 들어오게 하는 장치입니다 —
            지금 켜 두면 다음 로그인 때 따로 켜지 않아도 됩니다.
          </span>
          <button className="ghost small" data-testid="second-notice-open" onClick={() => setPasswordOpen(true)}>지금 켜기</button>
        </div>
      )}
      {author === "" && !authorNoticeClosed && route.name !== "settings" && !meta.readonly && (
        <div className="author-notice">
          <span>
            <strong>작성자가 아직 정해지지 않았습니다.</strong> 지금 정해 두면 앞으로 쓰는 진행일지와
            정리에 작성자가 함께 기록됩니다.
          </span>
          <a href="#/settings">설정에서 지정</a>
          <button className="ghost small" onClick={() => setAuthorNoticeClosed(true)}>
            나중에
          </button>
        </div>
      )}
      <main tabIndex={-1}>
        <PrintHead />
        {/* 화면 하나가 그리다 멈춰도 메뉴는 살아 있게 (TODO 166) */}
        <ErrorBoundary resetKey={screenKey}>
        {route.name === "project" && (
          // 일이 바뀌면 부품을 새로 세운다 — 열어 둔 편집 상태가 다른 일로 새지 않게 (TODO 207, 접수 상세와 같이)
          <ProjectDetail
            key={route.id}
            projectId={route.id}
            meta={meta}
            onMetaChange={loadMeta}
            openReportId={route.reportId}
            openEntryId={route.entryId}
            openMemo={route.memo}
            back={route.back}
            edit={route.edit}
            openDraft={route.draft}
            changed={route.changed}
          />
        )}
        {route.name === "reports" && <ReportCandidates meta={meta} query={route.query} />}
        {route.name === "history" && <ReportHistory meta={meta} query={route.query} />}
        {route.name === "roadmap" && <Roadmap meta={meta} query={route.query} />}
        {route.name === "settings" && !meta.readonly && !canSettings(meInfo) && (
          // 가정용 TODO 5 — 구성원은 설정을 열지 않는다(서버가 쓰기를 막는다)
          <p className="hint readonly-note">설정은 대표 · 관리자만 엽니다. <a href="#/">홈으로</a></p>
        )}
        {route.name === "settings" && !meta.readonly && canSettings(meInfo) && <Settings meta={meta} onSaved={loadMeta} back={route.back} query={route.query} />}
        {route.name === "settings" && meta.readonly && (
          // 읽기 전용 공유 (191) — 주소로 들어와도 설정은 열리지 않는다. 설정 화면은 묻는 것마다 403 이라 아예 세우지 않는다.
          <p className="hint readonly-note">설정은 서버 PC 에서만 엽니다. <a href="#/">홈으로</a></p>
        )}
        {route.name === "search" && <SearchResults query={route.query} meta={meta} back={route.back} />}
        {route.name === "list" && <ProjectList meta={meta} onMetaChange={loadMeta} query={route.query} />}
        {route.name === "home" && <Home meta={meta} onMetaChange={loadMeta} query={route.query} />}
        {route.name === "help" && <Help />}
        </ErrorBoundary>
      </main>
      {/* 가정용 TODO 40 — 휴대폰: 아래 탭 줄. 위 머리에서 내려온 것(나머지 메뉴 · 글자 크게 · 로그아웃)은 [더보기]에 */}
      {phone && (
        <MobileTabs
          active={route.name === "project" || route.name === "search" ? "list" : route.name}
          canWrite={!meta.readonly && canWrite(meInfo)}
          moreActive={["roadmap", "history", "settings", "help"].includes(route.name)}
          more={<>
            <p className="pop-who" data-testid="more-who">
              {meInfo.login
                ? <><span className={`role-chip role-${meInfo.role}`}>{ROLE_NAMES[meInfo.role] ?? meInfo.role}</span> <b>{meInfo.name}</b> 님으로 들어왔습니다</>
                : meInfo.role === "owner" ? <><span className="role-chip role-admin">관리자</span> 서버 PC 에서 연 화면</>
                : meta.readonly ? "읽기 전용으로 보고 있습니다" : ""}
            </p>
            <a className="pop-item" href="#/roadmap">로드맵</a>
            <a className="pop-item" href="#/history">정리이력</a>
            {!meta.readonly && canSettings(meInfo) && <a className="pop-item" href="#/settings">설정</a>}
            <a className="pop-item" href="#/help">도움말</a>
            <div className="pop-sep" />
            <FontSizeToggle item />
            {meInfo.login && <button type="button" className="pop-item" data-testid="more-notify" onClick={() => setNotifyOpen(true)}>알림 설정</button>}
            {meInfo.login && <button type="button" className="pop-item" data-testid="more-password" onClick={() => setPasswordOpen(true)}>내 비밀번호</button>}
            {meInfo.login && <button type="button" className="pop-item" data-testid="more-logout" onClick={logout}>로그아웃</button>}
          </>}
        />
      )}
      {passwordOpen && <MyPassword onClose={() => setPasswordOpen(false)} />}
      {notifyOpen && <NotifyDialog onClose={() => setNotifyOpen(false)} />}
      {codesLeft && !passwordOpen && meInfo.login && (
        <Modal label="복구 코드" backdropCloses={false} testId="recovery-again" className="own-account">
          <h2>2단계 인증의 복구 코드</h2>
          <RecoveryCodes codes={codesLeft} doneLabel="적어 두었습니다" onDone={() => { dropCodes(); setCodesLeft(null); }} />
        </Modal>
      )}
      {/* 가정용 TODO 50 — 홈 화면 앱(아이폰)에서 받은 파일: 화면을 옮기지 않고 여기서 저장한다 */}
      <SaveFileDialog />
      <Toast />
      {/* 화면마다 따로 두지 않는다 — 요청의 핵심이 "어디서나 같은 자리"다. */}
      <ScrollTop />
      {/* 가정용 TODO 94 — 본문의 사진을 누르면 크게 */}
      <PhotoViewer />
    </div>
  );
}


/** 가정용 TODO 36 — 인쇄할 때만 보이는 머리글: 무엇을 · 언제 찍었는지. 날짜는 인쇄하는 순간의 것 */
function PrintHead() {
  const [stamp, setStamp] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => flushSync(() => setStamp(new Date()));
    window.addEventListener("beforeprint", refresh);
    return () => window.removeEventListener("beforeprint", refresh);
  }, []);
  const day = `${stamp.getFullYear()}년 ${stamp.getMonth() + 1}월 ${stamp.getDate()}일`;
  return (
    <div className="print-only print-head" data-testid="print-head" aria-hidden="true">
      <b>느린 가족</b>
      <span>{day} 인쇄</span>
    </div>
  );
}

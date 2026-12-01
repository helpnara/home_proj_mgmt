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
import Settings from "./components/Settings";
import Skills from "./components/Skills";
import ModeLayer from "./components/ModeLayer";
import { ServerUpdatingCover, UpdateBand, UpdateCover } from "./components/Update";
import Help from "./components/Help";
import IntakeDetail from "./components/IntakeDetail";
import IntakePool from "./components/IntakePool";
import SearchResults from "./components/SearchResults";
import type { Me, Meta } from "./types";
import { getMe, setMe } from "./me";
import { BACK_PARAM, SCREEN_TITLES, listLink, personLink, setPageTitle } from "./nav";
import PersonHistory from "./components/PersonHistory";
import ExperienceDetail from "./components/ExperienceDetail";
import ExperienceImport from "./components/ExperienceImport";
import ExperienceExport from "./components/ExperienceExport";
import SearchPreview from "./components/SearchPreview";
import type { PreviewKeys } from "./components/SearchPreview";
import { confirmLeave, hasUnsaved, LEAVE_MESSAGE, migrateBrowserDrafts } from "./unsaved";
import ErrorBoundary from "./components/ErrorBoundary";
import Toast from "./components/Toast";
import { setLeftPeople } from "./people";
import { installSaveShortcut } from "./saveShortcut";

type Route =
  // 홈이 `#/` 를 쓰고, 과제 목록은 `#/projects` 로 내려간다 (TODO 56).
  // 기준 연도 · 기간은 주소에 (TODO 210 ④)
  | { name: "home"; query: string }
  // 목록 화면은 거른 조건을 주소에 두고 그대로 돌려받는다 (nav.ts).
  | { name: "list"; query: string }
  | { name: "project"; id: string; reportId?: number; entryId?: number; back: string | null; edit?: boolean; draft?: string | null; changed?: ChangeMark }
  | { name: "search"; query: string; back: string | null }
  | { name: "reports"; query: string }
  | { name: "history"; query: string }
  // 다년도 과제 로드맵 (TODO 174)
  | { name: "roadmap"; query: string }
  | { name: "skills"; query: string }
  // 사람별 이력 (TODO 238)
  | { name: "person"; person: string; back: string | null }
  | { name: "experience"; id: string; back: string | null }
  // AI 로 정리 — 응답 되받기 (TODO 258)
  | { name: "experienceImport"; person: string }
  // 업무 이력 파일 (TODO 262)
  | { name: "experienceExport"; person: string }
  | { name: "settings"; back: string | null; query: string }
  | { name: "help" }
  // 과제 접수 풀 (TODO 136)
  | { name: "intakes"; query: string }
  | { name: "intake"; id: string; back: string | null; draft?: string | null };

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
      // 브라우저는 주소의 한글을 `%ED%8C%80` 처럼 바꿔 돌려준다. 그대로 쓰면 팀 코드에 한글이 든 과제
      // (`2026-ABC팀-001`)에서 화면이 쓰는 번호와 서버가 준 번호가 **서로 다른 글자**가 된다 — v7 B-6 에서
      // "작성 중이던 기록 있음" 이 안 뜬 까닭이 이것이었다(보관은 한글 번호로, 표시는 바뀐 번호로 찾았다). 접수처럼 풀어 쓴다.
      id: safeDecode(path.slice("projects/".length)),
      reportId: reportId ? Number(reportId) : undefined,
      entryId: entryId ? Number(entryId) : undefined,
      back: params.get(BACK_PARAM),
      edit: params.get("edit") === "1",
      // 홈의 "작성 중이던 글" 에서 — 그 편집기를 연다 (TODO 170)
      draft: params.get("draft"),
      // 홈 "팀원이 고친 것" 에서 — 바뀐 곳을 표시한다 (TODO 305)
      changed: changeFromParams(params),
    };
  }
  if (path.startsWith("search"))
    return { name: "search", query: params.get("q") ?? "", back: params.get(BACK_PARAM) };
  if (path.startsWith("history")) return { name: "history", query: queryString ?? "" };
  if (path.startsWith("roadmap")) return { name: "roadmap", query: queryString ?? "" };
  if (path.startsWith("reports")) return { name: "reports", query: queryString ?? "" };
  if (path.startsWith("skills")) return { name: "skills", query: queryString ?? "" };
  if (path.startsWith("experience-export/"))
    return { name: "experienceExport", person: safeDecode(path.slice("experience-export/".length)) };
  if (path.startsWith("experience-import/"))
    return { name: "experienceImport", person: safeDecode(path.slice("experience-import/".length)) };
  if (path.startsWith("experience/")) return { name: "experience", id: safeDecode(path.slice("experience/".length)), back: params.get(BACK_PARAM) };
  if (path.startsWith("person/"))
    return { name: "person", person: safeDecode(path.slice("person/".length)), back: params.get(BACK_PARAM) };
  if (path.startsWith("settings")) return { name: "settings", back: params.get(BACK_PARAM), query: queryString ?? "" };
  if (path.startsWith("help")) return { name: "help" };
  if (path.startsWith("intakes/"))
    return {
      name: "intake",
      id: safeDecode(path.slice("intakes/".length)),
      back: params.get(BACK_PARAM),
      draft: params.get("draft"),
    };
  if (path.replace(/\/$/, "") === "intakes") return { name: "intakes", query: queryString ?? "" };
  if (path.replace(/\/$/, "") === "projects") return { name: "list", query: queryString ?? "" };
  // 아는 주소가 아니면 홈으로. 손으로 고친 주소에서 빈 화면을 만나는 것보다 낫다.
  return { name: "home", query: path.replace(/\/$/, "") === "" ? queryString ?? "" : "" };
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  // 지금 누구인가 (TODO 233) — 머리 띠에 쓰고, 바뀌면 화면을 다시 그린다(단추는 me.ts 에서 읽는다)
  const [meInfo, setMeInfo] = useState<Me>(getMe());
  const [route, setRoute] = useState<Route>(readRoute());
  const [term, setTerm] = useState(() => {
    const initial = readRoute();
    return initial.name === "search" ? initial.query : "";
  });
  const [error, setError] = useState<string | null>(null);
  const [author, setAuthor] = useState<string | null>(null);
  const [authorNoticeClosed, setAuthorNoticeClosed] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const [menuOpen, setMenuOpen] = useState(false); // 373 — 좁은 창의 접힌 메뉴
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
  // 내려보다 과제를 열면 상세가 중간부터 보였다. 옮긴 화면은 처음부터 보여야 한다.
  //
  // 다만 보고·진행일지를 지정해 여는 경우(`?report=` `?entry=`)는 건드리지 않는다 —
  // 그쪽은 해당 문서 자리로 데려가는 것이 목적이고(util.ts scrollEditorIntoView),
  // 여기서 맨 위로 올리면 그 동작을 덮어써 버린다.
  const screenKey =
    route.name === "project" ? `project:${route.id}` : route.name === "intake" ? `intake:${route.id}` : route.name;
  const targeted = route.name === "project" && (route.reportId !== undefined || route.entryId !== undefined);
  useEffect(() => {
    // 브라우저는 같은 문서 안 이동에서 스크롤 위치를 **되살린다.** 그대로 두면
    // 아래에서 맨 위로 올려 놓아도 곧바로 원래 자리로 되돌려 놓는다.
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);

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

  const loadMeta = useCallback(() => {
    // 지금 누구인가 (TODO 233) — meta 와 함께 받아 화면이 서기 전에 둔다. 못 받으면(옛 서버) 읽기 전용이면 읽기, 아니면 팀장
    Promise.all([api.meta(), api.me().catch(() => null)])
      .then(([loaded, who]) => {
        setMe(who ?? { role: loaded.readonly ? "viewer" : "owner", name: "", projects: [], ip: "", share: false });
        setMeInfo(getMe());
        // 읽기 전용 공유 (191) — 화면이 서기 **전에** body 에 건다. 자식 화면의 effect 가 부모보다 먼저 돌기 때문이다.
        // 팀원이 담당 과제를 고치는 중이면(ProjectDetail 이 readonly 를 뗐다, TODO 233) 다시 걸지 않는다 — 저장 뒤 meta 를 다시 읽어도 단추가 사라지지 않게
        document.body.classList.toggle("readonly", Boolean(loaded.readonly) && !document.body.classList.contains("member-editing"));
        applyServerLimits(loaded.limits); // 364 — 입력 한도는 서버의 것
        setMeta(loaded);
        // 작성자를 정하지 않으면 기록에 작성자가 비어 쌓인다. 한 번 알려 준다. 바깥(읽기 전용)에는 설정이 닫혀 있으니 묻지 않는다.
        if (loaded.readonly) setAuthor(null);
        else {
          // 명부의 팀장이 있으면 작성자가 정해진 것이다 (TODO 235)
          api.settings().then((settings) => setAuthor(settings.leader || settings.author)).catch(() => setAuthor(null));
          // 162 때 브라우저 안에 남은 쓰던 글을 데이터 폴더로 옮긴다 — 한 번, 조용히 (TODO 170). 바깥에서는 올릴 수 없다
          void migrateBrowserDrafts();
        }
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(loadMeta, [loadMeta]);

  // 276 ⑦ — 다른 PC(팀장 · 팀원 · 읽기)의 열린 화면은 설정이 바뀌어도 새로 고칠 때까지 옛 목록(속성 이름 · 분류 · 면담 구분)이었다.
  // 창으로 돌아올 때(포커스 · 탭 보임) 메타만 다시 읽어 바뀌었으면 바꾼다 — 30초에 한 번까지, 설정 끝점은 부르지 않는다(바깥에서 막혀 있다)
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      api.meta()
        .then((loaded) => setMeta((now) => (now && JSON.stringify(now) === JSON.stringify(loaded) ? now : loaded)))
        .catch(() => undefined);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  // 브라우저 탭 제목 (TODO 169) — 과제 · 접수를 여러 탭으로 열어도 구분되게. 과제 · 접수 화면은
  // 제목을 알고 나서 스스로 고친다(pageTitle).
  useEffect(() => {
    if (route.name === "project" || route.name === "intake" || route.name === "person") return;
    setPageTitle(SCREEN_TITLES[route.name] ?? "");
  }, [route.name]);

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
  // 323 — 떠난 사람 띠지 · 빼기를 화면 어디서나 같은 목록으로(meta 를 받지 않는 카드도)
  setLeftPeople(meta.people_left);

  return (
    <div className="app">
      <header className="app-header" ref={headerRef}>
        <a className="brand" href="#/">
          <img className="brand-mark" src="/favicon.svg" alt="" width="22" height="22" />
          느린 나이테
        </a>
        {/* 373 (C15) — 좁은 창(1100px 아래)에서는 메뉴를 [메뉴 ▾] 하나로 접는다. 넓으면 이 단추는 숨는다 */}
        <button type="button" className="ghost nav-toggle" aria-expanded={menuOpen} aria-controls="main-nav"
          data-testid="nav-toggle" onClick={() => setMenuOpen((open) => !open)}>
          메뉴 {menuOpen ? "▴" : "▾"}
        </button>
        <nav className={menuOpen ? "nav open" : "nav"} id="main-nav" onClick={() => setMenuOpen(false)}>
          <a href="#/" className={route.name === "home" ? "active" : undefined}>
            홈
          </a>
          {/* 접수 → 과제 순서 (TODO 136). 팀의 일이 그 순서로 흐른다. */}
          <a href="#/intakes" className={route.name === "intakes" || route.name === "intake" ? "active" : undefined}>
            과제접수
          </a>
          <a href="#/projects" className={route.name === "list" ? "active" : undefined}>
            과제목록
          </a>
          {/* 다년도 과제의 줄기를 한 화면에 (TODO 174) — 과제목록 바로 뒤: 과제를 다른 모양으로 보는 자리다 */}
          <a href="#/roadmap" className={route.name === "roadmap" ? "active" : undefined}>
            로드맵
          </a>
          <a href="#/reports" className={route.name === "reports" ? "active" : undefined}>
            보고대상
          </a>
          <a href="#/history" className={route.name === "history" ? "active" : undefined}>
            보고이력
          </a>
          <a href="#/skills" className={route.name === "skills" ? "active" : undefined}>
            팀원역량
          </a>
          {!meta.readonly && (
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
            // 검색어를 비우고 누르면 검색을 그만두는 것이므로 과제 목록으로 돌려보낸다.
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
            placeholder="검색 ( / ) — 낱말 여럿 · 담당:이름 · 태그: · 상태: · 연도:"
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
        {/* 공유를 켠 주인에게 — 팀원에게 알려 줄 주소와 오늘 접속 수 (TODO 192) */}
        {meta.share && (
          <span className="share-chip" title="팀원은 이 주소로 읽기 전용으로 봅니다. 이 PC 에서는 그대로 쓸 수 있습니다.">
            공유 중 <code>{meta.share.url}</code> · 오늘 {meta.share.visitors}명
          </span>
        )}
        {/* 길면 잘린다 — 마우스를 올리면 전체 경로가 보인다 (TODO 88). 바깥에는 경로를 주지 않는다 (191). */}
        {meta.vault && (
          <span className="vault-path" title={`데이터 위치: ${meta.vault}`}>
            {meta.vault}
          </span>
        )}
        {/* 누구로 열었나 (TODO 247) — 팀장 PC 는 "팀장 · 주소", 공유를 켠 서버 PC 는 "관리자" */}
        {meInfo.role === "leader" && (
          <span className="role-chip role-leader" data-role-chip title="명부의 팀장 PC 로 알아봤습니다 — 서버 운영(데이터 위치 · 자동 백업 폴더 · 되살리기 · 팀장 지정)은 서버 PC 에서 합니다">
            팀장{meInfo.ip ? ` · ${meInfo.ip}` : ""}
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
        // 팀원 PC (TODO 233) — 누구로 알아봤는지 · 무엇을 고칠 수 있는지
        <div className="readonly-band member-band" role="status">
          <b>{meInfo.name}</b> 님으로 접속 — 담당 과제 <b>{meInfo.projects.length}건</b>의 진행일지 · 첨부 · 개요, [담당과 역할]의 내 줄 · 내 경험을 고칠 수 있습니다.
          다른 것은 보기만 됩니다.
          {meInfo.projects.length > 0 && <a href={listLink({ owner: meInfo.name, year: "all" })}>내 과제 보기 →</a>}{" "}
          <a href={personLink(meInfo.name)}>내 이력 →</a>
        </div>
      ) : meta.readonly ? (
        <div className="readonly-band" role="status">
          <b>읽기 전용</b>으로 보고 있습니다 — 고치거나 더하려면 서버 PC 에서 여세요. 면담 기록 · 설정 · 삭제 보관함은 여기서 보이지 않습니다.
        </div>
      ) : null}
      {author === "" && !authorNoticeClosed && route.name !== "settings" && !meta.readonly && (
        <div className="author-notice">
          <span>
            <strong>작성자가 아직 정해지지 않았습니다.</strong> 지금 정해 두면 앞으로 쓰는 진행일지와
            보고에 작성자가 함께 기록됩니다.
          </span>
          <a href="#/settings">설정에서 지정</a>
          <button className="ghost small" onClick={() => setAuthorNoticeClosed(true)}>
            나중에
          </button>
        </div>
      )}
      <main>
        {/* 화면 하나가 그리다 멈춰도 메뉴는 살아 있게 (TODO 166) */}
        <ErrorBoundary resetKey={screenKey}>
        {route.name === "project" && (
          // 과제가 바뀌면 부품을 새로 세운다 — 열어 둔 편집 상태가 다른 과제로 새지 않게 (TODO 207, 접수 상세와 같이)
          <ProjectDetail
            key={route.id}
            projectId={route.id}
            meta={meta}
            onMetaChange={loadMeta}
            openReportId={route.reportId}
            openEntryId={route.entryId}
            back={route.back}
            edit={route.edit}
            openDraft={route.draft}
            changed={route.changed}
          />
        )}
        {route.name === "reports" && <ReportCandidates meta={meta} query={route.query} />}
        {route.name === "history" && <ReportHistory meta={meta} query={route.query} />}
        {route.name === "roadmap" && <Roadmap meta={meta} query={route.query} />}
        {route.name === "settings" && !meta.readonly && <Settings meta={meta} onSaved={loadMeta} back={route.back} query={route.query} />}
        {route.name === "settings" && meta.readonly && (
          // 읽기 전용 공유 (191) — 주소로 들어와도 설정은 열리지 않는다. 설정 화면은 묻는 것마다 403 이라 아예 세우지 않는다.
          <p className="hint readonly-note">설정은 서버 PC 에서만 엽니다. <a href="#/">홈으로</a></p>
        )}
        {route.name === "search" && <SearchResults query={route.query} meta={meta} back={route.back} />}
        {route.name === "list" && <ProjectList meta={meta} onMetaChange={loadMeta} query={route.query} />}
        {route.name === "home" && <Home meta={meta} onMetaChange={loadMeta} query={route.query} />}
        {route.name === "skills" && <Skills meta={meta} query={route.query} />}
        {route.name === "person" && <PersonHistory key={route.person} meta={meta} name={route.person} back={route.back} />}
        {route.name === "experience" && <ExperienceDetail key={route.id} id={route.id} back={route.back} />}
        {route.name === "experienceImport" && <ExperienceImport key={route.person} name={route.person} />}
        {route.name === "experienceExport" && <ExperienceExport key={route.person} name={route.person} />}
        {route.name === "help" && <Help />}
        {route.name === "intakes" && <IntakePool meta={meta} query={route.query} onMetaChange={loadMeta} />}
        {route.name === "intake" && (
          <IntakeDetail
            key={route.id}
            intakeId={route.id}
            meta={meta}
            back={route.back}
            onMetaChange={loadMeta}
            openDraft={route.draft}
          />
        )}
        </ErrorBoundary>
      </main>
      <Toast />
      {/* 화면마다 따로 두지 않는다 — 요청의 핵심이 "어디서나 같은 자리"다. */}
      <ScrollTop />
    </div>
  );
}

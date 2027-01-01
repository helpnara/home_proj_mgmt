import { listFor } from "./PickChips";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SearchX, Sprout } from "lucide-react";
import EmptyState from "./EmptyState";
import { api } from "../api";
import { notifyError, notifyInfo } from "../notify";
import { FORM_SHOWN_WARNING, warningList } from "../inputRules";
import { isManager } from "../me";
import { isReadonly } from "../readonly";
import type { Meta, Project } from "../types";
import { formatDate, budgetPercent, budgetTone, cellCount, cellEffect, DASH, daysUntil, dueLabel, EFFECT_UNIT, keepInView, openRowClick, repeatLabel, sinceText, sumBy, useLatest } from "../util";
import { storageGet, storageSet, useScrollMemory } from "../storage";
import TotalRow from "./TotalRow";
import ProblemsBanner from "./ProblemsBanner";
import { backTarget, projectLink, useAddressBar } from "../nav";
import { isMine, MineTag, MineToggle, mineClass } from "../mine";
import SortHeader, { type SortState } from "./SortHeader";
import LoadError from "./LoadError";
import Dashboard from "./Dashboard";
import ProjectBoard from "./ProjectBoard";
import ProjectForm from "./ProjectForm";
import CopyTableButton from "./CopyTableButton";
import { isLeader, leftLabel, withLeftMark } from "../people";
import { TypeBadge, YearStatusBadge, shownStatus } from "./StatusBadge";
import RunningLine from "./RunningLine";
import StageBand from "./StageBand";
import PopMenu from "./PopMenu";

interface Props {
  meta: Meta;
  onMetaChange: () => void;
  /** 주소에 실려 온 거른 조건. 일을 정리 돌아왔을 때 그대로 살아난다. */
  query: string;
}

/** 해가 바뀌면 지난해 일이 계속 섞인다. 첫 화면은 **올해**만 보여 준다 (TODO 67). */
const THIS_YEAR = String(new Date().getFullYear());

const DEFAULT_FILTERS = {
  status: "", type: "", group: "", tag: "", owner: "", partner: "", due: "",
  year: THIS_YEAR, sort: "updated", order: "",
  // 홈에서만 거는 조건 — 상자는 없고 주소로만 온다. 완료일의 연도(TODO 104)와
  // "완료했는데 쓴 돈을 안 적은 것"(TODO 106-C).
  done_year: "", verified: "",
  // 그 해에 새로 착수한 일만 — 번호의 연도 (TODO 181). 홈의 "신규 착수" 가 이리로 온다.
  new: "",
  // 떠난 담당자가 남아 있는 끝나지 않은 일 (TODO 122). 홈이 이리로 데려온다.
  owner_left: "",
  // 금액이 적힌 일 (TODO 124) · 예산 관리 안 함 (TODO 125)
  effect: "", no_effect: "",
  // 일의 분류 넷 (TODO 136)
  nature: "", category: "", delivery: "", cost_kind: "",
  // 339 — 번호 · 이름 찾기(본문은 보지 않는다 — 내용 찾기는 위의 전체 검색)
  find: "",
  // 454 — 팀원 PC 의 [내 일만](화면에서 거른다 — 서버로 보내지 않는다)
  mine: "",
  // 어디서 왔는지 (TODO 127). 거르는 조건이 아니라 **돌아갈 곳**이다 — 서버로 보내지 않고,
  // 조건을 바꿔도 주소에 남아 있어야 한다(그래야 거르다가도 홈으로 돌아간다).
  back: "",
};

/**
 * 고를 수 있는 연도 (TODO 96).
 *
 * 예전에는 *올해부터 5년 전까지* 를 그냥 세웠다. 그래서 **일이 한 건도 없는 해**가
 * 목록에 서고, 골라 보면 0건이었다 — 홈과 구성원 역량은 이미 "일이 있는 해" 만 세우고
 * 있었으니 화면마다 말이 달랐다.
 *
 * 세우는 것은 셋을 합친 것이다.
 * - 일이 실제로 있는 해 (`meta.years` — 일의 수행기간이 걸친 해 전부, TODO 181)
 * - **올해** — 아직 올해 일이 없어도 "올해만 보기" 는 뜻이 통해야 하고, 그것이 기본값이다
 * - 지금 주소가 가리키는 해 — 즐겨찾기해 둔 `?year=2019` 가 빈칸으로 보이면 안 된다
 */
function yearOptions(available: string[] | undefined, selected: string): string[] {
  const years = new Set([...(available ?? []), THIS_YEAR]);
  if (selected && selected !== ALL_YEARS) years.add(selected);
  return [...years].sort((a, b) => Number(b) - Number(a));
}

/**
 * [전체]를 나타내는 값.
 *
 * 빈 문자열로 두면 주소에서 사라져 **기본값(올해)과 구분되지 않는다.**
 * 그러면 "전체"로 놓고 즐겨찾기해도 다시 열 때 올해로 돌아온다.
 * 주소가 뜻하는 바가 흔들리지 않게 [전체]에는 이름을 준다.
 */
const ALL_YEARS = "all";

/** 서버에는 연도만 넘긴다 — [전체]는 조건이 없는 것이다. */
function toQuery(filters: typeof DEFAULT_FILTERS): Record<string, string> {
  // back 은 화면의 것이지 조건이 아니다 — 서버에 보내지 않는다 (TODO 127).
  const { back: _back, mine: _mine, ...rest } = filters;
  return { ...rest, year: filters.year === ALL_YEARS ? "" : filters.year };
}

/** 열 머리글 → 서버가 아는 정렬 이름. 여기 없는 열은 눌러도 아무 일이 없다. */
const COLUMN_SORTS: Record<string, { key: string; first?: "asc" | "desc" }> = {
  일: { key: "title" },
  상태: { key: "status" },
  속성: { key: "type" },
  성격: { key: "nature" },
  그룹: { key: "group" },
  담당자: { key: "owner" },
  태그: { key: "tag" },
  마감: { key: "due" },
  예산: { key: "effect", first: "desc" },
  기록: { key: "entries", first: "desc" },
  "최근 업데이트": { key: "updated", first: "desc" },
  // 338 — "정리 경과일순" 일 때만 서는 칸
  "마지막 정리": { key: "reported" },
};

/** 316 — 우리집일은 100줄씩 그린다(1000개면 85 화면이 됐다) */
const PAGE_ROWS = 100;

/** 예산 칸의 합계 — 줄과 같은 `예산 → 쓴 돈` 모양. 둘 다 0 이면 `-` 하나 (TODO 157 · 158) */
function effectTotal(expected: number, verified: number): string {
  const [left, right] = [cellEffect(expected), cellEffect(verified)];
  return left === DASH && right === DASH ? DASH : `${left} → ${right}`;
}

function readFilters(params: URLSearchParams): typeof DEFAULT_FILTERS {
  const values = { ...DEFAULT_FILTERS };
  for (const key of Object.keys(values) as (keyof typeof values)[]) {
    values[key] = params.get(key) ?? DEFAULT_FILTERS[key];
  }
  return values;
}

/** 가정용 TODO 35 U2 — [칸 고르기]로 숨길 수 있는 칸. 일 · 상태 · 속성은 늘 보인다 */
const OPTIONAL_COLS: [string, string][] = [
  ["nature", "성격"], ["group", "그룹"], ["owners", "담당자"], ["tags", "태그"], ["due", "마감"], ["effect", "예산"], ["entries", "기록"], ["updated", "최근 업데이트"],
];

export default function ProjectList({ meta, onMetaChange, query }: Props) {
  // 처음에는 null — 받기 전에 "일이 없습니다" 가 깜빡이지 않게 (TODO 210 ②)
  const [projects, setProjects] = useState<Project[] | null>(null);
  // 조건은 주소에서 시작한다. 처음 열 때든, 일을 정리 돌아왔을 때든 같은 길이다.
  const [filters, setFilters] = useState(() => readFilters(new URLSearchParams(query)));
  // 가정용 TODO 22 — 되풀이 일의 끝난 지난 회차(다음 번이 이미 있음)는 기본으로 숨긴다. 상태 · 완료일로 거를 때는 숨기지 않는다(홈 숫자와 맞게)
  const [allRounds, setAllRounds] = useState(false);
  const showClasses =
    (!!meta.classified_type && filters.type === meta.classified_type) || meta.classifications.some((info) => Boolean(filters[info.key]));
  // 가정용 TODO 35 U1 — 거르기 줄은 [내 일만] · 찾기 · 연도 · 정렬만 늘 보이고, 나머지 고르기 상자는 [더 거르기 ▾] 안에(펼친 것은 기억).
  const [moreOpen, setMoreOpen] = useState(() => storageGet("md-mgmt:list-more") === "1");
  // U2 — 손으로 숨긴 칸(기억). 값이 하나도 없는 칸은 이것과 상관없이 저절로 숨는다
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(() => new Set((storageGet("md-mgmt:list-cols-hidden") || "").split(",").filter(Boolean)));
  const [view, setView] = useState<"table" | "board">(
    () => (storageGet("md-mgmt:view") === "board" ? "board" : "table"), // 막힌 PC 에서도 넘어지지 않게 (TODO 212)
  );
  // 홈의 [첫 일 만들기]가 `#/projects?new=1` 로 보낸다 (TODO 84).
  // 조건이 아니라 한 번 쓰고 마는 신호라 filters 에 넣지 않는다 — 주소에도 남기지 않는다.
  const [creating, setCreating] = useState(() => new URLSearchParams(query).get("new") === "1");
  // 가정용 TODO 92 — 긴 양식을 닫으면 누른 단추가 있던 머리로(목록 한가운데에 떨어지지 않게), 열면 양식이 보이게
  const wasCreating = useRef(creating);
  useLayoutEffect(() => {
    if (wasCreating.current === creating) return;
    wasCreating.current = creating;
    if (creating) keepInView(document.querySelector<HTMLElement>("[data-new-project]"));
    else window.scrollTo({ top: 0, behavior: "instant" });
  }, [creating]);
  const [error, setError] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  // 일이 늘거나 다시 읽었을 때 대시보드도 같이 갱신한다.
  const [refreshKey, setRefreshKey] = useState(0);

  // 조건을 빨리 바꾸면 앞 요청이 늦게 올 수 있다 — 마지막 요청만 받는다 (TODO 210 ①)
  const latest = useLatest();
  const load = useCallback(() => {
    const mine = latest();
    api
      .listProjects(toQuery(filters))
      .then((rows) => {
        if (!mine()) return;
        setProjects(rows);
        // 성공하면 지난 오류는 지운다. 안 그러면 한 번의 실패가 화면에 계속 남는다.
        setError(null);
      })
      .catch((err: Error) => mine() && setError(err.message));
  }, [filters, latest]);

  useEffect(load, [load]);
  // 일을 열었다 [← 우리집일] 으로 오면 보던 자리로 (TODO 210 ③)
  // 316 — 많으면 100줄씩. 합계 · [표 복사]는 걸러진 전체 그대로. 일을 열었다 돌아오면 펼친 만큼 그대로(창마다)
  const shownKey = () => `md-mgmt:list-shown:${window.location.hash}`;
  const [shown, setShown] = useState(() => Number(storageGet(shownKey(), "session")) || PAGE_ROWS);
  const firstFilters = useRef(true);
  useEffect(() => {
    if (firstFilters.current) { firstFilters.current = false; return; }
    setShown(PAGE_ROWS);          // 거르기 · 정렬을 바꾸면 처음 100줄부터
  }, [filters]);
  const showMore = (n: number) => {
    setShown(n);
    storageSet(shownKey(), String(n), "session");
  };
  useScrollMemory(projects !== null);

  // 고른 조건과 주소를 맞춘다. 기본값은 적지 않아 주소가 짧게 유지된다.
  useAddressBar(
    "projects",
    Object.fromEntries(
      Object.entries(filters).filter(
        ([key, value]) => value !== DEFAULT_FILTERS[key as keyof typeof DEFAULT_FILTERS],
      ),
    ) as Record<string, string>,
    (params) => setFilters(readFilters(params)),
  );

  // 339 — 찾기 칸은 치는 대로 바로 부르지 않고 멈춘 뒤에(주소 · 목록이 글자마다 바뀌지 않게)
  const [findText, setFindText] = useState(filters.find);
  useLayoutEffect(() => setFindText(filters.find), [filters.find]);
  useEffect(() => {
    if (findText === filters.find) return;
    const timer = window.setTimeout(() => setFilters((prev) => ({ ...prev, find: findText.trim() })), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findText]);
  // 353 — 여러 개 골라 한꺼번에(대표 · 관리자만 — 구성원 · 읽기는 줄 앞 칸이 없다). 거르기를 바꾸면 고른 것을 푼다
  const canBulk = isManager() && !isReadonly();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useLayoutEffect(() => setPicked(new Set()), [filters]);
  // 338 — 정리 경과일순일 때 "마지막 정리" 칸
  const reportedSort = filters.sort === "reported";
  const setFilter = (key: string, value: string) =>
    setFilters((prev) => ({ ...prev, [key]: value }));
  // 331 — 거른 조건이 하나라도 있나(정렬 · 돌아갈 곳은 조건이 아니다). [조건 지우기]와 빈 목록 안내가 본다
  const narrowed = (Object.keys(DEFAULT_FILTERS) as (keyof typeof DEFAULT_FILTERS)[])
    .some((key) => !["sort", "order", "back"].includes(key) && filters[key] !== DEFAULT_FILTERS[key]);
  // U1 — [더 거르기] 안에서 걸린 조건 수(접혀 있어도 걸린 것이 있음을 알린다)
  const moreCount = (["status", "type", "group", "tag", "owner", "partner", "new", "due", ...meta.classifications.map((info) => info.key)] as string[])
    .filter((key) => Boolean((filters as Record<string, string>)[key])).length;
  const clearFilters = () =>
    setFilters((prev) => ({ ...DEFAULT_FILTERS, sort: prev.sort, order: prev.order, back: prev.back }));

  // 정렬 선택 상자와 열 머리글이 같은 값을 본다 — 둘이 따로 놀면 무엇이 이기는지 헷갈린다.
  const sortState: SortState | null = filters.order
    ? { key: filters.sort, order: filters.order as "asc" | "desc" }
    : null;
  const onSort = (next: SortState) =>
    setFilters((prev) => ({ ...prev, sort: next.key, order: next.order }));
  // 한 줄 칸은 `nowrap`, 일·담당자·태그는 좁혀 두 줄까지 접힌다 (TODO 160). 칸 모양은 이름표로 준다.
  const header = (label: string, className?: string) => {
    const column = COLUMN_SORTS[label];
    return { sortKey: column?.key, first: column?.first, current: sortState, onSort, className };
  };

  // 합계 줄이 더하는 예산 — 연도를 골랐으면 **그 해에 세는 것만**(끝나는 해가 그 해). 홈의 금액과 같다 (TODO 181)
  const roundsHideable = !filters.status && !filters.done_year;
  const pastRounds = roundsHideable ? (projects ?? []).filter((p) => p.repeat_next && p.status === "done") : [];
  const allRows = allRounds ? projects ?? [] : (projects ?? []).filter((p) => !pastRounds.includes(p));
  // 가정용 TODO 28 (기업용 454) — 내 일(담당 · 참여) 수는 늘 보이고, [내 일만]을 누를 때만 좁힌다
  const mineCount = allRows.filter((project) => isMine(project.id)).length;
  const rows = filters.mine ? allRows.filter((project) => isMine(project.id)) : allRows;
  const printConditions = [
    filters.year === "all" ? "연도 전체" : `${filters.year}년`,
    filters.status && `상태 ${meta.statuses.find((status) => status.key === filters.status)?.label ?? filters.status}`,
    filters.type && `속성 ${meta.types.find((type) => type.key === filters.type)?.label ?? filters.type}`,
    filters.nature && `성격 ${filters.nature}`,
    filters.group && `그룹 ${filters.group}`,
    filters.tag && `태그 ${filters.tag}`,
    filters.owner && `담당자 ${filters.owner}`,
    filters.partner && `함께하는 사람 ${filters.partner}`,
    filters.due && (filters.due === "overdue" ? "날짜가 지난 일" : `마감 ${filters.due}일 이내`),
    filters.new && "새로 시작한 일만",
    filters.find && `찾기 “${filters.find}”`,
    filters.mine && "내 일만",
  ].filter(Boolean) as string[];
  const visibleIds = rows.slice(0, shown).map((project) => project.id);   // 353 — [모두 고르기]는 보이는 줄만
  const effectRows =
    filters.year === ALL_YEARS ? rows : rows.filter((p) => !p.effect_year || p.effect_year === filters.year);

  // U2 — 값이 하나도 없는 칸은 저절로 숨긴다(걸러진 줄 전체 기준). 손으로 숨긴 칸은 [칸 고르기]가 기억한다
  const autoEmpty = new Set<string>();
  if (rows.length > 0) {
    if (!rows.some((p) => p.nature)) autoEmpty.add("nature");
    if (!rows.some((p) => p.group)) autoEmpty.add("group");
    if (!rows.some((p) => p.tags.length > 0)) autoEmpty.add("tags");
    if (!rows.some((p) => p.effect_expected != null || p.effect_verified != null)) autoEmpty.add("effect");
  }
  const col = (key: string) => !hiddenCols.has(key) && !autoEmpty.has(key);
  const colCount = 3 + OPTIONAL_COLS.filter(([key]) => col(key)).length + (reportedSort ? 1 : 0) + (canBulk ? 1 : 0);

  return (
    <section className="project-list">
      {/* 홈에서 숫자를 눌러 들어오면 돌아갈 길을 그린다 (TODO 127).
          메뉴로 들어온 경우에는 온 곳이 없으므로 그리지 않는다 — 없는 길을 만들지 않는다. */}
      {filters.back && (
        <a className="back" href={backTarget(filters.back).href}>
          ← {backTarget(filters.back).label}
        </a>
      )}
      {/* 메뉴마다 같은 머리 — 제목 한 줄 + 설명 한 줄 (TODO 147) */}
      <div className="page-head with-action">
        <div>
          <h1>우리집일</h1>
          <p className="hint page-desc">일을 상태·속성·그룹·담당자·연도로 거르고 정렬합니다. 줄을 누르면 일 화면으로 갑니다.</p>
        </div>
        {/* 화면의 주 단추는 머리줄 오른쪽 (TODO 308) */}
        <button onClick={() => setCreating(true)}>새 일 추가</button>
      </div>
      {/* 가정용 TODO 36 — 인쇄에는 거르기 줄 대신 **걸러 본 조건 한 줄** */}
      <p className="print-only print-note" data-testid="print-note">
        <b>조건</b> {printConditions.join(" · ")} — {rows.length > shown ? `일 ${rows.length}건 가운데 ${shown}건` : `일 ${rows.length}건`}
      </p>
      <Dashboard
        refreshKey={refreshKey}
        filters={filters}
        onFilter={(key, value) => setFilter(key, value)}
      />

      <div className="toolbar">
        <div className="filters">
          <MineToggle on={!!filters.mine} count={projects === null ? null : mineCount} onToggle={() => setFilter("mine", filters.mine ? "" : "1")} />
          <input
            type="search"
            className="list-find"
            placeholder="번호 · 이름"
            aria-label="번호 · 이름으로 찾기"
            value={findText}
            onChange={(event) => setFindText(event.target.value)}
            data-testid="list-find"
          />
          {/* 첫 화면이 늘 전체면 해가 갈수록 쓸모가 떨어진다. 기본은 올해다.
              세우는 해는 **일이 실제로 있는 해**뿐이다 (TODO 96). */}
          <select value={filters.year} onChange={(event) => setFilter("year", event.target.value)} aria-label="연도">
            <option value={ALL_YEARS}>연도 전체</option>
            {yearOptions(meta.years, filters.year).map((year) => (
              <option key={year} value={year}>
                {year}년
              </option>
            ))}
          </select>
          {/* 선택 상자와 열 머리글은 같은 값을 쓴다. 상자에서 고르면 그 정렬이 원래 갖는
              방향을 따르고(order 를 비운다), 머리글을 누르면 방향까지 정한다. */}
          <select
            value={filters.sort}
            onChange={(event) =>
              setFilters((prev) => ({ ...prev, sort: event.target.value, order: "" }))
            }
          >
            <option value="updated">최근 업데이트순</option>
            <option value="due">마감일순</option>
            <option value="reported">정리 경과일순</option>
            <option value="effect">예산 큰 순</option>
            <option value="created">생성순</option>
            <option value="title">이름순</option>
          </select>
          <button type="button" className={`ghost more-filters-toggle${moreOpen ? " on" : ""}`} aria-expanded={moreOpen} aria-controls="list-more-filters"
            data-testid="list-more-toggle" title="상태 · 속성 · 그룹 · 태그 · 담당자 · 마감으로 더 거르기"
            onClick={() => setMoreOpen((open) => { storageSet("md-mgmt:list-more", open ? "0" : "1"); return !open; })}>
            더 거르기{moreCount > 0 && <span className="more-filters-count" data-testid="list-more-count">{moreCount}</span>}
            <span aria-hidden="true"> {moreOpen ? "▴" : "▾"}</span>
          </button>
          {narrowed && (
            <button type="button" className="ghost small" onClick={clearFilters} data-testid="list-clear">
              조건 지우기
            </button>
          )}
        </div>
        <div className="toolbar-actions">
          <div className="view-switch">
            {(["table", "board"] as const).map((option) => (
              <button
                key={option}
                className={view === option ? "active" : "ghost"}
                onClick={() => {
                  setView(option);
                  storageSet("md-mgmt:view", option);
                }}
              >
                {option === "table" ? "표" : "보드"}
              </button>
            ))}
          </div>
          {view === "table" && (
            <PopMenu label="칸 고르기" className="cols-pick" testid="cols-toggle" closeOnPick={false} title="표에 보일 칸 고르기">
              <div className="cols-pop" data-testid="cols-pop" role="group" aria-label="표에 보일 칸">
                {OPTIONAL_COLS.map(([key, label]) => (
                  <label key={key} className="cols-item" title={autoEmpty.has(key) ? "지금 목록에는 값이 하나도 없어 저절로 숨었습니다" : undefined}>
                    <input type="checkbox" checked={!hiddenCols.has(key)}
                      onChange={(event) => setHiddenCols((prev) => {
                        const next = new Set(prev);
                        if (event.target.checked) next.delete(key); else next.add(key);
                        storageSet("md-mgmt:list-cols-hidden", [...next].join(","));
                        return next;
                      })} />
                    {label}{autoEmpty.has(key) && <span className="muted"> · 값 없음</span>}
                  </label>
                ))}
                <p className="hint">값이 하나도 없는 칸은 저절로 숨습니다.</p>
              </div>
            </PopMenu>
          )}
          {/* 지금 걸러진 줄 그대로 엑셀로 (TODO 108). 화면의 표와 열이 같다. */}
          <CopyTableButton
            headers={["번호", "일", "상태", "속성", "성격", "그룹", "담당자", "함께하는 사람", "태그", "시작", "마감", `예산(${EFFECT_UNIT})`, `쓴 돈(${EFFECT_UNIT})`, "기록", "정리 전"]}
            rows={() =>
              rows.map((project) => [
                project.id,
                project.title,
                meta.statuses.find((status) => status.key === shownStatus(project))?.label ?? shownStatus(project),
                meta.types.find((type) => type.key === project.type)?.label ?? project.type ?? "",
                project.nature ?? "",
                project.group ?? "",
                project.owners.join(", "),
                project.partners.map((partner) => partner.team).join(", "),
                project.tags.join(", "),
                project.start_date ?? "",
                project.due_date ?? "",
                project.effect_expected ?? "",
                project.effect_verified ?? "",
                project.entry_count,
                project.unreported_entries ?? "",
              ])
            }
          />
        </div>
      </div>
      {moreOpen && (
        <div className="toolbar more-filters" id="list-more-filters" data-testid="list-more-filters">
          <div className="filters">
          <select value={filters.status} onChange={(event) => setFilter("status", event.target.value)}>
            <option value="">상태 전체</option>
            {meta.statuses.map((status) => (
              <option key={status.key} value={status.key}>
                {status.label}
              </option>
            ))}
          </select>
          <select value={filters.type} onChange={(event) => setFilter("type", event.target.value)}>
            <option value="">속성 전체</option>
            <option value="none">미지정</option>
            {meta.types.map((type) => (
              <option key={type.key} value={type.key}>
                {type.label}
              </option>
            ))}
          </select>
          <select value={filters.group} onChange={(event) => setFilter("group", event.target.value)}>
            <option value="">그룹 전체</option>
            {/* 홈의 그룹별 표가 [미지정] 줄을 세우고 이리로 이어 준다 — 상자도 그 말을
                할 수 있어야 한다. 안 적은 일이 하나도 없으면 세우지 않는다 (TODO 96). */}
            {meta.groups_none && <option value="none">미지정</option>}
            {meta.groups.map((group) => (
              <option key={group} value={group}>
                {group}
              </option>
            ))}
          </select>
          <select value={filters.tag} onChange={(event) => setFilter("tag", event.target.value)}>
            <option value="">태그 전체</option>
            {/* 진행일지에만 붙은 태그로 일을 거르면 늘 0건이다 (TODO 96) */}
            {(meta.project_tags ?? meta.tags).map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
          <select value={filters.owner} onChange={(event) => setFilter("owner", event.target.value)}>
            <option value="">담당자 전체</option>
            <option value="none">미지정</option>
            {withLeftMark(meta.owners).map(({ name, label }) => (
              <option key={name} value={name}>
                {label}
              </option>
            ))}
          </select>
          {/* 함께하는 곳 (TODO 92). **아직 아무 데도 안 적었으면 세우지 않는다** —
              쓰지 않는 가족에게까지 고를 것 없는 선택 상자를 늘릴 이유가 없다.
              곳과 그쪽 담당자를 한 상자에 담는다. 어느 쪽을 기억하든 찾힌다. */}
          {(meta.partner_teams?.length || meta.partner_people?.length) > 0 && (
            <select value={filters.partner} onChange={(event) => setFilter("partner", event.target.value)}>
              <option value="">함께하는 사람 전체</option>
              {meta.partner_teams?.length > 0 && (
                <optgroup label="어디">
                  {meta.partner_teams.map((team) => (
                    <option key={team} value={team}>
                      {team}
                    </option>
                  ))}
                </optgroup>
              )}
              {meta.partner_people?.length > 0 && (
                <optgroup label="누구">
                  {meta.partner_people.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          )}
          {/* 일의 분류 넷 (TODO 136). 목록은 설정에서 온다. 넷은 스마트과제의 칸이라
              **속성에서 스마트과제를 골랐거나 분류 조건이 이미 걸려 있을 때만** 세운다 —
              늘 세우면 거르기 줄이 두 줄로 넘어가고, 다른 속성을 볼 때는 쓸 일이 없다. */}
          {showClasses && meta.classifications.map((info) => (
            <select
              key={info.key}
              value={filters[info.key]}
              onChange={(event) => setFilter(info.key, event.target.value)}
              aria-label={info.label}
            >
              <option value="">{info.label} 전체</option>
              {info.items.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
              {/* 목록에서 빠진 예전 값으로 걸려 왔으면 그 값도 보여 준다 — 빈칸으로 보이면 안 된다 */}
              {filters[info.key] && filters[info.key] !== "none" && !info.items.includes(filters[info.key]) && (
                <option value={filters[info.key]}>{filters[info.key]}</option>
              )}
              <option value="none">미지정</option>
            </select>
          ))}
          {/* 연도는 그 해에 수행한 일 전부(다년도 일은 해마다). 그중 그 해에 시작한 것만 (TODO 181) */}
          {filters.year !== ALL_YEARS && (
            <label className="roadmap-check list-new-check" title="일 번호의 연도가 이 해인 일 — 그 해에 새로 시작한 일">
              <input
                type="checkbox"
                checked={filters.new === "1"}
                onChange={(event) => setFilter("new", event.target.checked ? "1" : "")}
              />
              새로 시작한 일만
            </label>
          )}
          <select value={filters.due} onChange={(event) => setFilter("due", event.target.value)}>
            <option value="">마감 전체</option>
            <option value="overdue">날짜가 지난 일</option>
            <option value="7">7일 이내</option>
            <option value="14">14일 이내</option>
            <option value="30">30일 이내</option>
          </select>
          </div>
          <div className="toolbar-actions">
          <button data-write
            className="ghost"
            disabled={reindexing}
            onClick={async () => {
              setReindexing(true);
              const result = await api.reindex().catch((err: Error) => {
                notifyError(err.message);
                return null;
              });
              setReindexing(false);
              if (!result) return;
              load();
              onMetaChange();
              setRefreshKey((value) => value + 1);
            }}
            title="폴더를 직접 수정했을 때 다시 읽어들입니다"
          >
            {reindexing ? "읽는 중…" : "다시 읽기"}
          </button>
          </div>
        </div>
      )}
      {/* 첨부가 많으면 몇 분 — 일 폴더 n / N 을 보인다 (TODO 268) */}
      <RunningLine active={reindexing} runKey="reindex" label="다시 읽기" />

      {creating && (
        <div className="card" data-new-project>
          <h2>새 일</h2>
          <ProjectForm
            meta={meta}
            onMetaChange={onMetaChange}
            submitLabel="만들기"
            onCancel={() => setCreating(false)}
            onSubmit={async (payload) => {
              const created = await api.createProject(payload);
              // 가정용 TODO 24 — 되풀이를 골라 만들면 지난 회차와 잇기 · 마감 12-31 을 알린다(폼이 이미 보인 경고는 빼고)
              for (const warning of warningList(created, FORM_SHOWN_WARNING))
                if (/지난 회차|12-31 로 적었습니다|연도 말을 빼고/.test(warning)) notifyInfo(`만들었습니다 — ${warning}`);
              setCreating(false);
              onMetaChange();
              setRefreshKey((value) => value + 1);
              // 만들면 대개 곧바로 개요나 첫 기록을 쓴다. 상세로 데려간다.
              window.location.hash = projectLink(created.id);
            }}
          />
        </div>
      )}

      {error && <LoadError message={error} onRetry={load} />}

      {/* 읽지 못한 파일 · 값 — [다시 읽기] 를 누르기 전에도 늘 보인다 (TODO 164) */}
      <ProblemsBanner problems={meta.problems ?? []} onReindexed={() => { load(); onMetaChange(); }} />

      {projects === null && !error && <p className="muted loading-line list-loading" role="status">불러오는 중…</p>}

      {/* 가정용 TODO 22 — 되풀이 일의 지난 회차 */}
      {projects !== null && pastRounds.length > 0 && (
        <p className="hint past-rounds" data-testid="past-rounds">
          {allRounds ? (
            <>반복 일의 지난 회차 {pastRounds.length}건도 보는 중 </>
          ) : (
            <>반복 일의 <b>끝난 지난 회차 {pastRounds.length}건</b>은 숨겼습니다 — 일의 머리의 단계 흐름 · 로드맵에서도 봅니다. </>
          )}
          <button type="button" className="link-button screen-only" onClick={() => setAllRounds((now) => !now)}>
            {allRounds ? "지난 회차 숨기기" : "지난 회차 보기"}
          </button>
        </p>
      )}

      {projects !== null && view === "board" && <ProjectBoard meta={meta} projects={rows} year={filters.year === ALL_YEARS ? undefined : filters.year} />}

      {/* 353 — 여러 개 골라 한꺼번에(대표 · 관리자). 고른 것이 있을 때만 선다 */}
      {canBulk && picked.size > 0 && view === "table" && (
        <BulkBar meta={meta} ids={[...picked]} onDone={() => { setPicked(new Set()); load(); onMetaChange(); }} onClear={() => setPicked(new Set())} />
      )}

      {projects !== null && view === "table" && (
      /* 좁은 화면에서는 표만 가로로 민다 — 한 줄 칸을 다시 꺾지 않는다 (TODO 160) */
      <div className="table-scroll">
      <table className="grid project-table fit-cols">
        <thead>
          <tr>
            {canBulk && (
              <th className="col-pick">
                <input type="checkbox" aria-label="보이는 일 모두 고르기" data-testid="pick-all"
                  checked={visibleIds.length > 0 && visibleIds.every((id) => picked.has(id))}
                  onChange={(event) => setPicked((prev) => {
                    const next = new Set(prev);
                    visibleIds.forEach((id) => (event.target.checked ? next.add(id) : next.delete(id)));
                    return next;
                  })} />
              </th>
            )}
            <SortHeader {...header("일", "col-title fill-col")}>일</SortHeader>
            <SortHeader {...header("상태", "one-line")}>상태</SortHeader>
            <SortHeader {...header("속성", "one-line")}>속성</SortHeader>
            {/* 스마트과제는 성격이 중요하다 — 속성 바로 옆 (TODO 159) */}
            {col("nature") && <SortHeader {...header("성격", "one-line")}>성격</SortHeader>}
            {col("group") && <SortHeader {...header("그룹", "one-line")}>그룹</SortHeader>}
            {col("owners") && <SortHeader {...header("담당자", "col-owners")}>담당자</SortHeader>}
            {col("tags") && <SortHeader {...header("태그", "col-tags")}>태그</SortHeader>}
            {col("due") && <SortHeader {...header("마감", "one-line")}>마감</SortHeader>}
            {col("effect") && <SortHeader {...header("예산", "one-line num")}>
              <span title={`예산 → 쓴 돈 (${EFFECT_UNIT})`}>
                예산<span className="th-unit">{EFFECT_UNIT}</span>
              </span>
            </SortHeader>}
            {col("entries") && <SortHeader {...header("기록", "one-line num")}>기록</SortHeader>}
            {/* 338 — 정리 경과일순이면 그 기준(마지막 정리 · 경과)을 표에 보인다. 예전에는 왜 그 순서인지 보이지 않았다 */}
            {reportedSort && <SortHeader {...header("마지막 정리", "one-line")}>마지막 정리</SortHeader>}
            {col("updated") && <SortHeader {...header("최근 업데이트", "one-line")}>최근 업데이트</SortHeader>}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, shown).map((project) => {
            const due = dueLabel(project.due_date, project.status);
            const href = projectLink(project.id);
            return (
              // 줄 아무 데나 눌러도 열리지만, **제목은 진짜 링크**다 — 가운데 클릭 · Ctrl+클릭으로 새 탭, Tab 으로 닿는다 (TODO 210 ⑤)
              <tr key={project.id} onClick={(event) => openRowClick(event, href)}
                className={[picked.has(project.id) ? "picked" : "", mineClass(project.id)].filter(Boolean).join(" ") || undefined}>
                {canBulk && (
                  <td className="col-pick">
                    <input type="checkbox" aria-label={`${project.id} 고르기`} checked={picked.has(project.id)}
                      onChange={(event) => setPicked((prev) => {
                        const next = new Set(prev);
                        if (event.target.checked) next.add(project.id); else next.delete(project.id);
                        return next;
                      })} />
                  </td>
                )}
                <td className="col-title">
                  <span className="project-id">{project.id}</span>
                  <a className="project-title row-link" href={href}>
                    {project.title}
                  </a>
                  <StageBand stage={project.stage} />
                  <MineTag id={project.id} />
                </td>
                <td className="one-line" data-col="status">
                  {/* 연도를 고르면 그 해의 상태 — 숫자 · 거르기와 같은 기준 (TODO 184) */}
                  <YearStatusBadge project={project} meta={meta} year={filters.year === ALL_YEARS ? undefined : filters.year} />
                </td>
                {/* 가정용 TODO 51 — 빈 칸에는 `data-empty` 를 단다: 표에서는 `-` 로 자리를 지키지만, 휴대폰 카드에서는 그 칸을 통째로 뺀다
                    (전에는 속성이 없는 일의 카드에 `-` 하나가 딱지처럼 떠 있고 "담당 -" · "마감 -" 이 줄을 차지했다) */}
                <td className="one-line" data-col="type" data-empty={project.type || project.no_effect ? undefined : ""}>
                  {/* 속성이 없으면 표의 빈 값 `-` (158) — 딱지 부품의 `—` 는 표 밖의 규칙이다 (TODO 169) */}
                  {project.type ? <TypeBadge type={project.type} meta={meta} /> : <span className="muted">{DASH}</span>}
                  {/* 금액으로 재지 않는 일 (TODO 125) */}
                  {project.no_effect && (
                    <span className="tag" title="예산 관리를 안 하는 일">
                      예산 관리 안 함
                    </span>
                  )}
                </td>
                {/* 성격 — 스마트과제가 아니면 대개 비어 있다 (TODO 159) */}
                {col("nature") && <td data-col="nature" className={project.nature ? "one-line" : "one-line muted"}>{project.nature || DASH}</td>}
                {/* 그룹은 말줄임 없이 끝까지 — 중요한 정보라 바로 보여야 한다 (TODO 160 결정) */}
                {col("group") && <td className="one-line" data-col="group">{project.group || DASH}</td>}
                {col("owners") && <td className="owners col-owners" data-col="owners" data-empty={project.owners.length > 0 ? undefined : ""}>
                  {project.owners.length > 0
                    ? project.owners.map((name, i) => (
                        // 쉼표 **뒤의 빈칸은 이름 밖에** — 줄은 이름 사이에서만 바뀐다 (TODO 160)
                        <Fragment key={name}>
                          {i > 0 && ", "}
                          <span className="owner-name">
                          {name}
                          {isLeader(meta, name) && <span className="tag leader-tag">대표</span>}
                          {/* 떠난 사람은 이름 옆에 딱지. 이름 자체는 지우지 않는다 (TODO 122) */}
                          {leftLabel(meta, name) && (
                            <span className="tag left-tag">{leftLabel(meta, name)}</span>
                          )}
                          </span>
                        </Fragment>
                      ))
                    : DASH}
                </td>}
                {col("tags") && <td className="tags col-tags" data-col="tags">
                  {project.tags.length > 0
                    ? project.tags.map((tag) => (
                        <span key={tag} className="tag">
                          {tag}
                        </span>
                      ))
                    : <span className="muted">{DASH}</span>}
                </td>}
                {col("due") && <td className="one-line" data-col="due" data-empty={project.due_date || due ? undefined : ""}>
                  {/* 끝난 일은 남은 날짜 없이 마감일만 보여 준다. 남은 날과 날짜는 한 줄에 나란히 (TODO 160) */}
                  {due && <span className={`due due-${due.tone}`}>{due.text}</span>}
                  <span className="due-date" title={project.due_date ?? undefined}>{project.due_date ? formatDate(project.due_date) : DASH}</span>
                </td>}
                {col("effect") && <td className="effect-col one-line num" data-col="effect">
                  {(() => {
                    // 예산 → 쓴 돈. 표 안이라 0·빈 값은 `-` (TODO 156 · 158)
                    const expected = project.effect_expected;
                    const verified = project.effect_verified;
                    if (expected == null && verified == null) return <span className="muted">{DASH}</span>;
                    // 연도를 골랐는데 예산을 다른 해(끝나는 해)에 세는 일 — 흐리게, 합계에서 뺀다 (TODO 181)
                    const elsewhere =
                      filters.year !== ALL_YEARS && project.effect_year && project.effect_year !== filters.year;
                    const text =
                      expected != null && verified != null
                        ? `${cellEffect(expected)} → ${cellEffect(verified)}`
                        : cellEffect(verified ?? expected);
                    return (
                      <span
                        className={`effect${verified != null ? " verified" : ""}${elsewhere ? " elsewhere" : ""}`}
                        title={
                          elsewhere
                            ? `예산은 끝나는 해(${project.effect_year}년)에 셉니다 — 이 해의 합계에는 들지 않습니다`
                            : verified != null
                              ? `쓴 돈 확인됨 (${EFFECT_UNIT})`
                              : `예산 — 쓴 돈은 아직 (${EFFECT_UNIT})`
                        }
                      >
                        {text}
                        {(() => {
                          // 가정용 TODO 13 — 예산 대비 쓴 돈
                          const percent = project.no_effect ? null : budgetPercent(expected, verified);
                          return percent == null ? null : (
                            <span className={`budget-pct ${budgetTone(percent)}`} title="예산 대비 쓴 돈"> {percent}%</span>
                          );
                        })()}
                      </span>
                    );
                  })()}
                </td>}
                {col("entries") && <td className="one-line num" data-col="entries">{cellCount(project.entry_count, "건")}</td>}
                {reportedSort && <td className="one-line" data-col="reported" data-testid="last-report-cell">{lastReportCell(project)}</td>}
                {col("updated") && <td className="one-line" data-col="updated">{project.updated_at ? formatDate(project.updated_at) : DASH}</td>}
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={colCount} className="empty">
                {/* 331 — 거른 탓이면 그렇다고 말하고 그 자리에서 풀게 한다(예전: "일이 없습니다"로 일이 없는 줄 알았다) */}
                {narrowed ? (
                  <EmptyState icon={SearchX} title="조건에 맞는 일이 없습니다.">
                    <button type="button" className="ghost small" onClick={clearFilters}>조건 지우기</button>
                  </EmptyState>
                ) : (
                  <EmptyState icon={Sprout} title="일이 없습니다. [새 일 추가]로 시작하세요.">
                    <button type="button" data-write onClick={() => setCreating(true)}>새 일 추가</button>
                  </EmptyState>
                )}
              </td>
            </tr>
          )}
          {/* 316 — 남은 줄 */}
          {rows.length > shown && (
            <tr className="more-rows" data-testid="list-more">
              <td colSpan={colCount}>
                <span className="muted">{shown}줄 보는 중 · 전체 {rows.length}건</span>
                <button type="button" className="ghost small" onClick={() => showMore(shown + PAGE_ROWS)}>
                  {Math.min(PAGE_ROWS, rows.length - shown)}줄 더 보기
                </button>
                <button type="button" className="ghost small" onClick={() => showMore(rows.length)}>모두 보기</button>
              </td>
            </tr>
          )}
        </tbody>
        {/* 지금 걸러진 일만 더한다 (TODO 157). 예산은 예산·쓴 돈을 **따로** 더한다 — 합치지 않는다 */}
        {rows.length > 0 && (
          <TotalRow
            label={`합계 (${rows.length}건)`}
            span={canBulk ? 2 : 1}
            cells={[
              null,   // 상태
              null,   // 속성
              ...(col("nature") ? [null] : []),
              ...(col("group") ? [null] : []),
              ...(col("owners") ? [null] : []),
              ...(col("tags") ? [null] : []),
              ...(col("due") ? [null] : []),
              ...(col("effect") ? [
              {
                // 연도를 골랐으면 그 해에 세는 예산만 — 홈의 금액과 같게 (TODO 181)
                text: effectTotal(
                  // 예산 관리 안 함은 세지 않는다 — 서버가 계산한 "세는 금액" 으로, 홈과 같은 수 (TODO 214 D2 · 217)
                  sumBy(effectRows, (p) => p.effect_counted_expected ?? p.effect_expected),
                  sumBy(effectRows, (p) => p.effect_counted_verified ?? p.effect_verified),
                ),
                className: "num",
                title: `예산 합계 → 쓴 돈 합계 (${EFFECT_UNIT})`,
              },
              ] : []),
              ...(col("entries") ? [{ text: cellCount(sumBy(rows, (p) => p.entry_count), "건"), className: "num" }] : []),
              ...(reportedSort ? [null] : []),
              ...(col("updated") ? [null] : []),
            ]}
          />
        )}
      </table>
      </div>
      )}
    </section>
  );
}

/** 338 — "2026-10-02 · D+45" · 한 번도 안 했으면 "미정리 · 시작 D+N" */
function lastReportCell(project: Project) {
  const base = project.last_reported_at ?? project.start_date ?? null;
  const days = base ? Math.max(0, -(daysUntil(base) ?? 0)) : null;
  if (project.last_reported_at) {
    return <span title={`D+${days}`}>{formatDate(project.last_reported_at)} · {sinceText(days)}</span>;
  }
  return <span className="muted" title={days !== null ? `시작부터 D+${days}` : undefined}>아직 정리 전{days !== null ? ` · 시작 ${sinceText(days)}` : ""}</span>;
}

/**
 * 353 — 고른 일을 한꺼번에: 상태 · 그룹 · 태그 더하기/빼기 · 정리 불필요 · 삭제 보관함. 일마다 보통의 저장 길로
 * (상태를 바꾸면 일마다 진행일지에 줄이 남는다). 실패한 일은 이유와 함께 알림에.
 */
function BulkBar({ meta, ids, onDone, onClear }: { meta: Meta; ids: string[]; onDone: () => void; onClear: () => void }) {
  const [action, setAction] = useState<"status" | "group" | "add_tags" | "remove_tags" | "no_report" | "archive" | "repeat_tidy">("status");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const needsText = action === "group" || action === "add_tags" || action === "remove_tags";
  const ready = action === "archive" || action === "no_report" || action === "repeat_tidy" || (action === "status" ? Boolean(value) : needsText && (action === "group" || value.trim()));

  // 가정용 TODO 22 · 26 — 매년 반복으로 정리: 미리보기를 보여 주고 확인을 받은 뒤 바꾼다
  async function applyRepeatTidy() {
    setBusy(true);
    try {
      const { plan } = await api.repeatTidy(ids, true);
      const lines = plan.map((item) => {
        const parts = [item.old_title !== item.title ? `「${item.old_title}」→「${item.title}」` : `「${item.title}」`];
        parts.push(`성격 ${repeatLabel(item.repeat)}`);
        if (item.due_date) parts.push(`마감 ${formatDate(item.due_date)}`);
        if (item.previous) parts.push(`지난 번 ${item.previous}`);
        return `· ${item.id} ${parts.join(" · ")}`;
      });
      if (!window.confirm(`매년 반복 일로 정리할까요?\n\n${lines.join("\n")}\n\n이름 앞뒤 연도를 빼고, 성격을 매년 반복으로 바꾸며(이미 반기별 · 분기별 반복이면 그대로), 같은 이름의 지난 회차와 해 순서로 이어 단계 흐름에 섭니다(고르지 않은 지난 회차도 찾습니다). 마감은 비어 있을 때만 그 해 12-31 로 적습니다. 일의 정보에서 성격을 고르고 저장한 것과 결과가 같습니다.`)) return;
      const result = await api.repeatTidy(ids, false);
      if (result.failed.length) {
        notifyError(`${result.done.length}개는 정리했고 ${result.failed.length}개는 못 했습니다 — ${result.failed.map((f) => `${f.id}: ${f.error}`).join(" · ")}`);
      } else {
        notifyInfo(`${result.done.length}개를 매년 반복 일로 정리했습니다.`);
      }
      onDone();
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (action === "repeat_tidy") return applyRepeatTidy();
    const tags = value.split(",").map((tag) => tag.trim()).filter(Boolean);
    const payload: Record<string, unknown> = { ids };
    if (action === "status") payload.status = value;
    if (action === "group") payload.group = value.trim();
    if (action === "add_tags") payload.add_tags = tags;
    if (action === "remove_tags") payload.remove_tags = tags;
    if (action === "no_report") payload.no_report = value !== "off";
    if (action === "archive") {
      if (!window.confirm(`고른 일 ${ids.length}개를 삭제 보관함으로 옮길까요? 보관함에서 하나씩 되돌릴 수 있습니다.`)) return;
      payload.archive = true;
    }
    setBusy(true);
    try {
      const result = await api.bulkProjects(payload);
      if (result.failed.length) {
        const titles = new Map((await api.projectOptions().catch(() => [])).map((p) => [p.id, p.title]));
        notifyError(`${result.done.length}개는 바꿨고 ${result.failed.length}개는 못 바꿨습니다 — ${result.failed.map((f) => `${f.id} ${titles.get(f.id) ?? ""}: ${f.error}`).join(" · ")}`);
      } else {
        notifyInfo(action === "archive" ? `${result.done.length}개를 삭제 보관함으로 옮겼습니다 — 설정 › 삭제 보관함에서 되돌립니다.` : `${result.done.length}개를 바꿨습니다.`);
      }
      onDone();
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bulk-bar" data-testid="bulk-bar" role="group" aria-label="고른 일 한꺼번에">
      <b>{ids.length}개 고름</b>
      <select value={action} aria-label="한꺼번에 할 일" onChange={(event) => { setAction(event.target.value as typeof action); setValue(""); }}>
        <option value="status">상태 바꾸기</option>
        <option value="group">그룹 정하기</option>
        <option value="add_tags">태그 더하기</option>
        <option value="remove_tags">태그 빼기</option>
        <option value="no_report">정리 불필요</option>
        <option value="repeat_tidy">매년 반복으로 정리</option>
        <option value="archive">삭제 보관함으로</option>
      </select>
      {action === "status" && (
        <select value={value} aria-label="바꿀 상태" onChange={(event) => setValue(event.target.value)}>
          <option value="">상태 고르기</option>
          {meta.statuses.map((status) => <option key={status.key} value={status.key}>{status.label}</option>)}
        </select>
      )}
      {needsText && (
        <input value={value} aria-label="값" onChange={(event) => setValue(event.target.value)}
          placeholder={action === "group" ? "그룹 이름(비우면 그룹을 뺌)" : "태그(쉼표로 여럿)"} list={listFor(action === "group" ? "bulk-groups" : "bulk-tags")} />
      )}
      {action === "no_report" && (
        <select value={value || "on"} aria-label="정리 불필요" onChange={(event) => setValue(event.target.value)}>
          <option value="on">켜기(함께 돌아볼 일에서 뺌)</option>
          <option value="off">끄기</option>
        </select>
      )}
      <datalist id="bulk-groups">{meta.groups.map((g) => <option key={g} value={g} />)}</datalist>
      <datalist id="bulk-tags">{meta.tags.map((t) => <option key={t} value={t} />)}</datalist>
      <button disabled={busy || !ready} onClick={() => void apply()} className={action === "archive" ? "danger" : undefined}>
        {busy ? "바꾸는 중…" : "적용"}
      </button>
      <button className="ghost small" onClick={onClear}>고름 풀기</button>
      {action === "status" && <span className="hint">상태를 바꾸면 일마다 진행일지에 한 줄이 남습니다</span>}
      {action === "repeat_tidy" && <span className="hint" data-testid="repeat-tidy-hint">이름의 "26년 " 같은 연도를 빼고 성격 매년 반복으로 · 지난 회차와 잇습니다(적용 전에 미리 보여 줍니다). 새 일은 일의 정보에서 성격만 고르면 됩니다</span>}
    </div>
  );
}

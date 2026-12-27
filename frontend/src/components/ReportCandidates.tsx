import TitleIcon from "./TitleIcon";
import EmptyState from "./EmptyState";
import { FilePen, Layers, CheckCheck } from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Meta, OpenDraft, ReportCandidate } from "../types";
import { cellCount, DASH, formatDate, sinceText, sumBy, useLatest } from "../util";
import { notifyError } from "../notify";
import { storageGetJson, storageRemove, storageSet, useScrollMemory } from "../storage";
import TotalRow from "./TotalRow";

/** 316 — 주간 정리 후보는 위 30줄부터 */
const CANDIDATE_ROWS = 30;
import { backTarget, projectLink, useAddressBar } from "../nav";
import { isMine, MineTag, MineToggle, mineClass, showsMine } from "../mine";
import SortHeader, { type SortState } from "./SortHeader";
import LoadError from "./LoadError";
import { isReadonly } from "../readonly";
import StatusBadge from "./StatusBadge";
import CopyTableButton from "./CopyTableButton";
import StageBand from "./StageBand";
import { REPORT_DRAFT_DAYS, addDays, reportDateProblem, today } from "../inputRules";
import { withLeftMark } from "../people";

const PICKS_KEY = "md-mgmt:report-picks";
/** 이만큼 지나면 붉게 — 가족 주간 정리 기준으로 두 주를 넘긴 것. */

/** 이번 주 정리 묶음. 월요일에 고른 일을 화요일 정리까지 들고 간다. */
function loadPicks(): string[] {
  // 막힌 PC · 깨진 값이어도 넘어지지 않게 (TODO 212)
  const picks = storageGetJson<unknown>(PICKS_KEY, []);
  return Array.isArray(picks) ? picks.filter((item): item is string => typeof item === "string") : [];
}

/**
 * "정리 경과" 정렬 (TODO 212) — 예전에는 "마지막 정리" 와 **같은 열쇠**(last_reported_at)라 둘 중 무엇을 눌러도
 * 두 머리글이 함께 눌린 것처럼 보였다. 경과는 화면에서 따로 센다: 서버의 정렬 열쇠가 아니므로 기본 순서로 받아
 * 여기서 일수로 줄 세운다. 착수 전 · 일수 없음은 방향과 무관하게 맨 뒤.
 */
const ELAPSED_SORT = "elapsed";
function sortByElapsed(items: ReportCandidate[], order: string): ReportCandidate[] {
  const descending = order !== "asc";
  const value = (item: ReportCandidate) => (item.not_started || item.days_since_report == null ? null : item.days_since_report);
  return [...items].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return descending ? y - x : x - y;
  });
}

interface Props {
  meta: Meta;
  /** 주소에 실려 온 조건 (정리 예정일 · 보류·완료 포함 여부). */
  query: string;
}

export default function ReportCandidates({ meta, query }: Props) {
  // 369 — 마지막 정리 D+ 색: 기준 주기(설정)를 넘기면 노랑, 두 배를 넘기면 빨강(예전엔 14일로 굳어 있었다)
  const cycle = meta.report_cycle_days || 30;  // 가정용 TODO 21 — 가족 기본 한 달
  // 읽기 전용 공유 (TODO 208) — [담기] · [묶음 비우기] 는 이 브라우저 안의 일이라 뺀다
  const readonly = isReadonly();
  const initial = new URLSearchParams(query);
  // 어디서 왔는지 (TODO 128). 거르는 조건이 아니라 **돌아갈 곳**이라 서버로 보내지 않고,
  // 조건을 바꿔도 주소에 남아 있어야 한다.
  const [back] = useState(() => initial.get("back") ?? "");
  // 처음에는 null — 받기 전에 "정리 후보가 없습니다" 가 깜빡이지 않게 (TODO 210 ②)
  const [loaded, setLoaded] = useState<ReportCandidate[] | null>(null);
  // 확정을 기다리는 초안 (TODO 91). 후보를 고르는 일보다 **먼저 끝내야 하는 일**이라
  // 화면 맨 위에 세운다. 배너에서 "초안 N건 확정하기" 로 오면 여기에 닿는다.
  const [drafts, setDrafts] = useState<OpenDraft[]>([]);
  /** 서버가 정한 다음 정리일. 주소에 날짜가 없을 때 되돌아갈 값이다. */
  const [defaultDate, setDefaultDate] = useState("");
  const [reportDate, setReportDate] = useState(() => initial.get("date") ?? "");
  const [includeInactive, setIncludeInactive] = useState(() => initial.get("all") === "1");
  // 거르기 (TODO 49). 일 화면의 일곱 개를 다 세우지 않는다 — 이 화면의 물음은
  // "이번 주에 무엇을 정리할까" 하나라, 상태·속성·담당이면 충분하다.
  const [status, setStatus] = useState(() => initial.get("status") ?? "");
  const [type, setType] = useState(() => initial.get("type") ?? "");
  const [owner, setOwner] = useState(() => initial.get("owner") ?? "");
  // 454 — 가족 PC 의 [내 일만](화면에서 거른다)
  const [mineOnly, setMineOnly] = useState(() => initial.get("mine") === "1");
  // 정렬 (TODO 57). 비어 있으면 기본 순서 — 정리 이력 없음 먼저, 그다음 오래된 순.
  const [sort, setSort] = useState(() => initial.get("sort") ?? "");
  const [order, setOrder] = useState(() => initial.get("order") ?? "");
  const [picks, setPicks] = useState<string[]>(loadPicks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 조건을 빨리 바꾸면 앞 요청이 늦게 올 수 있다 — 마지막 것만 (TODO 210 ①)
  const latest = useLatest();
  // 경과 정렬은 화면에서만 한다 — 서버에는 기본 순서로 묻는다
  const serverSort = sort === ELAPSED_SORT ? "" : sort;
  const serverOrder = serverSort ? order : "";
  const load = useCallback(() => {
    const mine = latest();
    api
      .reportCandidates({ includeInactive, status, type, owner, sort: serverSort, order: serverOrder })
      .then((data) => {
        if (!mine()) return;
        setLoaded(data.items);
        setDrafts(data.drafts ?? []);
        setDefaultDate(data.default_report_date);
        setReportDate((prev) => prev || data.default_report_date);
        setError(null);
      })
      .catch((err: Error) => mine() && setError(err.message));
  }, [includeInactive, status, type, owner, serverSort, serverOrder, latest]);

  useEffect(load, [load]);
  // 일을 열었다 돌아오면 보던 자리로 (TODO 210 ③)
  useScrollMemory(loaded !== null);
  const ordered = loaded === null ? [] : sort === ELAPSED_SORT ? sortByElapsed(loaded, order) : loaded;
  // 454 C — 보고 준비는 내 일이라 팀원 PC 에서는 내 보고 대상을 위로 모은다(그 안의 순서는 그대로). 나머지 화면은 순서를 바꾸지 않는다
  const mineCount = ordered.filter((item) => isMine(item.id)).length;
  const grouped = showsMine() && mineCount > 0;
  const items = mineOnly
    ? ordered.filter((item) => isMine(item.id))
    : grouped ? [...ordered.filter((item) => isMine(item.id)), ...ordered.filter((item) => !isMine(item.id))] : ordered;
  // 316 — 후보가 많으면 위 30줄만(오래된 순 그대로). 합계는 전체
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? items : items.slice(0, CANDIDATE_ROWS);

  // 고른 조건과 주소를 맞춘다. 일을 열어 정리 돌아와도 그대로다.
  useAddressBar(
    "reports",
    { date: reportDate, all: includeInactive ? "1" : "", status, type, owner, mine: mineOnly ? "1" : "", sort, order, back },
    (params) => {
      // 주소에 날짜가 없으면 빈칸이 아니라 기본 정리일이다 (TODO 103-D). `?date=` 가 붙은
      // 채로 즐겨찾기의 `#/reports` 를 다시 열면 칸이 비어 보이던 것.
      setReportDate(params.get("date") || defaultDate);
      setIncludeInactive(params.get("all") === "1");
      setStatus(params.get("status") ?? "");
      setType(params.get("type") ?? "");
      setOwner(params.get("owner") ?? "");
      setMineOnly(params.get("mine") === "1");
      setSort(params.get("sort") ?? "");
      setOrder(params.get("order") ?? "");
    },
  );

  const sortState: SortState | null = sort ? { key: sort, order: (order || "asc") as "asc" | "desc" } : null;
  const onSort = (next: SortState) => {
    setSort(next.key);
    setOrder(next.order);
  };
  const filtered = Boolean(status || type || owner);

  function togglePick(id: string) {
    setPicks((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      storageSet(PICKS_KEY, JSON.stringify(next));
      return next;
    });
  }

  async function makeDraft(projectId: string) {
    // 초안 날짜는 오늘 앞뒤 1년 (TODO 214 D5) — 서버 거절 전에
    const problem = reportDateProblem(reportDate);
    if (problem) {
      notifyError(problem);
      return;
    }
    setBusy(true);
    try {
      const report = await api.createDraft(projectId, reportDate);
      window.location.hash = projectLink(projectId, { report: report.id });
    } catch (err) {
      // 동작 실패는 아래 알림으로 — "내용을 불러오지 못했습니다" 로 목록 자리를 덮지 않는다 (TODO 209 ③)
      notifyError(`정리 초안을 만들지 못했습니다 — ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const picked = items.filter((item) => picks.includes(item.id));

  return (
    <section className="candidates">
      {/* 홈에서 왔으면 돌아갈 길을 그린다 (TODO 128). 메뉴로 왔으면 그리지 않는다 —
          없는 길을 만들지 않는다. */}
      {back && (
        <a className="back" href={backTarget(back).href}>
          ← {backTarget(back).label}
        </a>
      )}
      <div className="card-head page-head">
        <div>
          <h1>정리</h1>
          <p className="hint page-desc">
            함께 돌아볼 일 후보 — 한 번도 정리하지 않은 일이 맨 위, 그다음은 마지막 정리가 오래된 것부터입니다.
            열 이름을 누르면 그 열로 정렬합니다.
          </p>
        </div>
        <div className="candidate-controls">
          <label>
            정리 예정일
            <input
              type="date"
              value={reportDate}
              min={addDays(today(), -REPORT_DRAFT_DAYS)}
              max={addDays(today(), REPORT_DRAFT_DAYS)}
              onChange={(event) => setReportDate(event.target.value)}
              aria-invalid={reportDateProblem(reportDate) ? true : undefined}
            />
            {reportDateProblem(reportDate) && <span className="form-warn date-warn">{reportDateProblem(reportDate)}</span>}
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(event) => setIncludeInactive(event.target.checked)}
            />
            보류·완료도 보기
          </label>
        </div>
      </div>

      <div className="toolbar">
        <div className="filters">
          <MineToggle on={mineOnly} count={loaded === null ? null : mineCount} onToggle={() => setMineOnly((on) => !on)} />
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">상태 전체</option>
            {meta.statuses.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
          <select value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">속성 전체</option>
            <option value="none">미지정</option>
            {meta.types.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
          <select value={owner} onChange={(event) => setOwner(event.target.value)}>
            <option value="">담당자 전체</option>
            <option value="none">미지정</option>
            {withLeftMark(meta.owners).map(({ name, label }) => (
              <option key={name} value={name}>
                {label}
              </option>
            ))}
          </select>
          {filtered && (
            <button
              className="ghost small"
              onClick={() => {
                setStatus("");
                setType("");
                setOwner("");
              }}
            >
              조건 지우기
            </button>
          )}
        </div>
        <div className="toolbar-actions sort-reset">
          {/* 이번 주 함께 돌아볼 일 표를 회의 안건으로 (TODO 108) */}
          <CopyTableButton
            headers={["번호", "일", "상태", "담당자", "마지막 정리", "받는 사람", "경과일", "정리 전 기록", "최근 기록"]}
            rows={() =>
              items.map((item) => [
                item.id,
                item.title,
                meta.statuses.find((status) => status.key === item.status)?.label ?? item.status,
                item.owners.join(", "),
                item.last_reported_at ?? (item.never_reported ? "없음" : ""),
                item.last_report_audience ?? "",
                item.not_started ? "" : item.days_since_report ?? "",
                item.unreported_entries,
                item.latest_entry_date ?? "",
              ])
            }
          />
          {/* 열 머리글을 세 번 돌려 해제하는 방식은 세 번째를 못 찾는다. 길을 따로 낸다. */}
          {sort ? (
            <button
              className="ghost small"
              onClick={() => {
                setSort("");
                setOrder("");
              }}
            >
              기본 순서로
            </button>
          ) : (
            <span className="sort-note">기본 순서 · 정리한 적 없음 → 오래된 정리 순</span>
          )}
        </div>
      </div>

      {/* ── 확정을 기다리는 초안 ──────────────────────────────────────
          후보를 고르기 전에 끝내야 하는 일이라 맨 위다 (TODO 91). */}
      {drafts.length > 0 && (
        <div className="card drafts-waiting">
          <div className="card-head">
            <h2><TitleIcon icon={FilePen} />확정을 기다리는 초안 ({drafts.length})</h2>
            {/* 줄을 누르면 무엇이 열리는지 미리 말해 준다 (TODO 130) — 단추가 없어졌으므로
                누를 곳이 어디인지 글로 알려 주어야 한다. */}
            <span className="hint">
              ※ 목록에서 일을 클릭하면 해당 일의 초안 편집 화면으로 이동합니다
            </span>
          </div>
          <ul className="picked-list draft-rows">
            {drafts.map((draft) => (
              <li key={draft.id}>
                {/* 줄 전체가 초안으로 가는 링크다 (TODO 130). 정리 편집기는 일 화면 화면
                    *안에서* 열리므로, 일을 훑어보는 길도 이 한 줄이 함께 데려간다.
                    `<li onClick>` 이 아니라 `<a>` 를 줄만큼 넓힌다 — 키보드로 닿고,
                    가운데 단추로 새 탭에 열리고, 주소가 미리 보인다.
                    칸은 비어 있어도 그린다 (TODO 131) — 자리를 지켜야 날짜가 세로로 읽힌다. */}
                <a
                  className="draft-row"
                  href={projectLink(draft.project_id, { report: draft.id })}
                >
                  <span className="draft-title">{draft.project_title}</span>
                  <span className={draft.overdue_days ? "due due-danger" : "due"}>
                    {draft.report_date ? formatDate(draft.report_date) : ""}
                    {draft.report_date && draft.overdue_days ? ` · D+${draft.overdue_days}` : ""}
                  </span>
                  <span className="hint draft-audience">{draft.audience ?? ""}</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="hint">
            {/* 날짜를 가리지 않는다 (TODO 103-A) — 지난주에 쓰다 만 것도 여기 선다. */}
            오래된 것부터 서며 날짜를 가리지 않습니다. 정리를 마치고 <b>[정리 확정]</b>을 누르면
            그 시점 문서가 그대로 굳고, 그 일의 정리 전 기록이 0건으로 돌아갑니다.
          </p>
        </div>
      )}

      {/* ── 이번 주 정리 묶음 ────────────────────────────────────────
          **비어 있을 때도 세운다** (TODO 91). 담긴 것이 없으면 카드가 통째로 사라져,
          무엇을 해야 하는지 알려 줄 자리도 함께 사라졌다. 빈 상태가 곧 안내다. */}
      {/* 가정용 TODO 14 (기업용 419) — 비었으면 한 줄 띠로(안내는 그대로) — 큰 빈 카드가 표를 밀어 내리던 것 */}
      <div className={picked.length === 0 ? "card picked empty" : "card picked"} data-testid="report-picked">
        <div className="card-head">
          <h2><TitleIcon icon={Layers} />이번 주 정리 묶음 ({picked.length})</h2>
          {/* 묶음은 이 브라우저의 localStorage 뿐이다 — 읽기 전용 공유에서 담아 봐야 대표 PC 에는 없다. 헷갈리지 않게 뺀다 (TODO 208) */}
          {picks.length > 0 && !readonly && (
            <button
              className="ghost"
              onClick={() => {
                setPicks([]);
                storageRemove(PICKS_KEY);
              }}
            >
              묶음 비우기
            </button>
          )}
        </div>
        {picked.length === 0 ? (
          <p className="hint">
            이번 주 정리할 대상을 아래 목록에서 골라 <b>[담기]</b>에 체크해 주세요.
            담아 두면 정리하는 날 이 자리에서 <b>초안을 바로 만들 수 있습니다.</b>
          </p>
        ) : (
          <ul className="picked-list">
            {picked.map((item) => (
              <li key={item.id}>
                <a href={projectLink(item.id)}>{item.title}</a>
                <button className="ghost small report" disabled={busy} onClick={() => makeDraft(item.id)}>
                  정리 초안 만들기
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && <LoadError message={error} onRetry={load} />}

      {loaded === null && !error && <p className="muted loading-line list-loading" role="status">불러오는 중…</p>}

      {loaded !== null && (
      <div className="table-scroll">
      {/* 가정용 TODO 99 — 표가 화면보다 넓으면 표만 옆으로 민다(글자를 키우면 900px 에서도 넘쳤다) */}
      <table className="grid fit-cols nowrap-rest report-candidates-table">
        <thead>
          <tr>
            {!readonly && <th className="pick-col">담기</th>}
            <SortHeader sortKey="title" current={sortState} onSort={onSort} className="fill-col">일</SortHeader>
            <SortHeader sortKey="status" current={sortState} onSort={onSort}>상태</SortHeader>
            <SortHeader sortKey="last_reported_at" current={sortState} onSort={onSort}>
              마지막 정리
            </SortHeader>
            <SortHeader sortKey="audience" current={sortState} onSort={onSort}>받는 사람</SortHeader>
            {/* "마지막 정리" 와 다른 열쇠 — 오래 지난 것부터 (TODO 212) */}
            <SortHeader sortKey={ELAPSED_SORT} current={sortState} onSort={onSort} first="desc">
              정리 경과
            </SortHeader>
            <SortHeader sortKey="unreported" current={sortState} onSort={onSort} first="desc">
              정리 전
            </SortHeader>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {visible.map((item, index) => (
            <Fragment key={item.id}>
            {/* 454 C — 묶음 머리: 내 보고 대상 n · 팀 전체 n */}
            {grouped && !mineOnly && (index === 0 || isMine(visible[index - 1].id) !== isMine(item.id)) && (
              <tr className="candidate-group-row" data-testid={isMine(item.id) ? "group-mine" : "group-team"}>
                <td colSpan={readonly ? 7 : 8}>
                  {isMine(item.id) ? <>내가 돌아볼 일 <b>{mineCount}</b></> : <>가족 전체 <b>{ordered.length - mineCount}</b></>}
                </td>
              </tr>
            )}
            <tr className={[picks.includes(item.id) ? "picked-row" : "", mineClass(item.id)].filter(Boolean).join(" ") || undefined}>
              {!readonly && (
                <td className="pick-col">
                  <input
                    type="checkbox"
                    checked={picks.includes(item.id)}
                    onChange={() => togglePick(item.id)}
                    aria-label={`${item.title} 담기`}
                  />
                </td>
              )}
              <td className="fill-col">
                <a className="plain-link" href={projectLink(item.id)}>
                  <span className="project-id">{item.id}</span>
                  <span className="project-title">{item.title}</span>
                  <StageBand stage={item.stage} />
                  <MineTag id={item.id} />
                </a>
              </td>
              <td data-col="status">
                <StatusBadge status={item.status} meta={meta} />
              </td>
              <td data-col="last">
                {item.never_reported ? (
                  <span className="never">정리한 적 없음</span>
                ) : (
                  item.last_reported_at ? formatDate(item.last_reported_at) : DASH
                )}
              </td>
              <td data-col="audience">
                {/* 같은 날짜라도 가족 주간회의와 전사 정리는 수준이 다르다.
                    누른 곳에서 그때 무엇을 정리했는지 바로 열어 볼 수 있게 한다. */}
                {item.last_report_audience ? (
                  item.last_report_id ? (
                    <a
                      className="plain-link audience-link"
                      href={projectLink(item.id, { report: item.last_report_id })}
                      title="그때 정리한 내용 열기"
                    >
                      {item.last_report_audience}
                    </a>
                  ) : (
                    item.last_report_audience
                  )
                ) : item.never_reported ? (
                  <span className="muted">{DASH}</span>
                ) : (
                  <span className="muted" title="정리 문서에 받는 사람이 적혀 있지 않습니다.">
                    미기재
                  </span>
                )}
              </td>
              <td data-col="elapsed">
                {item.not_started ? (
                  /* 착수일이 아직 오지 않았다. `D+-27` 로는 읽히지 않는다 (TODO 70). */
                  <span className="muted" title="시작일이 아직 오지 않았습니다.">
                    시작 전
                  </span>
                ) : item.days_since_report === null ? (
                  DASH
                ) : (
                  <span className={item.days_since_report > cycle * 2 ? "due due-danger" : item.days_since_report > cycle ? "due due-warn" : "due"}>
                    <span title={`D+${item.days_since_report}`}>{sinceText(item.days_since_report)}</span>
                    {/* 가정용 TODO 23(기업용 443) — 색만으로 구분하지 않게 글자도 */}
                    {item.days_since_report > cycle && <span className="due-word">{item.days_since_report > cycle * 2 ? " · 많이 늦음" : " · 늦음"}</span>}
                  </span>
                )}
              </td>
              <td data-col="unreported">{cellCount(item.unreported_entries, "건")}</td>
              <td data-col="act">
                <button data-write className="ghost small report" disabled={busy} onClick={() => makeDraft(item.id)}>
                  정리 초안
                </button>
              </td>
            </tr>
            </Fragment>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={readonly ? 7 : 8} className="empty">
                <EmptyState icon={CheckCheck} title="정리 후보가 없습니다." hint="함께 돌아볼 일이 모두 정리되어 있습니다." />
              </td>
            </tr>
          )}
          {items.length > visible.length && (
            <tr className="more-rows" data-testid="candidates-more">
              <td colSpan={readonly ? 7 : 8}>
                <span className="muted">위 {visible.length}줄 · 전체 {items.length}건</span>
                <button type="button" className="ghost small" onClick={() => setShowAll(true)}>나머지 {items.length - visible.length}건 더 보기</button>
              </td>
            </tr>
          )}
        </tbody>
        {/* 미정리 분량만 더한다 — 이번 주에 정리할 기록이 모두 몇 건인가 (TODO 157) */}
        {items.length > 0 && (
          <TotalRow
            label={`합계 (${items.length}건)`}
            span={readonly ? 1 : 2}
            cells={[null, null, null, null, cellCount(sumBy(items, (item) => item.unreported_entries), "건"), ""]}
          />
        )}
      </table>
      </div>
      )}
    </section>
  );
}

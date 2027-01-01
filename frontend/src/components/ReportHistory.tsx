import PickChips, { listFor } from "./PickChips";
import ReportPeek from "./ReportPeek";
import EmptyState from "./EmptyState";
import TitleIcon from "./TitleIcon";
import { Search, SearchX, History } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Meta, ReportHistoryItem } from "../types";
import { backTarget, projectLink, useAddressBar } from "../nav";
import { MineTag, MineToggle, mineClass, showsMine } from "../mine";
import LoadError from "./LoadError";
import MonthGrid from "./MonthGrid";
import { formatDate, useLatest } from "../util";
import { DATE_MAX, DATE_MIN, orderProblem } from "../inputRules";

/** 330 — 한 번에 보이는 정리 수. 넘으면 [더 보기]로 200건씩 */
const HISTORY_PAGE = 200;

/**
 * 정리 이력 찾기.
 *
 * 정리 문서는 일 폴더마다 흩어져 쌓인다. 그래서 "그 회의체에 마지막으로 뭘 정리했더라"를
 * 확인하려면 일을 하나씩 열어 봐야 했다. 여기서는 일을 가로질러 한 번에 훑는다.
 *
 * 거르는 기준은 실제로 찾을 때 쓰는 셋뿐이다 — **받는 사람·기간·검색어**.
 * 기준을 늘리면 화면만 복잡해지고, 정작 쓰는 것은 이 셋이다.
 */
interface Props {
  meta: Meta;
  /** 주소에 실려 온 거른 조건. 정리를 열어 정리 돌아와도 그대로 살아 있다. */
  query: string;
}

export default function ReportHistory({ meta, query }: Props) {
  const initial = new URLSearchParams(query);
  const [audience, setAudience] = useState(() => initial.get("audience") ?? "");
  const [from, setFrom] = useState(() => initial.get("from") ?? "");
  const [to, setTo] = useState(() => initial.get("to") ?? "");
  const [q, setQ] = useState(() => initial.get("q") ?? "");
  const [state, setState] = useState(() => initial.get("state") ?? "");
  // 답하지 않은 지시가 적힌 정리만 (TODO 107). 주소에는 feedback=open 으로 실린다.
  const [feedback, setFeedback] = useState(() => initial.get("feedback") ?? "");
  // 454 — 팀원 PC 의 [내 일만](서버가 거른다 — 목록이 나눠 오므로). 표는 내 일 줄만
  const [mineOnly, setMineOnly] = useState(() => initial.get("mine") ?? "");
  const [mineTotal, setMineTotal] = useState<number | null>(null);
  // 어디서 왔는지 (TODO 128). 거르는 조건이 아니라 **돌아갈 곳**이라 서버로 보내지 않고,
  // 조건을 바꿔도 주소에 남아 있어야 한다.
  const [back] = useState(() => initial.get("back") ?? "");
  const [items, setItems] = useState<ReportHistoryItem[] | null>(null);
  // 330 — 최근 몇 건까지 보이나 · 조건에 맞는 전체 수. 예전에는 200건에서 말없이 잘려 "정리 200건" 이 전체처럼 보였다
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [total, setTotal] = useState<number | null>(null);
  // 452 — 조건에 맞는 보고 번호 모두(목록은 최근 몇 건뿐) — 일 × 월 표가 이것을 붉게 세운다
  // 453 — 어느 조건의 답인지 함께 둔다. 조건을 바꾼 순간 앞 답(조건 없음 = 모든 보고)으로 칠하면 표 전체가 한 번 붉게 깜빡였다
  const [matchIds, setMatchIds] = useState<{ key: string; ids: number[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = Boolean(audience || from || to || q || state || feedback || mineOnly);
  const filterKey = JSON.stringify([audience, from, to, q, state, feedback, mineOnly]);
  // 453 — 기간만이면 표가 날짜로 바로 칠한다(서버 답을 기다리지 않음). 다른 조건이 끼면 서버가 고른 번호로
  const byServer = Boolean(audience || q || state || feedback);
  // 조건 · 검색어를 빨리 바꾸면 앞 요청이 늦게 올 수 있다 — 마지막 것만 (TODO 210 ①)
  const latest = useLatest();
  const load = useCallback(() => {
    const mine = latest();
    api
      .searchReportsPage({ audience, from, to, q, state, feedback, mine: mineOnly }, limit, byServer)
      .then((page) => {
        if (!mine()) return;
        setItems(page.items);
        setTotal(page.total);
        if (mineOnly) setMineTotal(page.total);
        // 조건이 있을 때의 답만 둔다 — 조건을 바꾸는 동안에는 앞 조건의 칠을 그대로 두었다가 새 답이 오면 바꾼다(빈 표 · 온통 붉은 표로 깜빡이지 않게)
        if (byServer && page.ids) setMatchIds({ key: filterKey, ids: page.ids });
        setError(null);
      })
      .catch((err: Error) => mine() && setError(err.message));
  }, [audience, from, to, q, state, feedback, mineOnly, limit, latest, byServer, filterKey]);
  // 453 — 조건을 모두 지우면 앞 조건의 칠도 버린다(다음에 다른 말을 칠 때 엉뚱한 칸이 잠깐 붉지 않게)
  useEffect(() => { if (!byServer) setMatchIds(null); }, [byServer]);
  // 조건이 바뀌면 다시 처음 200건부터
  useLayoutEffect(() => setLimit(HISTORY_PAGE), [audience, from, to, q, state, feedback]);

  // 454 — [내 일만 n] 의 n: 끈 상태에서도 지금 조건에서 내 보고가 몇 건인지(가벼운 물음 하나)
  useEffect(() => {
    if (!showsMine() || mineOnly) return;
    const timer = window.setTimeout(() => {
      api.searchReportsPage({ audience, from, to, q, state, feedback, mine: "1" }, 1).then((page) => setMineTotal(page.total)).catch(() => {});
    }, q || audience ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [audience, from, to, q, state, feedback, mineOnly]);

  // 조건을 고르는 대로 바로 반영한다. 다만 검색어는 타자를 멈춘 뒤에 — 글자마다 부르면 낭비다.
  useEffect(() => {
    // 453 — 피보고자 · 회의체도 치는 칸이라 글자마다 부르지 않는다
    const timer = window.setTimeout(load, q || audience ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [load, q]);

  // 고른 조건과 주소를 맞춘다. 자주 보는 조건은 즐겨찾기해 두어도 된다.
  useAddressBar("history", { audience, from, to, q, state, feedback, mine: mineOnly, back }, (params) => {
    setMineOnly(params.get("mine") ?? "");
    setAudience(params.get("audience") ?? "");
    setFrom(params.get("from") ?? "");
    setTo(params.get("to") ?? "");
    setQ(params.get("q") ?? "");
    setState(params.get("state") ?? "");
    setFeedback(params.get("feedback") ?? "");
  });

  // 452 — 그릴 때마다 새 묶음을 만들면 표의 "붉은 칸이 보이게 가로로 밀기" 가 매번 다시 돈다
  const marks = useMemo(() => (matchIds ? new Set(matchIds.ids) : null), [matchIds]);
  // 453 — 새 답이 올 때까지는 **지금 보이던 칠을 그대로** 둔다(앞 조건의 번호, 처음이면 기간 칠) — 답이 오면 한 번에 바뀐다.
  // 빈 표나 온통 붉은 표를 거쳐 가지 않는다.
  const useMarks = byServer && !orderProblem(from, to, "x") && marks !== null;
  // 기간이 거꾸로면 말없이 0건을 보이지 않고 칸 옆에 알린다 (TODO 214 U3)
  const periodProblem = orderProblem(from, to, "기간 끝이 시작보다 앞섭니다 — 끝을 시작 뒤로 옮겨 주세요.");
  // 일 × 월 표가 볼 연도. **기간 조건에서 받아 온다** — 화면 하나에 연도 고르는 곳이
  // 둘이면 어느 쪽이 이기는지 매번 헷갈린다 (TODO 79).
  const gridYear = (from || to || "").slice(0, 4) || String(new Date().getFullYear());

  const printConditions = [
    audience && `받는 사람 ${audience}`,
    (from || to) && `기간 ${from ? formatDate(from) : "처음"} ~ ${to ? formatDate(to) : "지금"}`,
    q && `검색어 “${q}”`,
    state && (state === "frozen" ? "확정한 정리만" : "작성 중인 정리만"),
    feedback && "답하지 않은 부탁만",
    mineOnly && "내 일만",
  ].filter(Boolean) as string[];

  return (
    <section className="report-history">
      {/* 홈에서 왔으면 돌아갈 길을 그린다 (TODO 128). 메뉴로 왔으면 그리지 않는다 —
          없는 길을 만들지 않는다. */}
      {back && (
        <a className="back" href={backTarget(back).href}>
          ← {backTarget(back).label}
        </a>
      )}
      <div className="page-head">
        <h1>정리이력</h1>
        <p className="hint page-desc">일을 가로질러 지난 정리를 찾습니다 — 받는 사람·기간·검색어. 일 × 월 표에서 조건에 맞는 정리가 붉게 섭니다.</p>
      </div>
      {/* 가정용 TODO 36 — 인쇄에는 거르는 칸 대신 **걸러 본 조건 한 줄** */}
      <p className="print-only print-note" data-testid="print-note">
        {printConditions.length > 0 && <><b>조건</b> {printConditions.join(" · ")} — </>}
        {items ? (total !== null && total > items.length ? `정리 ${total}건 가운데 최근 ${items.length}건` : `정리 ${items.length}건`) : ""}
      </p>
      <div className="card screen-only">
        <div className="card-head">
          <h2><TitleIcon icon={Search} />찾을 조건</h2>
          {items && (
            <span className="hint">
              {total !== null && total > items.length
                ? `${filtered ? "조건에 맞는 정리" : "정리"} 전체 ${total}건 중 최근 ${items.length}건`
                : filtered ? `조건에 맞는 정리 ${items.length}건` : `정리 ${items.length}건`}
            </span>
          )}
        </div>

        <div className="history-filters">
          <label className="hf-wide">
            받는 사람 · 모임
            <input
              list={listFor("history-audiences")}
              value={audience}
              onChange={(event) => setAudience(event.target.value)}
              placeholder="일부만 쳐도 됩니다"
            />
            <PickChips options={meta.audiences} value={audience} onPick={setAudience} label="쓰던 받는 사람" />
            <datalist id="history-audiences">
              {meta.audiences.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label>
            기간 시작
            <input
              type="date"
              value={from}
              min={DATE_MIN}
              max={to || DATE_MAX}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            기간 끝
            <input
              type="date"
              value={to}
              min={from || DATE_MIN}
              max={DATE_MAX}
              onChange={(event) => setTo(event.target.value)}
              aria-invalid={periodProblem ? true : undefined}
            />
            {periodProblem && <span className="field-error history-period-error">{periodProblem}</span>}
          </label>
          <MineToggle on={!!mineOnly} count={mineTotal ?? null} onToggle={() => setMineOnly(mineOnly ? "" : "1")} />
          {/* 342 — 자주 거는 기간 */}
          <div className="history-quick" role="group" aria-label="빠른 기간">
            {quickRanges().map((range) => (
              // 453 — 누른 것을 다시 누르면 푼다(기간만 비우고 다른 조건은 그대로)
              <button key={range.label} type="button" aria-pressed={from === range.from && to === range.to}
                className={from === range.from && to === range.to ? "ghost small on" : "ghost small"}
                title={from === range.from && to === range.to ? "다시 누르면 기간을 풉니다" : undefined}
                onClick={() => {
                  if (from === range.from && to === range.to) { setFrom(""); setTo(""); }
                  else { setFrom(range.from); setTo(range.to); }
                }}>
                {range.label}
              </button>
            ))}
          </div>
          <label className="hf-wide">
            검색어
            <input
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="일 이름·제목·본문"
            />
          </label>
          <label>
            상태
            <select value={state} onChange={(event) => setState(event.target.value)}>
              <option value="">전체</option>
              {/* 342 — 줄 표시와 같은 한 쌍의 말(전: 거르기 "확정된 정리 / 작성 중인 초안" ↔ 줄 "정리 완료 / 작성 중") */}
              <option value="frozen">확정</option>
              <option value="draft">작성 중</option>
            </select>
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={feedback === "open"}
              onChange={(event) => setFeedback(event.target.checked ? "open" : "")}
            />
            답하지 않은 부탁만
          </label>
          {filtered && (
            <button
              className="ghost small history-clear"
              onClick={() => {
                setAudience("");
                setFrom("");
                setTo("");
                setQ("");
                setState("");
                setFeedback("");
                setMineOnly("");
              }}
            >
              조건 지우기
            </button>
          )}
        </div>
      </div>

      {/* 기간을 걸었으면 표에서도 그 정리들을 붉게 세운다 (TODO 93) — 배너의
          "오늘 정리한 N건 보기"도 결국 from=to=오늘인 기간 조건이라 같은 길로 풀린다. */}
      {/* 452 — 받는 사람 · 회의체 · 검색어 · 상태 · 답 안 한 지시도 [이번 달] 처럼 표에서 붉게. 목록과 같은 조건으로 서버가 고른 번호 */}
      <MonthGrid year={gridYear} from={from} to={to} mineOnly={!!mineOnly}
        marks={useMarks ? marks : null}
        markLabel={useMarks ? "조건에 맞는 정리" : "기간에 든 정리"} />

      {error && <LoadError message={error} onRetry={load} />}
      {items === null && <p className="muted loading-line" role="status">불러오는 중…</p>}
      {items && items.length === 0 && (
        <div className="empty">
          <EmptyState icon={periodProblem || filtered ? SearchX : History}
            title={periodProblem
              ? "기간이 거꾸로라 찾을 수 없습니다 — 위의 기간 끝을 고쳐 주세요."
              : filtered
                ? "조건에 맞는 정리가 없습니다."
                : "아직 만든 정리가 없습니다."}
            hint={!periodProblem && !filtered ? "일 화면이나 정리 화면에서 [정리 초안 만들기]로 시작합니다." : undefined} />
        </div>
      )}

      {items && items.length > 0 && <h2 className="print-only print-section">정리 목록</h2>}
      <ol className="history-list">
        {items?.map((item) => (
          <li key={item.id} className={[item.frozen ? "frozen" : "draft", mineClass(item.project_id)].filter(Boolean).join(" ")}>
            {/* 가정용 TODO 30 (기업용 462) — 누르면 그 자리에서 펼쳐 본문 · 받은 부탁을 읽는다. 여럿을 함께 펼쳐 견줄 수 있고, 일로는 [일로 가기] */}
            <ReportPeek reportId={item.id} rowClassName="history-row" goHref={projectLink(item.project_id, { report: item.id })}
              summary={<>
                <span className="history-date" title={item.report_date}>{formatDate(item.report_date)}</span>
                <span className="history-main">
                  <span className="history-project">
                    <span className="project-id">{item.project_id}</span> {item.project_title}
                    <MineTag id={item.project_id} />
                  </span>
                  <span className="history-excerpt">{item.excerpt || "(본문 없음)"}</span>
                </span>
                <span className="history-side">
                  {item.audience && <span className="history-audience">{item.audience}</span>}
                  {item.feedback_open && <span className="tag feedback-tag">부탁 답 안 함</span>}
                  <span className="muted">
                    {item.frozen ? "확정" : "작성 중"} · 진행일지 {item.entry_count}건
                  </span>
                </span>
              </>} />
          </li>
        ))}
      </ol>
      {/* 330 — 남은 정리. 더 보면 200건씩(조건이 바뀌면 처음으로) */}
      {items && total !== null && total > items.length && (
        <p className="history-more" data-testid="history-more">
          <span className="muted">최근 {items.length}건을 보이고 있습니다 — 남은 {total - items.length}건</span>{" "}
          <button type="button" className="ghost small" onClick={() => setLimit((n) => n + HISTORY_PAGE)}>
            {Math.min(HISTORY_PAGE, total - items.length)}건 더 보기
          </button>
        </p>
      )}
    </section>
  );
}

/** 342 — [이번 달] · [지난달] 빠른 기간 */
function quickRanges(): { label: string; from: string; to: string }[] {
  const now = new Date();
  const span = (year: number, month: number) => {
    const mm = String(month + 1).padStart(2, "0");
    const last = new Date(year, month + 1, 0).getDate();
    return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(last).padStart(2, "0")}` };
  };
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return [
    { label: "이번 달", ...span(now.getFullYear(), now.getMonth()) },
    { label: "지난달", ...span(prev.getFullYear(), prev.getMonth()) },
  ];
}

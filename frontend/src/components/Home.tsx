import { useCallback, useEffect, useRef, useState } from "react";
import QuickWrite from "./QuickWrite";
import StartDueBox from "./StartDueBox";
import SortHeader from "./SortHeader";
import { useLocalSort } from "../localSort";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { CalendarClock, ChartColumn, Compass, FolderTree, House, Layers, Tags, TrendingUp, Users } from "lucide-react";
import IconTitle from "./IconTitle";
import { api } from "../api";
import { notifyError, notifyInfo } from "../notify";
import type { BackupStatus, EditItem, Home as HomeData, RetroDue, HomeSlice, Meta, MyWork, OpenTask, StatusInfo } from "../types";
import { listLink, projectLink, screenLink, useAddressBar } from "../nav";
import { formatDate, taskDueLabel, budgetPercent, budgetTone, cellEffect, formatMoney, repeatLabel, DASH, effectNumber, sinceText, sumBy, todayIso, useLatest, formatDateTime } from "../util";
import LoadError from "./LoadError";
import CopyTableButton from "./CopyTableButton";
import TotalRow from "./TotalRow";
import { dropDraft, useDrafts } from "../unsaved";
import ProblemsBanner from "./ProblemsBanner";
import { isLeader } from "../people";
import ViewTabs from "./ViewTabs";
import Explain from "./Explain";
import MyWorkCard, { turnsOf } from "./MyWorkCard";
import { changeLinkParams, loadSeen, saveSeen } from "./EditChanges";
import { canServerCare, getMe, isManager, isMember } from "../me";
import { isReadonly } from "../readonly";
import LeftTag from "./LeftTag";
import { usePrinting } from "../usePrinting";
import { saveFile } from "../saveFile";
import { TOUCH } from "../touch";

/** 기준 연도 옆의 기간 (TODO 110). 서버 home.py 의 PERIODS 와 같은 열쇠다. */
const PERIODS: [string, string][] = [
  ["", "연도 전체"],
  ["H1", "상반기"],
  ["H2", "하반기"],
  ["Q1", "1분기"],
  ["Q2", "2분기"],
  ["Q3", "3분기"],
  ["Q4", "4분기"],
  // 가정용 TODO 19 — 달 (M01 ~ M12)
  ...Array.from({ length: 12 }, (_, index): [string, string] => [`M${String(index + 1).padStart(2, "0")}`, `${index + 1}월`]),
];

/** 상태별 칸을 표 복사용 숫자 줄로 (TODO 108). 화면의 열 순서와 같아야 한다. */
function statusCells(meta: Meta, counts: Record<string, number>): number[] {
  return meta.statuses.map((status) => counts?.[status.key] ?? 0);
}

/**
 * 홈(첫 화면) — TODO 56 · ROADMAP R1.
 *
 * 대시보드가 "지금 무엇을 봐야 하는가"라면 홈은 **"우리 가족이 올해 무엇을 했는가"**다.
 *
 * 지키는 것 셋.
 *  1. **모든 수는 눌러서 그 조건의 목록으로 이어진다** (DESIGN 5.8). 이어지지 않는 수는 넣지 않는다.
 *  2. **예산과 쓴 돈을 절대 합치지 않는다.** 합쳐 놓으면 "그거 확정된 숫자입니까"에 답할 수 없다.
 *  3. **담당 중복을 숨기지 않는다.** 사람별로 더하면 가족 합계를 넘는다. 그 사실을 글자로 적는다.
 */

const ALL_YEARS = "all";
/**
 * 만원 — **표 밖**(가족 현황 카드). 목록·일 화면와 같은 규칙으로 적는다 (util.ts effectNumber, TODO 156).
 * 표 안은 `cellEffect` 다 — 0 이 `-` 로 선다 (TODO 158).
 */
function money(value: number): string {
  return value ? effectNumber(value) : "—";
}

/**
 * 상태 여섯 칸 (예정·검토중·진행중·보류·완료·중단).
 *
 * **순서는 `meta.statuses` 를 그대로 따른다.** 화면에 순서를 다시 적으면 나중에 상태를
 * 하나 더할 때 두 곳이 어긋난다. 구성원별·속성별 두 표가 이 부품을 나눠 쓰므로,
 * 한 화면에서 같은 것을 다르게 세는 일이 생기지 않는다 (TODO 75).
 */
function StatusHead({ statuses }: { statuses: StatusInfo[] }) {
  return (
    <>
      {statuses.map((status) => (
        <th key={status.key}>{status.label}</th>
      ))}
    </>
  );
}

function StatusCells({
  statuses,
  counts,
  link,
}: {
  /** 이 표에 세운 상태 열 — 모든 줄이 빈 상태는 빠져 있다 (TODO 232 ③) */
  statuses: StatusInfo[];
  counts: Record<string, number>;
  /** 그 칸이 가리킬 목록 주소. 0 인 칸은 갈 곳이 없으므로 링크를 걸지 않는다. */
  link: (statusKey: string) => string;
}) {
  return (
    <>
      {statuses.map((status) => {
        const count = counts?.[status.key] ?? 0;
        return (
          // 0 은 흐린 `-` (TODO 158). 칸은 지우지 않는다 — 어디가 비었는지가 이 표의 요점이다 (TODO 75).
          <td key={status.key} className={count ? undefined : "zero"}>
            {count ? <a href={link(status.key)}>{count}</a> : DASH}
          </td>
        );
      })}
    </>
  );
}

/** 상태 여섯 칸의 합계 (TODO 157). 줄마다 더한 값을 `meta.statuses` 순서로. */
function statusTotals(statuses: StatusInfo[], rows: { by_status: Record<string, number> }[]): string[] {
  return statuses.map((status) => {
    const total = sumBy(rows, (row) => row.by_status?.[status.key] ?? 0);
    return total ? String(total) : DASH;
  });
}

/**
 * 빈 열 숨기기 (TODO 232 ③). **모든 줄이 빈** 상태 열만 화면에서 뺀다 — 한 줄이라도 있으면 남는다.
 * 줄 안의 빈 칸은 그대로 `-` 다(TODO 75 · 158 — 어디가 비었는지가 표의 요점). 통째로 빈 열은 그 가족이 안 쓰는
 * 상태라 칸만 늘린다(가상 데이터에서 홈 표 칸의 43% 가 `-`). 뺀 열은 표 아래 한 줄로 밝히고, [표 복사]는 전체 열 그대로다.
 */
function usedStatuses(meta: Meta, rows: { by_status: Record<string, number> }[]): StatusInfo[] {
  return meta.statuses.filter((status) => rows.some((row) => (row.by_status?.[status.key] ?? 0) > 0));
}

function HiddenColumns({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="hint hidden-cols screen-only">
      숨긴 열: {names.join(" · ")} — 이 표에서 모두 비어 있습니다. [표 복사]에는 들어갑니다.
    </p>
  );
}

/** 제목과 [표 복사] — 단추를 제목 **밖**에 둔다(화면 낭독기가 제목을 "속성별 표 복사" 로 읽었다, TODO 232 H) */
function CardTitle({ children, actions, icon }: { children: ReactNode; actions?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="card-title-row">
      {icon ? <IconTitle icon={icon}>{children}</IconTitle> : <h2>{children}</h2>}
      {actions}
    </div>
  );
}

/** [할 일] 목록마다 처음에 세우는 줄 수 (TODO 249 ④) — 묶음마다 8 · 5 · 3 · 모두로 달라 두 단의 바닥이 들쭉날쭉했다 */
const TODO_LINES = 3;

/** "나머지 n건 ▾" — 그 자리에서 펼친다. 다른 화면에 전체가 있으면 그 링크는 따로 둔다 */
function MoreLines({ rest, open, onToggle, unit = "건" }: { rest: number; open: boolean; onToggle: () => void; unit?: string }) {
  if (rest <= 0) return null;
  return (
    <button type="button" className="linkish home-more" aria-expanded={open} onClick={onToggle}>
      {open ? "접기 ▴" : `나머지 ${rest}${unit} ▾`}
    </button>
  );
}

/** 카드 제목의 아이콘 (TODO 252) — 속성 = 딱지들 · 그룹 = 겹 · 성격 = 나침반 · 분류 = 폴더 나무 */
const SLICE_ICONS = { type: Tags, group: Layers, nature: Compass, category: FolderTree, delivery: Compass } as const;


/** 그룹 표는 자유 입력이라 길어질 수 있다. 이만큼만 세우고 나머지는 접는다. */

const SLICE_LIMIT = 8;

/**
 * 속성별·그룹별 표 (TODO 90).
 *
 * 두 표가 **같은 부품**을 쓴다. 따로 짜면 언젠가 한쪽만 고치게 되고,
 * 같은 화면의 두 표가 다르게 세기 시작한다 (구성원별·속성별에서 배운 것, TODO 75).
 */
/** 가정용 TODO 104 — 그래프의 막대 위 숫자: 만원을 반올림한 정수. 1만원이 안 되는 것은 0 으로 보이지 않게 */
function wholeMoney(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return value > 0 ? "1 미만" : value < 0 ? "-1 미만" : "0";
  return rounded.toLocaleString("ko-KR");
}

/** 가정용 TODO 102 — 👍 여럿을 한 줄로: "👍 6개 ▾" — 누르면 어느 글인지 펼친다 */
function NewsLikes({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="linkish news-likes" data-testid="news-likes" aria-expanded={open} onClick={() => setOpen((on) => !on)}>
        👍 {count}개 {open ? "▴" : "▾"}
      </button>
      {open && <ul className="news-likes-list" data-testid="news-likes-list">{children}</ul>}
    </>
  );
}

function SliceTable({
  meta,
  title,
  column,
  rows,
  param,
  yearParam,
  note,
  more,
}: {
  meta: Meta;
  title: string;
  /** 첫 열의 이름 — "속성" 또는 "그룹" */
  column: string;
  rows: (HomeSlice & { filter?: Record<string, string> })[];
  /** 목록을 거를 때 쓸 질의 이름 */
  param: "type" | "group" | "nature" | "category" | "delivery";
  yearParam: string;
  /** 표 아래 설명의 첫 문장 — 늘 보인다 */
  note: ReactNode;
  /** 나머지 설명 — [설명 ▾] 로 접힌다 (TODO 232 ④) */
  more?: ReactNode;
}) {
  const [all, setAll] = useState(false);
  const printing = usePrinting();   // 가정용 TODO 36 — 종이에는 접어 둔 줄까지
  if (rows.length === 0) return null;
  const statuses = usedStatuses(meta, rows);
  const showExpected = rows.some((item) => item.effect_expected);
  const showVerified = rows.some((item) => item.effect_verified);
  const hidden = [
    ...meta.statuses.filter((status) => !statuses.includes(status)).map((status) => status.label),
    ...(showExpected ? [] : ["예산"]),
    ...(showVerified ? [] : ["쓴 돈"]),
  ];
  const shown = all || printing ? rows : rows.slice(0, SLICE_LIMIT);
  // 서버가 거르기 조건을 함께 주면 그것을 쓴다 (성격별·분류별의 *미지정* 줄은 조건이 둘이다 — TODO 136).
  // 세는 곳과 거르는 곳이 같아야 한다 (DESIGN 5.8).
  const link = (item: HomeSlice & { filter?: Record<string, string> }, status?: string) =>
    listLink({ ...(item.filter ?? { [param]: item.key }), ...(status ? { status } : {}), year: yearParam });

  return (
    // 속성별과 그룹별을 이름으로 가려낼 수 있어야 한다 — 시험이 둘을 헷갈리면
    // 어느 표를 보고 있는지 모른 채 통과할 수 있다.
    <div className={`card home-types home-slice-${param}`}>
      <CardTitle
        icon={SLICE_ICONS[param]}
        actions={
        <CopyTableButton
          headers={[column, "일", ...meta.statuses.map((status) => status.label), "예산(만원)", "쓴 돈(만원)"]}
          rows={() =>
            rows.map((item) => [
              item.label,
              item.count,
              ...statusCells(meta, item.by_status),
              item.effect_expected,
              item.effect_verified,
            ])
          }
        />
        }
      >
        {title}
      </CardTitle>
      <div className="table-scroll">
        <table className="grid home-member-table">
          <thead>
            <tr>
              <th>{column}</th>
              <th>일</th>
              <StatusHead statuses={statuses} />
              {showExpected && (
                <th>
                  예산<span className="th-unit">만원</span>
                </th>
              )}
              {showVerified && (
                <th>
                  쓴 돈<span className="th-unit">만원</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((item) => (
              <tr key={item.key}>
                <td>
                  <a href={link(item)}>{item.label}</a>
                  {"listed" in item && (item as { listed?: boolean }).listed === false && item.key !== "none" && (
                    <span className="muted unlisted-mark" title="설정 목록에 없는 값 — 설정 → 분류 → 값 정리에서 이름을 바꾸거나 합칩니다"> (목록에 없음)</span>
                  )}
                </td>
                <td>{item.count || DASH}</td>
                <StatusCells
                  statuses={statuses}
                  counts={item.by_status}
                  link={(status) => link(item, status)}
                />
                {showExpected && <td>{cellEffect(item.effect_expected)}</td>}
                {showVerified && <td>{cellEffect(item.effect_verified)}</td>}
              </tr>
            ))}
          </tbody>
          {/* 접어 둔 줄까지 **표 전체**를 더한다 — 접기는 보기 편하려는 것이지 거르기가 아니다 (TODO 157) */}
          <TotalRow
            label="합계"
            cells={[
              String(sumBy(rows, (item) => item.count) || DASH),
              ...statusTotals(statuses, rows),
              ...(showExpected ? [cellEffect(sumBy(rows, (item) => item.effect_expected))] : []),
              ...(showVerified ? [cellEffect(sumBy(rows, (item) => item.effect_verified))] : []),
            ]}
          />
        </table>
      </div>
      {rows.length > SLICE_LIMIT && (
        <button type="button" className="ghost small" onClick={() => setAll((on) => !on)}>
          {all ? "접기" : `나머지 ${rows.length - SLICE_LIMIT}개 더 보기`}
        </button>
      )}
      <HiddenColumns names={hidden} />
      <Explain id={`home-slice-${param}`} lead={note}>
        {more}
      </Explain>
    </div>
  );
}

/**
 * 자동 백업에 문제가 있을 때만 돌려주는 한 줄 (TODO 106-A). 정상이면 null — 홈에 늘
 * "백업 정상" 이 떠 있으면 곧 안 보게 된다.
 *
 * 문제로 보는 것 셋: 폴더에 닿지 않는다 · 마지막 시도가 실패했다 · 마지막 성공이
 * 주기의 두 배를 넘겼다(프로그램을 안 켜 둔 날이 이어졌다는 뜻이라 알려 줄 일이다).
 */
function backupWarning(status: BackupStatus | null): string | null {
  if (!status || !status.enabled) return null;
  if (status.hosted) {
    // 가정용 TODO 41 — 인터넷 서버: 폴더 · 둘째 위치는 없다. 실패 · 디스크가 차 감 · 서버 밖 백업을 받은 지 오래됨만 알린다
    if (status.last && !status.last.ok) return `마지막 시도가 실패했습니다 (${formatDateTime(status.last.at)}).`;
    if (status.disk && status.disk.total_bytes > 0 && status.disk.free_bytes / status.disk.total_bytes < 0.15) {
      return `서버 디스크가 거의 찼습니다 — 남은 자리 ${Math.round(status.disk.free_bytes / 1048576)}MB. 첨부가 많다면 서버 디스크를 늘려야 합니다.`;
    }
    if (status.download?.due) {
      return status.download.days === null
        ? "서버 밖에 둔 백업이 아직 없습니다 — [전체 백업 내려받기]로 한 벌 받아 PC 에 보관해 주세요."
        : `서버 밖 백업을 받은 지 ${status.download.days}일 됐습니다 — [전체 백업 내려받기]로 새로 받아 PC 에 보관해 주세요.`;
    }
    return null;
  }
  if (!status.reachable) return "폴더에 닿지 않습니다 — 네트워크 드라이브가 끊겼거나 폴더가 사라졌을 수 있습니다.";
  if (status.last && !status.last.ok) return `마지막 시도가 실패했습니다 (${formatDateTime(status.last.at)}).`;
  if (status.last && status.last.ok) {
    const hours = (Date.now() - new Date(status.last.at).getTime()) / 36e5;
    if (hours > status.every_hours * 2) {
      const days = Math.floor(hours / 24);
      return `마지막 백업이 ${days >= 1 ? `${days}일` : `${Math.floor(hours)}시간`} 전입니다 (주기 ${status.every_hours}시간).`;
    }
  }
  // 가정용 TODO 35 S2 · S3 — 되살리기 점검에서 문제가 나왔거나 둘째 위치 복사가 안 되면 홈에서도 알린다
  if (status.check && !status.check.ok && status.check.file) return `가장 새 백업 파일을 열어 보니 문제가 있습니다 — ${status.check.message ?? "설정에서 확인해 주세요"}.`;
  if (status.second && !status.second.reachable) return "둘째 백업 위치에 닿지 않습니다 — 외장 디스크가 빠졌을 수 있습니다.";
  if (status.second?.last && !status.second.last.ok) return "둘째 백업 위치로 복사하지 못했습니다.";
  return null;
}

/** 구성원이 늘면 표가 계속 길어진다. 속성별·그룹별과 같은 규칙으로 접는다 (TODO 123). */
const MEMBER_LIMIT = 10;

export default function Home({ meta, onMetaChange, query = "" }: { meta: Meta; onMetaChange?: () => void; query?: string }) {
  const thisYear = String(new Date().getFullYear());
  // 기준 연도 · 기간은 주소에 (TODO 210 ④) — 지난해를 보다 숫자를 눌러 목록에 갔다 "← 홈" 하면 올해로 돌아왔다
  const [year, setYear] = useState(() => new URLSearchParams(query).get("year") || thisYear);
  // 반기·분기 (TODO 110). 연도 전체를 볼 때는 뜻이 없으므로 그때는 보내지 않는다.
  const [period, setPeriod] = useState(() => new URLSearchParams(query).get("period") ?? "");
  // 화면 안 탭 (TODO 232 ①) — "" = [할 일] · "status" = [가족 현황]. 주소에 남아 "← 홈" 이 보던 탭으로 돌아온다
  const [tab, setTab] = useState(() => (new URLSearchParams(query).get("tab") === "status" ? "status" : ""));
  useAddressBar(
    "",
    Object.fromEntries(
      Object.entries({ tab, year: year === thisYear ? "" : year, period: year === ALL_YEARS ? "" : period }).filter(([, value]) => value),
    ) as Record<string, string>,
    (params) => {
      setTab(params.get("tab") === "status" ? "status" : "");
      setYear(params.get("year") || thisYear);
      setPeriod(params.get("period") ?? "");
    },
  );
  // 탭을 바꾸면 주소는 그린 **뒤에** 고쳐진다(useAddressBar) — 그 탭에서 그린 링크의 "← 홈" 이 옛 주소(탭 없음)를 물고 있었다.
  // 주소가 바뀐 뒤 한 번 더 그려 링크가 새 주소를 물게 한다 (TODO 232)
  const [, redraw] = useState(0);
  useEffect(() => redraw((n) => n + 1), [tab]);
  const [allMembers, setAllMembers] = useState(false);
  // 가정용 TODO 18 — 달별 쓴 돈을 속성별 · 돈 구분별 중 무엇으로 나눠 볼지
  const [monthSplit, setMonthSplit] = useState<"type" | "cost">("type");
  // 357 (C9) — 구성원별 표 정렬(화면 안에서, 브라우저에 기억)
  const memberSort = useLocalSort<HomeData["members"][number]>("home-members", {
    name: (m) => m.name, total: (m) => m.total, expected: (m) => m.effect_expected, verified: (m) => m.effect_verified,
    reports: (m) => m.reports, last: (m) => m.last_reported_at,
  });
  const [data, setData] = useState<HomeData | null>(null);
  // 연도별 추이가 넘치면 올해가 보이게 (TODO 228)
  const trendRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const row = trendRef.current;
    const current = row?.querySelector<HTMLElement>(".when-current");
    if (row && current && row.scrollWidth > row.clientWidth) row.scrollLeft = Math.max(0, current.offsetLeft - row.clientWidth / 2);
  }, [data]);
  const [error, setError] = useState<string | null>(null);
  // 자동 백업이 죽어 있어도 홈은 몰랐다 (TODO 106-A). 문제가 있을 때만 한 줄 띄운다.
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  // 작성 중이던 글 (TODO 170) — 창으로 돌아올 때마다 다시 읽는다
  const drafts = useDrafts();
  // 구성원이 고친 것 — 최근 7일 (TODO 233 ⑥). 대표만 본다(바깥에는 막혀 있다)
  const [teamEdits, setTeamEdits] = useState<EditItem[]>([]);
  // 가정용 TODO 81 — 소식을 받기 전에는 "없습니다" 라 하지 않는다(잠깐 보였다가 소식으로 바뀌었다)
  const [editsArrived, setEditsArrived] = useState(false);
  // 305 — 본 것 표시(이 브라우저에 기억). 가정용 TODO 32 — 미리보기 · 종류 칩 · 접기는 걷음(일을 열면 바뀐 곳이 표시된다)
  const [editSeen, setEditSeen] = useState<Set<string>>(() => loadSeen());
  const markSeen = (keys: string[]) => {
    if (keys.length) void api.markEditsSeen(keys).catch(() => undefined);   // 가정용 TODO 102 — 계정에 적는다(휴대폰에서 확인하면 PC 도 확인)
    setEditSeen((now) => {
      const next = new Set(now);
      keys.forEach((key) => next.add(key));
      saveSeen(next);   // 서버에 닿지 않을 때를 위해 이 기기에도 — 다음에 열 때 계정으로 옮겨진다
      return next;
    });
  };
  // 회고를 적을 일 — 내 것, 끝난 지 1년 안 (TODO 237 A3). 구성원 PC 에서도 본다(그 사람 것)
  const [retroDue, setRetroDue] = useState<RetroDue["items"]>([]);
  // 가정용 TODO 43 — 내 차례(이름으로 로그인한 가족). 가족 카드에서 같은 줄을 빼려고 홈이 읽어 카드에 넘긴다
  const showMine = isMember() || (Boolean(getMe().login) && getMe().role !== "viewer");
  const [mine, setMine] = useState<MyWork | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  useEffect(() => {
    if (showMine) api.myWork().then(setMine).catch((err: Error) => setMineError(err.message));
  }, [showMine]);
  // [할 일] 목록 펼침 (TODO 249 ④) — 목록마다 따로
  const [openLists, setOpenLists] = useState<Record<string, boolean>>({});
  // 가정용 TODO 107 — 홈에서 체크한 할 일(이 화면을 보는 동안만 줄을 그은 채 남긴다 — 다시 열면 목록에서 빠진다)
  const [taskDone, setTaskDone] = useState<Record<string, boolean>>({});
  const [taskBusy, setTaskBusy] = useState("");
  const taskKey = (item: OpenTask) => `${item.project_id}-${item.entry_id ?? "o"}-${item.line}`;
  const checkTask = async (item: OpenTask, checked: boolean) => {
    const key = taskKey(item);
    setTaskBusy(key);
    setTaskDone((now) => ({ ...now, [key]: checked }));   // 누르자마자 표시한다(서버 답을 기다리면 누른 것이 안 먹은 듯 보인다) — 실패하면 되돌린다
    try {
      await api.checkHomeTask(item, checked);
    } catch (err) {
      setTaskDone((now) => ({ ...now, [key]: !checked }));
      notifyError((err as Error).message);   // 그 사이 바뀌었으면 서버가 체크하지 않고 알린다
    } finally {
      setTaskBusy("");
    }
  };
  // 가정용 TODO 36 — 인쇄할 때는 접어 둔 "나머지 N건"까지 다 찍는다
  const printing = usePrinting();
  const lines = <T,>(key: string, items: T[]) => (openLists[key] || printing ? items : items.slice(0, TODO_LINES));
  const more = (key: string, total: number, unit?: string) => (
    <MoreLines rest={total - TODO_LINES} open={Boolean(openLists[key])} unit={unit} onToggle={() => setOpenLists((now) => ({ ...now, [key]: !now[key] }))} />
  );
  useEffect(() => {
    api.retroDue().then((data) => setRetroDue(data.items)).catch(() => setRetroDue([]));
  }, []);
  useEffect(() => {
    // 읽기 전용 공유(191)에는 설정이 닫혀 있다
    if (document.body.classList.contains("readonly")) return;
    // 자동 백업 띠는 관리자(서버 PC)만 (TODO 289) — 서버를 돌보는 일은 서버 PC 몫(247), 대표는 띠를 봐도 고칠 것이 없다
    if (canServerCare()) api.backupStatus().then(setBackup).catch(() => setBackup(null));   // 가정용 TODO 41 — 인터넷 서버에서는 대표에게
    // 가정용 TODO 37 — 자기 답을 고치거나 지운 것은 뒷정리라 소식에서 뺀다("그 밖 — 답 지우기" 로 보였다)
    api.recentEdits().then((data) => {
      const items = data.items.filter((item) => item.action !== "답 고치기" && item.action !== "답 지우기");
      setTeamEdits(items);
      // 가정용 TODO 102 — 확인은 계정에 적혀 있다(기기끼리 같다). 이 기기에만 적혀 있던 읽음은 처음 한 번 계정으로 옮긴다
      const kept = loadSeen();
      const carry = items.filter((item) => item.key && !item.seen && kept.has(item.key)).map((item) => item.key!);
      if (carry.length) void api.markEditsSeen(carry).catch(() => undefined);
      setEditSeen(new Set([...items.filter((item) => item.seen && item.key).map((item) => item.key!), ...carry]));
    }).catch(() => setTeamEdits([])).finally(() => setEditsArrived(true));
  }, []);
  // 띠가 떠 있으면 1분 뒤 한 번 더 — 서버를 켜자마자 연 홈은 첫 자동 백업(켠 뒤 20초)이 끝나기 전 상태를 보고 있을 수 있다 (TODO 289)
  const backupWarn = backupWarning(backup);
  useEffect(() => {
    if (!backupWarn) return;
    const timer = window.setTimeout(() => { api.backupStatus().then(setBackup).catch(() => undefined); }, 60_000);
    return () => window.clearTimeout(timer);
  }, [backupWarn]);

  // 연도를 빨리 두 번 바꾸면 앞 요청이 늦게 와 다른 해 숫자가 남을 수 있다 — 마지막 것만 받는다 (TODO 210 ①).
  // 새 값이 올 때까지는 옛 숫자를 흐리게 둔다(aria-busy) — 바뀐 줄 알고 읽지 않게 (TODO 210 ②)
  const latest = useLatest();
  const [reloading, setReloading] = useState(false);
  const load = useCallback(() => {
    const mine = latest();
    setReloading(true);
    api
      .home(year === ALL_YEARS ? "" : year, year === ALL_YEARS ? "" : period)
      .then((next) => {
        if (!mine()) return;
        setData(next);
        setError(null);
      })
      .catch((err: Error) => mine() && setError(err.message))
      .finally(() => mine() && setReloading(false));
  }, [year, period, latest]);

  useEffect(load, [load]);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <p className="muted loading-line" role="status">불러오는 중…</p>;

  const yearParam = year === ALL_YEARS ? "" : year;
  const { team, this_week: week } = data;
  // 스마트일의 수 · 다른 속성인데 성격 · 분류가 적힌 일 (TODO 229)
  const smartCount = data.types.find((row) => row.key === meta.classified_type)?.count ?? 0;
  // 가정용 TODO 7 — 성격 · 분류 칸을 가지는 속성의 이름(기업용은 스마트과제). 가족용 속성에는 없어 표가 서지 않는다
  const smartLabel = meta.types.find((row) => row.key === meta.classified_type)?.label ?? meta.classified_type;
  const outside = data.classified_outside ?? { nature: 0, category: 0 };
  // 가정용 TODO 12 — 스마트일의 속성이 없으면 성격 · 분류는 모든 일의 칸이다. 값이 하나라도 적힌 일이 있을 때만 표를 세운다
  const allTyped = !meta.classified_type;
  // 가정용 TODO 53 — 하는 방법별 표는 값이 적힌 일이 하나라도 있을 때만 세운다(미지정 한 줄뿐인 표는 뜻이 없다)
  const deliveries = (data.deliveries ?? []).some((row) => row.key !== "none") ? data.deliveries ?? [] : [];
  const anyClassed = [...data.natures, ...data.categories, ...deliveries].some((row) => row.key !== "none");
  const outsideNote = outside.nature || outside.category ? (
    <> 다른 속성인데 성격이 적힌 일 {outside.nature}건 · 분류가 적힌 일 {outside.category}건도 그 줄에 셉니다.</>
  ) : null;

  // ── 아직 아무것도 없을 때 ──────────────────────────────────────────
  // 0 이 여덟 개 늘어선 대시보드는 처음 켠 사람에게 아무것도 알려 주지 않는다.
  // 이 도구는 다른 대표에게 배포해 쓰는 것이 목표라, **첫 5분이 곧 채택 여부**다.
  // 일이 하나도 없는 동안에는 지표 대신 **다음에 할 일**을 세운다 (TODO 84).
  if (data.years.length === 0 && team.total === 0) {
    return (
      <section className="home">
        <div className="card home-start">
          <h1>느린 가족을 시작합니다</h1>
          <p className="hint">
            일 하나가 폴더 하나입니다. 진행일지와 첨부가 그 안에 함께 쌓이고,
            모두 <b>보통의 마크다운 파일</b>이라 이 도구 없이도 탐색기에서 그대로 읽힙니다.
          </p>
          <ol className="home-steps">
            <li>
              <b>작성자와 가족 구성원을 정합니다</b>
              <span className="hint">
                진행일지·정리에 누가 썼는지 남고, 담당자 칸에서 이름을 눌러 넣게 됩니다.
              </span>
              <a className="home-step-go" href={screenLink("settings")}>
                설정 열기 →
              </a>
            </li>
            <li>
              <b>첫 일을 만듭니다</b>
              <span className="hint">
                제목만 있으면 됩니다. 상태·담당자·마감은 나중에 채워도 됩니다.
              </span>
              <a className="home-step-go primary" href={listLink({ new: "1" })}>
                일 만들기 →
              </a>
            </li>
            <li>
              <b>진행일지를 씁니다</b>
              <span className="hint">
                일 화면에서 [기록 추가]. {TOUCH ? "사진은 [파일 첨부]로 붙입니다." : "그림은 Ctrl+V, 엑셀 표는 붙여넣으면 표로 바뀝니다."}
                기록이 쌓이면 정리 초안이 자동으로 만들어집니다.
              </span>
            </li>
          </ol>
          <p className="hint">
            일이 하나라도 생기면 이 자리에 <b>그 해 가족 현황과 구성원별로 맡은 일</b>이 들어섭니다.
          </p>
        </div>
      </section>
    );
  }

  const memberSum = data.members.reduce((sum, item) => sum + item.total, 0);
  const maxCompare = Math.max(1, ...data.compare.map((item) => item.total));
  // 구성원별 표의 빈 열 (TODO 232 ③) — 모든 사람이 빈 열만 뺀다
  const memberStatuses = usedStatuses(meta, data.members);
  const memberCols = {
    expected: data.members.some((member) => member.effect_expected),
    verified: data.members.some((member) => member.effect_verified),
    reports: data.members.some((member) => member.reports),
    last: data.members.some((member) => member.last_reported_at),
  };
  const memberHidden = [
    ...meta.statuses.filter((status) => !memberStatuses.includes(status)).map((status) => status.label),
    ...(memberCols.expected ? [] : ["예산"]),
    ...(memberCols.verified ? [] : ["쓴 돈"]),
    ...(memberCols.reports ? [] : ["정리 횟수"]),
    ...(memberCols.last ? [] : ["마지막 정리"]),
  ];
  // 0 인 숫자 칸은 흐리게 — 자리는 그대로 둔다(위치로 기억하므로, TODO 232 B)
  const statClass = (count: number, alert = "") => ["home-stat go", count ? alert : "zero-stat"].filter(Boolean).join(" ");

  const scheduleSide = teamEdits.length > 0;
  // 가정용 TODO 43 — 내 차례에 이미 선 줄(내 마감 임박 · 내가 받은 부탁 · 내 돌아보기)은 가족 카드에서 뺀다. 같은 일이 두 카드에 나오지 않게
  const turns = mine ? turnsOf(mine) : [];
  const myDue = new Set(turns.filter((item) => item.kind === "due").map((item) => item.ref));
  const myAsk = new Set(turns.filter((item) => item.kind === "ask").map((item) => item.ref));
  const upcomingAll = week.upcoming?.items ?? [];
  const upcoming = upcomingAll.filter((item) => !(item.kind === "due" && myDue.has(item.id)));
  const upcomingCut = upcomingAll.length - upcoming.length;
  const upcomingTotal = Math.max(0, (week.upcoming?.total ?? 0) - upcomingCut);
  const feedbackAll = week.feedback_open?.items ?? [];
  const feedback = feedbackAll.filter((item) => !myAsk.has(String(item.id)));
  const feedbackCut = feedbackAll.length - feedback.length;
  const feedbackTotal = Math.max(0, (week.feedback_open?.total ?? 0) - feedbackCut);
  const retroBox = !showMine && retroDue.length > 0;
  const tasksFamily = showMine ? (week.open_tasks?.items ?? []).filter((item) => !item.mine).length + Math.max(0, (week.open_tasks?.total ?? 0) - (week.open_tasks?.items ?? []).length) : (week.open_tasks?.total ?? 0);
  const reportSide = retroBox || (!showMine && drafts.length > 0) || week.drafts > 0 || week.stale.length > 0 || week.owner_gaps_total > 0 || week.plans.length > 0 || feedbackTotal > 0 || tasksFamily > 0 || (week.hold_review?.total ?? 0) > 0 || (week.start_due?.total ?? 0) > 0 || (week.budget_alerts?.total ?? 0) > 0 || upcomingTotal > 0 || (week.member_requests?.length ?? 0) > 0;  // 가정용 TODO 22 — 다가오는 일만 있어도
  // ── [현황] 탭 — 매일 여는 이유 (TODO 232 ① · 가정용 TODO 43) ─────────────────
  // 가정용 TODO 43 — 맨 위 한 줄: 우리 집 지금. 숫자는 가족 전체이고 누르면 그 목록으로 간다
  const now = (
    <div className="card home-now" data-testid="home-now">
      <IconTitle icon={House}>
        우리 집 지금
        <span className="hint"> · 정리 예정일 {formatDate(week.report_date, true)}</span>
      </IconTitle>
      <div className="home-week-row">
        <a className={statClass(team.in_progress)} href={listLink({ status: "in_progress", year: yearParam })}>
          <span className="home-stat-label">진행 중인 일</span>
          <strong>{team.in_progress}건</strong>
        </a>
        <a className={statClass(week.overdue, "danger")} href={listLink({ due: "overdue", year: yearParam })}>
          <span className="home-stat-label">날짜가 지난 일</span>
          <strong>{week.overdue}건</strong>
        </a>
        <a className={statClass(week.due_soon, "warn")} href={listLink({ due: "7", year: yearParam })}>
          <span className="home-stat-label">곧 다가오는 일 <span className="nowrap">(7일)</span></span>
          <strong>{week.due_soon}건</strong>
        </a>
        <a className={statClass(week.candidates)} href={screenLink("reports")}>
          <span className="home-stat-label">함께 돌아볼 일</span>
          <strong>{week.candidates}건</strong>
        </a>
        {/* 쓰다 만 정리 (TODO 101). 배너는 정리하는 날에만 뜨므로, 지난주에 쓰다 만
            것은 다음 정리일까지 아무 데도 보이지 않았다. 여기서 계속 들고 있는다. */}
        <a
          className={statClass(week.drafts, week.drafts_overdue ? "danger" : "")}
          href={screenLink("reports")}
          title="정리 화면 맨 위의 [확정을 기다리는 초안] 으로 갑니다"
        >
          <span className="home-stat-label">쓰고 있는 정리</span>
          <strong>{week.drafts}건</strong>
        </a>
      </div>
    </div>
  );
  // 가정용 TODO 63 — "가족이 한 일" 단과 "살펴볼 것" 단을 따로 만들어 둔다. 내 차례가 있는 홈(이름으로 로그인)에서는 둘을 따로 카드로 나눈다.
  // 가정용 TODO 66 — 배치: 왼쪽 단에 내 차례 → 우리 가족 소식, 오른쪽 단에 살펴볼 것(사용자 제안). 이름 없는 홈은 전처럼 한 카드
  const familyCol = (titled: boolean) => scheduleSide && <div className="home-week-col">
      {/* 379 — 단 이름: 무엇을 보는 쪽인지 */}
      {titled && <h3 className="wk-col-title">가족이 한 일</h3>}


      {/* 우리 가족 최근 소식 — 최근 7일 (TODO 233 ⑥ "구성원이 고친 것"). 가정용 TODO 32 — 셋째 안(사용자가 고름: **일마다 묶기**):
          소식은 "무슨 조작을 몇 번" 이 아니라 **"어느 일에 무슨 내용이 올라왔나"**. 일마다 한 묶음(● 일 이름 … 때),
          그 아래 **사람마다**(가정용 TODO 34) 올라온 것 — 새 일지 「제목」 · 쓴 돈, 고친 일지, 개요, 돌아보기, 파일, 새 일. 단추 없음 — 누르면 그 일이 바뀐 곳이 표시된 채 열리고 읽음 */}
      {teamEdits.length > 0 && (() => {
        const isSeen = (item: EditItem) => Boolean(item.key && editSeen.has(item.key));
        type Group = { id: string; title: string; items: EditItem[] };
        const groupsOf = (list: EditItem[]) => {
          const groups: Group[] = [];
          for (const item of list) {   // 새 것부터 왔으므로 먼저 만난 일이 위
            const id = item.project_id ?? "etc";
            let group = groups.find((g) => g.id === id);
            if (!group) { group = { id, title: item.project_id ? item.project_title ?? item.project_id : "그 밖", items: [] }; groups.push(group); }
            group.items.push(item);
          }
          return groups;
        };
        // 가정용 TODO 102 — **줄 단위로** 가른다: 확인한 일에 새 소식이 생기면 새 줄만 위에, 확인한 줄은 아래 접힌 쪽에
        const fresh = groupsOf(teamEdits.filter((item) => !isSeen(item)));
        const done = groupsOf(teamEdits.filter(isSeen));
        const today = todayIso();
        const whenLabel = (at: string) => {
          const day = at.slice(0, 10);
          const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000);
          const head = diff === 0 ? "오늘" : diff === 1 ? "어제" : `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
          return `${head} ${at.slice(11, 16)}`;
        };
        const money = (spent: number | null | undefined) => (spent ? ` ${spent < 0 ? `들어온 돈 ${formatMoney(-spent)}` : formatMoney(spent)}만원` : "");
        // 한 일에 올라온 것 — 같은 일지를 쓰고 고친 것은 "새 일지" 한 줄로, 여러 번 고친 것도 한 줄로
        // 가정용 TODO 34 — **일 → 사람 → 내용**: 한 일 안에서 사람마다 따로 모은다(누가 무엇을 했는지가 먼저 읽히게)
        // 가정용 TODO 37 — 내용을 채우고 촘촘하게: 새 일지는 제목 · 쓴 돈 · **본문 첫 줄**, 짧은 소식(새 일 · 개요 · 파일 …)은 `·` 로 한 줄에 잇는다
        type Part = { key: string; text: ReactNode; item: EditItem; tip?: string; /** 가정용 TODO 102 — 👍 여럿을 한 줄로 묶은 것 */ likes?: Part[] };
        const SHORT: Record<string, string> = {
          "개요 수정": "개요 고침", "역할 · 회고 수정": "돌아보기 적음", "진행일지 삭제": "일지 지움", "첨부 삭제": "파일 지움",
          "진행일지 옮기기": "일지를 다른 일로 옮김", "진행일지 이어 쓰기": "다음 단계로 이어 씀", "완료 · 보류 요청": "완료 · 보류를 부탁함",
          "넘어온 할 일 닫기": "넘어온 할 일 닫음",
        };
        const partsOf = (items: EditItem[]) => {
          const out: Part[] = [];
          const fresh = new Set<number>();
          const first = items.find((item) => item.action === "새 일 추가" || item.action === "과제 추가");
          if (first) out.push({ key: `p${first.at}`, text: <><b>새 일</b>로 만듦</>, item: first });
          for (const item of items) {
            if (item.action !== "진행일지 추가") continue;
            const entries = item.entries ?? [];
            // 가정용 TODO 76 — 쓴 뒤 지운 새 일지는 "지움" 으로(누르면 일만 열린다)
            if (!entries.length) out.push({ key: `a${item.at}`, text: item.gone ? <>새 일지 {item.count > 1 ? `${item.count}건 ` : ""}<span className="news-gone">(지금은 지움)</span></> : <>새 일지 {item.count}건</>, item });
            for (const entry of entries) {
              if (fresh.has(entry.id)) continue;
              fresh.add(entry.id);
              out.push({
                key: `e${entry.id}`, tip: entry.excerpt || undefined, item: { ...item, entry_id: entry.id },
                text: <>새 일지 <b>「{entry.title || "제목 없음"}」</b>{money(entry.spent)}{entry.excerpt ? <span className="news-excerpt news-excerpt-line">{entry.excerpt}</span> : null}</>,   // 가정용 TODO 75 — 발췌는 제목 아래 따로 한 줄
              });
            }
          }
          const edited = new Set<number>();
          for (const item of items) {
            if (item.action !== "진행일지 수정") continue;
            const entry = (item.entries ?? [])[0];
            const id = entry?.id ?? item.entry_id ?? -1;
            if (fresh.has(id) || edited.has(id)) continue;
            edited.add(id);
            out.push({ key: `m${id}${item.at}`, item,
              text: <>일지 {entry ? <b>「{entry.title || "제목 없음"}」</b> : null} 고침{item.gone ? <> <span className="news-gone">(지금은 지운 일지)</span></> : null}</> });
          }
          // 일지 하나에 한 일(메모 · 답 · 할 일 체크) — 일지 제목과 함께, 같은 일지는 한 번만 (가정용 TODO 38: 메모 남기기 · 할 일 체크)
          for (const [action, tail, mark] of [["메모 남기기", "에 메모 남김", "c"], ["메모에 답", "메모에 답함", "r"], ["할 일 체크", "할 일 체크", "t"]] as const) {
            const seen = new Set<number>();
            for (const item of items) {
              if (item.action !== action) continue;
              const entry = (item.entries ?? [])[0];
              const id = entry?.id ?? item.entry_id ?? -1;
              if (seen.has(id)) continue;
              seen.add(id);
              const title = entry ? <b>「{entry.title || "제목 없음"}」</b> : null;
              const goneTag = item.gone ? <> <span className="news-gone">(지금은 지운 일지)</span></> : null;   // 가정용 TODO 76
              out.push({ key: `${mark}${id}${item.at}`, text: action === "메모 남기기" ? <>{title ?? "일지"}{tail}{goneTag}</> : <>{title}{title ? " " : ""}{tail}{goneTag}</>, item });
            }
          }
          const LIKED = "\u2060에\u00a0👍";   // 가정용 TODO 83 — 앞 낱말에 붙인다: 👍 만 다음 줄로 떨어지지 않게
          // 가정용 TODO 70 — 내가 쓴 일지 · 메모에 남이 누른 👍 (서버가 글쓴이의 소식에만 보낸다)
          const likes: Part[] = [];
          for (const item of items) {
            if (item.action !== "좋아요" && item.action !== "메모에 좋아요") continue;
            const entry = (item.entries ?? [])[0];
            const title = entry ? <b>「{entry.title || "제목 없음"}」</b> : "일지";
            likes.push({ key: `l${item.key}`, item, text: item.action === "좋아요"
              ? <>{title}{LIKED}</>
              : <>{title}의 메모 {item.memo ? <span className="news-excerpt">“{item.memo.length > 24 ? `${item.memo.slice(0, 24)}…` : item.memo}”</span> : null}{LIKED}</> });
          }
          // 가정용 TODO 102 — 👍 는 가벼운 소식이다: 셋부터는 한 줄("👍 6개 ▾")로 묶고, 누르면 어느 글인지 펼친다(그림에서는 👍 만으로 열 줄이 넘었다)
          if (likes.length > 2) out.push({ key: "likes", item: likes[0].item, text: null, likes });   // 둘까지는 그대로 한 줄씩(어느 글인지 바로 보인다)
          else out.push(...likes);
          // 가정용 TODO 76 — 옮긴 일지는 **옮겨 간 일** 밑에 선다(소식이 지금 자리를 따라간다): "「제목」 일지를 이 일로 옮김"
          for (const item of items) {
            if (item.action !== "진행일지 옮기기") continue;
            const entry = (item.entries ?? [])[0];
            out.push({ key: `v${item.key ?? item.at}`, item, text: entry
              ? <>일지 <b>「{entry.title || "제목 없음"}」</b> 이 일로 옮겨 옴</>
              : <>일지를 다른 일로 옮김{item.gone ? <> <span className="news-gone">(지금은 지운 일지)</span></> : null}</> });
          }
          const files = items.filter((item) => item.action === "첨부 추가" || item.action === "첨부 올리기");
          if (files.length) out.push({ key: "files", text: <>📎 파일 {files.reduce((n, item) => n + item.count, 0)}개 올림</>, item: files[0] });
          const known = new Set(["진행일지 옮기기", "새 일 추가", "과제 추가", "진행일지 추가", "진행일지 수정", "메모에 답", "메모 남기기", "할 일 체크", "첨부 추가", "첨부 올리기", "좋아요", "메모에 좋아요"]);
          for (const action of new Set(items.filter((item) => !known.has(item.action)).map((item) => item.action))) {
            out.push({ key: action, text: <>{SHORT[action] ?? action}</>, item: items.find((item) => item.action === action)! });
          }
          return out;
        };
        const allKeys = teamEdits.map((item) => item.key ?? "").filter(Boolean);
        const doneOpen = Boolean(openLists["edits-done"]) || printing;
        const renderGroup = (group: Group, isNew: boolean) => {
          const first = group.items[0];
          const keys = group.items.map((item) => item.key ?? "").filter(Boolean);
          const people = [...new Set(group.items.map((item) => item.name))];
          // 지웠거나 번호가 바뀐 일 — 이름을 찾지 못한다. 번호 대신 "(지운 일)" 로, 누를 수 없게(눌러도 열 일이 없다)
          const gone = Boolean(first.project_id) && first.project_title == null;
          const read = () => { if (isNew && keys.length) markSeen(keys); };
          const linked = (news: Part) => (news.item.project_id && !gone
            ? <a className="plain-link" href={projectLink(news.item.project_id, changeLinkParams(news.item))} onClick={read}>{news.text}</a>
            : news.text);
          return (
            <li key={group.id} className={isNew ? "news-group unread" : "news-group edit-seen"} data-testid={isNew ? "edit-line" : "edit-line-done"}>
              <div className="news-head">
                <span className="news-dot-cell">{isNew && <span className="edit-dot" role="img" aria-label="새 소식" />}</span>
                {first.project_id && !gone
                  ? <a className="news-title" href={projectLink(first.project_id, changeLinkParams(first))} onClick={read}>{group.title}</a>
                  : <span className={gone ? "news-title gone" : "news-title"} title={gone ? `지웠거나 번호가 바뀐 일입니다 (${first.project_id})` : undefined}>{gone ? "(지운 일)" : group.title}</span>}
                <span className="news-meta">{whenLabel(first.at)}</span>
                {/* 가정용 TODO 102 — 일을 열지 않고도 확인으로 넘긴다 */}
                {isNew && <button type="button" className="link-button news-ok" data-testid="news-ok" title="이 일의 소식을 확인한 것으로 — 아래 [확인한 소식] 으로 내려갑니다" onClick={read}>확인</button>}
              </div>
              {people.map((name) => (
                <div key={name} className="news-person" data-testid="news-person">
                  <span className="news-who">{name}</span>
                  <ul className="news-lines">
                    {/* 가정용 TODO 83 — 소식 하나에 한 줄. 짧은 것끼리 "·" 로 잇던 것(TODO 37)은 👍 여럿이 한 덩어리로 붙어 보였다 */}
                    {partsOf(group.items.filter((item) => item.name === name)).map((news) => (
                      <li key={news.key} className={news.tip ? "has-excerpt" : undefined} title={news.tip}>
                        {news.likes
                          ? <NewsLikes count={news.likes.length}>{news.likes.map((one) => <li key={one.key}>{linked(one)}</li>)}</NewsLikes>
                          : linked(news)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </li>
          );
        };
        return (
          <section className="wk-box wk-info family-news" data-tone={"info"} data-testid="family-news">
            <p className="hint">
              <b>최근 7일{fresh.length > 0 ? ` — ${fresh.length}곳에 새 소식` : " 소식"}</b> {fresh.length > 0 ? "누르면 바뀐 곳이 표시된 채 열립니다." : "새 소식이 없습니다."}
              {fresh.length > 0 && (
                <> <button type="button" className="link-button" data-testid="edits-seen-all" onClick={() => markSeen(allKeys)}>모두 확인</button></>
              )}
            </p>
            {fresh.length > 0 && <ul className="news-list">{lines("edits", fresh).map((group) => renderGroup(group, true))}</ul>}
            {more("edits", fresh.length)}
            {/* 가정용 TODO 102 — 확인한 소식은 접어 둔다(7일이 지나면 전처럼 사라진다). 전에는 확인해도 자리가 그대로라 새 소식이 묻혔다 */}
            {done.length > 0 && (
              <>
                <button type="button" className="linkish home-more news-done-toggle" data-testid="news-done-toggle" aria-expanded={doneOpen}
                  onClick={() => setOpenLists((now) => ({ ...now, "edits-done": !now["edits-done"] }))}>
                  확인한 소식 {done.length}곳 {doneOpen ? "▴" : "▾"}
                </button>
                {doneOpen && <ul className="news-list news-done" data-testid="news-done">{done.map((group) => renderGroup(group, false))}</ul>}
              </>
            )}
          </section>
        );
      })()}
      </div>;
  // 가정용 TODO 22 — 한 단뿐이면(고친 것이 없음) 넓은 화면에서 상자를 두 단으로 흘려 채운다(오른쪽이 비어 보였다)
  // 가정용 TODO 108 — 저장 안 한 글 · 남은 할 일 상자는 자리가 둘이다: 이름으로 들어온 사람에게는 "내 차례" 쪽(내 것), 이름 없이 보면 살펴볼 것 쪽
  /* 쓰다 만 글 (TODO 170) — 어느 일에서 쓰다 말았는지 기억하지 않아도 되게, 누르면 그 편집기로 */
  const draftsBox = () => drafts.length > 0 && (

        <section className="wk-box wk-check" data-tone={"check"}>
          <p className="hint">
            <b>저장 안 한 글 {drafts.length}건</b> 고치다가 저장하지 않은 글입니다. 누르면 그 편집기가 열리고 글이 되살아납니다.
          </p>
          <ul className="home-drafts home-unsaved">
            {lines("unsaved", drafts).map((item) => (
              <li key={item.key}>
                {item.link && !item.missing ? (
                  <a href={item.link}>{item.where || item.label}</a>
                ) : (
                  <span className="muted">{item.where || item.label} (찾을 수 없음)</span>
                )}
                <span className="due">{item.label}</span>
                {item.updated_at && <span className="muted">{formatDateTime(item.updated_at)}</span>}
                <button
                  className="ghost small"
                  title="남은 글을 지웁니다 — 되돌릴 수 없습니다"
                  onClick={() => {
                    if (window.confirm(`"${item.where || item.label}" 의 ${item.label} — 저장하지 않은 글을 버릴까요?`))
                      dropDraft(item.key);
                  }}
                >
                  버리기
                </button>
              </li>
            ))}
          </ul>
          {more("unsaved", drafts.length)}
        </section>
  );
  /* 345 — 일지 속 남은 할 일(끝나지 않은 일). which: all — 이름 없이 볼 때 전부 · mine — 내가 담당이거나 내가 쓴 것 · others — 그 밖(가족이 함께 볼 것) */
  const tasksBox = (which: "all" | "mine" | "others") => {
    const pool = week.open_tasks?.items ?? [];
    const all = which === "all" ? pool : pool.filter((item) => Boolean(item.mine) === (which === "mine"));
    const hidden = which === "mine" ? 0 : Math.max(0, (week.open_tasks?.total ?? 0) - pool.length);   // 서버가 보내지 않은 나머지(아주 많을 때)
    if (all.length + hidden === 0) return null;
    const open = all.filter((item) => !taskDone[taskKey(item)]);
    const finished = all.filter((item) => taskDone[taskKey(item)]);
    const doneKey = `tasks-done-${which}`;
    const doneOpen = Boolean(openLists[doneKey]) || printing;
    const name = which === "mine" ? "내 남은 할 일" : which === "others" ? "다른 가족의 남은 할 일" : "일지 속 남은 할 일";

    // 가정용 TODO 107 — 체크한 줄은 아래 [완료한 할 일 N건 ▾] 로 내려 접어 둔다(목록이 길어지지 않게). 거기서 [되돌리기]

    const row = (item: OpenTask, done: boolean) => {
      const key = taskKey(item);
      const due = taskDueLabel(item);
      return (
        <li key={key} className={done ? "task-done" : undefined}
          title={item.from_project ? `${item.from_project} ${item.from_title ?? ""} 에서 넘어온 할 일` : undefined}>
          {/* 글 속에 기한을 적어 두었으면 적은 날 대신 기한을("1/1까지 · D-4") — 언제까지인지가 먼저다 */}
          {due
            ? <span className={due.tone && !done ? `due due-${due.tone}` : "due"} data-testid="home-task-due" title={item.date ? `적은 날 ${formatDate(item.date)}` : undefined}>{due.text}</span>
            : <span className="due">{item.date ? formatDate(item.date) : "개요"}</span>}
          {/* 389 — 앞 단계에서 넘어온 것은 뒤 단계 일로(그 일지는 앞 단계에 있다) */}
          <a href={projectLink(item.project_id!, item.entry_id && !item.from_project ? { entry: String(item.entry_id) } : {})}>{item.project_title}</a>
          {/* 담당이거나 내가 쓴 일지의 할 일은 여기서 바로 체크한다 */}
          {item.can_check && !isReadonly() ? (
            <span className="home-task-line">
              <label className="home-task-check" data-testid="home-task-check">
                <input type="checkbox" checked={done} disabled={taskBusy === key} onChange={(event) => void checkTask(item, event.target.checked)} />
                <span>{item.text}</span>
              </label>
              {done && <button type="button" className="link-button home-task-undo" data-testid="home-task-undo" disabled={taskBusy === key} onClick={() => void checkTask(item, false)}>되돌리기</button>}
            </span>
          ) : (
            <span className="muted">☐ {item.text}</span>
          )}
        </li>
      );
    };
    return (
      <section className="wk-box wk-check" data-tone={"check"} data-tasks={which}>
        <p className="hint">
          <b>{name} {open.length + hidden}건</b>{" "}
          {which === "mine" ? "내가 담당이거나 내가 쓴 진행일지 · 개요에 체크하지 않은 할 일(☐)입니다." : which === "others" ? "다른 가족이 담당하고 적은 할 일(☐)입니다." : `일 ${week.open_tasks!.projects}개의 진행일지 · 개요에 체크하지 않은 할 일(☐)입니다.`}
          {" "}글에 기한을 적어 둔 것은 기한이 가까운 것부터 섭니다.
        </p>
        <ul className="home-stale home-open-tasks" data-testid={which === "others" ? "home-open-tasks-others" : "home-open-tasks"}>
          {/* 남은 것은 모두 보인다 — 접어 두면 그 자리에서 체크할 수 없다(전에는 처음 몇 건 + "나머지 N건") */}
          {open.map((item) => row(item, false))}
        </ul>
        {hidden > 0 && <p className="hint">나머지 {hidden}건은 각 일 화면 위쪽에 있습니다.</p>}
        {finished.length > 0 && (
          <>
            <button type="button" className="linkish home-more home-task-done-toggle" data-testid="home-task-done-toggle" aria-expanded={doneOpen}
              onClick={() => setOpenLists((now) => ({ ...now, [doneKey]: !now[doneKey] }))}>
              완료한 할 일 {finished.length}건 {doneOpen ? "▴" : "▾"}
            </button>
            {doneOpen && <ul className="home-stale home-open-tasks home-tasks-done" data-testid="home-tasks-done">{finished.map((item) => row(item, true))}</ul>}
          </>
        )}
      </section>
    );
  };
  const checkCol = (titled: boolean, flow: boolean) => reportSide && <div className={flow ? "home-week-col flow" : "home-week-col"}>
      {titled && <h3 className="wk-col-title">살펴볼 것</h3>}
      {/* 회고를 적을 일 (TODO 237 A3) — 기억이 생생할 때. 나중에 업무 이력의 "내가 한 일 · 결과" 가 된다 */}
      {retroBox && (
        <section className="wk-box wk-info" data-tone={"info"}>
          <p className="hint">
            <b>돌아보기를 적을 일 {retroDue.length}건</b> 내가 담당한 끝난 일(1년 안)에서 돌아보기(내가 한 일 · 결과)가 비어 있습니다. 누르면 그 일의 양식이 열립니다.
          </p>
          <ul className="home-stale home-retro">
            {lines("retro", retroDue).map((item) => (
              <li key={item.id}>
                <span className="due">완료 {formatDate(item.completed_at)}</span>
                <a href={projectLink(item.id, { retro: "me" })}>{item.title}</a>
                <span className="muted">{item.id}</span>
              </li>
            ))}
          </ul>
          {more("retro", retroDue.length)}
        </section>
      )}
      {!showMine && draftsBox()}

      {week.drafts > 0 && (
        <section className="wk-box wk-check" data-tone={"check"}>
          <p className="hint">
            <b>마무리하지 않은 정리</b> 확정해야 정리이력에 남고, 그 진행일지가
            "정리 전"에서 빠집니다.
            {week.drafts_overdue > 0 && (
              <>
                {" "}그중 <b className="warn-text">{week.drafts_overdue}건</b>은 정리일이
                이미 지났습니다.
              </>
            )}
          </p>
          <ul className="home-drafts">
            {lines("drafts", week.draft_items).map((item) => (
              <li key={item.id}>
                {/* 이름을 적어 놓고 목록으로 보내면 그 한 건을 다시 찾아야 한다 (TODO 91) */}
                <a href={projectLink(item.project_id, { report: item.id })}>
                  {item.project_title}
                </a>
                <span className={item.overdue_days > 0 ? "due due-danger" : "due"}>
                  {formatDate(item.report_date)}
                  {item.overdue_days > 0 && ` · D+${item.overdue_days}`}
                </span>
                {item.audience && <span className="muted">{item.audience}</span>}
              </li>
            ))}
          </ul>
          {more("drafts", week.draft_items.length)}
          {week.drafts > week.draft_items.length && (
            <p className="hint">
              <a href={screenLink("reports")}>
                나머지 {week.drafts - week.draft_items.length}건도 정리 화면에서 보기 →
              </a>
            </p>
          )}
        </section>
      )}
      {week.stale.length > 0 && (
        <section className="wk-box wk-urgent" data-tone={"urgent"}>
          <p className="hint">
            <b>한동안 돌아보지 못한 일</b> 한 번 살펴볼 때가 됐습니다.
          </p>
          <ul className="home-stale">
            {lines("stale", week.stale).map((item) => (
              <li key={item.id}>
                <a href={projectLink(item.id)}>{item.title}</a>
                <span className="due due-danger" title={`D+${item.days_since_report}`}>
                  {sinceText(item.days_since_report)}
                </span>
                <span className="muted">
                  {item.never_reported ? "정리한 적 없음" : `마지막 정리 ${formatDate(item.last_reported_at)}`}
                </span>
              </li>
            ))}
          </ul>
          {more("stale", week.stale.length)}
          {/* 세 건만 세우고 잘렸다고 말하지 않으면 세 건만 있는 줄 안다 (TODO 103-B) */}
          {week.stale_total > week.stale.length && (
            <p className="hint">
              <a href={screenLink("reports")}>
                나머지 {week.stale_total - week.stale.length}건도 정리 화면에서 보기 →
              </a>
            </p>
          )}
        </section>
      )}
      {tasksBox(showMine ? "others" : "all")}
      {/* 365 — 구성원의 완료 · 보류 요청. 상태를 바꾸면(일에서) 또는 [그대로 두기]로 내려간다 */}
      {(week.member_requests?.length ?? 0) > 0 && (
        <section className="wk-box wk-check" data-tone={"check"}>
          <p className="hint"><b>구성원 요청 {week.member_requests!.length}건</b> 완료 · 보류를 바꿔 달라는 요청입니다. 일에서 상태를 바꾸면 내려갑니다.</p>
          <ul className="home-stale home-member-requests" data-testid="home-member-requests">
            {week.member_requests!.map((item) => (
              <li key={item.entry_id}>
                <span className={item.kind === "done" ? "tag" : "tag warn"}>{item.label}</span>
                <a href={projectLink(item.project_id, { entry: item.entry_id })}>{item.project_title}</a>
                <span className="muted">{item.author ?? ""} · {formatDate(item.date)} · 지금 {item.status_label}</span>
                {item.note && <span className="muted request-note">“{item.note}”</span>}
                {isManager() && !isReadonly() && (
                  <button
                    className="ghost small"
                    onClick={async () => {
                      const why = window.prompt("상태를 그대로 두는 사유(선택 — 진행일지에 남습니다)", "");
                      if (why === null) return;
                      try {
                        await api.closeRequest(item.project_id, why);
                        notifyInfo("요청을 내렸습니다 — 진행일지에 한 줄 남겼습니다.");
                        load();
                      } catch (err) {
                        notifyError((err as Error).message);
                      }
                    }}
                  >
                    그대로 두기
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* 가정용 TODO 82 (기업용 513) — 시작일이 지난 예정 일(자동으로 바꾸지 않음) */}
      {(week.start_due?.total ?? 0) > 0 && <StartDueBox data={week.start_due!} onChanged={load} />}
      {/* 347 — 재검토일이 지난 보류 일 */}
      {(week.hold_review?.total ?? 0) > 0 && (
        <section className="wk-box wk-urgent" data-tone={"urgent"}>
          <p className="hint"><b>재검토일 지난 보류 {week.hold_review!.total}건</b> 다시 시작할지 · 중단할지 정할 때입니다.</p>
          <ul className="home-stale home-hold-review" data-testid="home-hold-review">
            {week.hold_review!.items.map((item) => (
              <li key={item.id}>
                <span className="due due-warn">{formatDate(item.review_on)}</span>
                <a href={projectLink(item.id)}>{item.title}</a>
                {item.hold_reason && <span className="muted">사유: {item.hold_reason}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* 가정용 TODO 20 — 다가오는 일: 30일 안에 마감 · 시작하는 일(되풀이 일의 다음 번이 여기서 미리 보인다) */}
      {upcomingTotal > 0 && (
        <section className="wk-box wk-info" data-tone={"info"}>
          <p className="hint">
            <b>다가오는 일 {upcomingTotal}건</b> 앞으로 {week.upcoming!.days}일 안에 마감이거나 시작하는 일입니다
            {week.upcoming!.week - upcomingCut > 0 && <> — 그중 <b>7일 안 {week.upcoming!.week - upcomingCut}건</b></>}
.
          </p>
          <ul className="home-stale home-upcoming" data-testid="home-upcoming">
            {lines("upcoming", upcoming).map((item) => (
              <li key={`${item.kind}-${item.id}`} className={item.days <= 7 ? "soon" : undefined}>
                <span className={`due${item.days <= 7 ? " due-warn" : ""}`} title={item.date}>
                  {item.days === 0 ? "오늘" : `${item.days}일 뒤`}
                  {/* 가정용 TODO 23(기업용 443) — 색만으로 구분하지 않게 글자도 */}
                  {item.days <= 7 && <span className="due-word"> 임박</span>}
                </span>
                <span className="upcoming-kind">{item.kind === "due" ? "마감" : "시작"}</span>
                <a href={projectLink(item.id)}>{item.title}</a>
                {item.repeat && <span className="muted" title="반복 일(성격)">↻ {repeatLabel(item.repeat)}</span>}
              </li>
            ))}
          </ul>
          {more("upcoming", upcoming.length)}
        </section>
      )}
      {/* 가정용 TODO 13 — 예산을 거의 다 쓴 일(80% 넘음, 끝나지 않은 것) */}
      {(week.budget_alerts?.total ?? 0) > 0 && (
        <section className="wk-box wk-urgent" data-tone={"urgent"}>
          <p className="hint"><b>예산을 거의 다 쓴 일 {week.budget_alerts!.total}건</b> 쓴 돈이 예산의 80% 를 넘은 진행 중인 일입니다. 더 쓸 일이 남았는지 보세요.</p>
          <ul className="home-stale home-budget-alerts" data-testid="home-budget-alerts">
            {week.budget_alerts!.items.map((item) => (
              <li key={item.id}>
                <span className={`budget-pct ${budgetTone(item.percent)}`}>{item.percent}%</span>
                <a href={projectLink(item.id)}>{item.title}</a>
                <span className="muted">{formatMoney(item.effect_verified)} / {formatMoney(item.effect_expected)}만원</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* 334 — 답하지 않은 지시사항. 예전에는 정리 이력에서 [답하지 않은 지시만]을 켜야만 보였다 */}
      {feedbackTotal > 0 && (
        <section className="wk-box wk-urgent" data-tone={"urgent"}>
          <p className="hint">
            <b>답하지 않은 부탁 {feedbackTotal}건</b> 정리 뒤 가족에게 받은 부탁 · 질문입니다. 답했으면 그 정리에서 [답변함].{" "}
            <a href={screenLink("history", { feedback: "open" })}>정리이력에서 모두 보기 →</a>
          </p>
          <ul className="home-stale home-feedback" data-testid="home-feedback">
            {lines("feedback", feedback).map((item) => (
              <li key={item.id}>
                <span className="due">{formatDate(item.report_date)}</span>
                <a href={projectLink(item.project_id, { report: item.id })} title="그 정리 열기">{item.project_title}</a>
                <span className="muted feedback-text">{item.audience ? `${item.audience} · ` : ""}{item.feedback}</span>
              </li>
            ))}
          </ul>
          {more("feedback", feedback.length)}
        </section>
      )}
      {/* 떠난 담당자가 그대로 남아 있는 끝나지 않은 일 (TODO 122).
          "지금 사람이 없는 일" 이라 정리보다 먼저 정해야 한다. */}
      {week.owner_gaps_total > 0 && (
        <section className="wk-box wk-urgent" data-tone={"urgent"}>
          <p className="hint">
            <b>대체 담당자 지정 필요</b> 
            <a href={listLink({ owner_left: "1" })}>
              {week.owner_gaps_total}건 보기 →
            </a>
          </p>
          <ul className="home-owner-gaps" data-testid="owner-gaps">
            {lines("gaps", week.owner_gaps).map((item) => (
              <li key={`${item.id}-${item.owner}`}>
                <a href={projectLink(item.id)}>{item.title}</a>
                <span className="tag left-tag">
                  {item.owner} {item.left_reason || "떠남"}
                </span>
                <span className="muted">{formatDate(item.left_on)}</span>
              </li>
            ))}
          </ul>
          {more("gaps", week.owner_gaps.length)}
          {week.owner_gaps_total > week.owner_gaps.length && (
            <p className="hint">
              <a href={listLink({ owner_left: "1" })}>
                나머지 {week.owner_gaps_total - week.owner_gaps.length}건도 목록에서 보기 →
              </a>
            </p>
          )}
        </section>
      )}
      {/* 일마다 다음 할 일 — 최근 진행일지의 계획 칸 (TODO 112). 이미 적어 둔 것을 올릴 뿐이다. */}
      {week.plans.length > 0 && (
        <section className="wk-box wk-info" data-tone={"info"}>
          <p className="hint">
            <b>다음 할 일</b> 진행일지의 <code>## 계획</code>에 적어 둔 것입니다{(week.open_tasks?.total ?? 0) > 0 && " — ☐ 로 적은 것은 위 '일지 속 남은 할 일' 에"}.
          </p>
          <ul className="home-plans" data-testid="home-plans">
            {lines("plans", week.plans).map((item) => (
              <li key={item.entry_id}>
                <a href={projectLink(item.project_id, { entry: item.entry_id })}>{item.project_title}</a>
                <span className="plan-text">{item.text}</span>
                <span className="muted">{formatDate(item.date)}</span>
              </li>
            ))}
          </ul>
          {more("plans", week.plans.length)}
          {week.plans_total > week.plans.length && (
            <p className="hint">나머지 {week.plans_total - week.plans.length}건은 각 일 화면 위쪽에 있습니다.</p>
          )}
        </section>
      )}
      </div>;
  const todo = () => (
    <div className="card home-week">
      <IconTitle icon={Users}>
        우리 가족 소식
        <span className="hint"> · 가족이 올린 것과 함께 살펴볼 것</span>
      </IconTitle>
      {!scheduleSide && !reportSide && editsArrived && (
        <p className="muted home-week-empty" data-testid="home-week-empty">새 소식도, 따로 살펴볼 것도 없습니다 — 평온한 한 주입니다.</p>
      )}

      {/* 넓으면 두 단 — 왼쪽은 고친 것, 오른쪽은 정리 · 일 (232 뒤 사용자: "가득 차 보이게"). 한쪽이 비면 한 단 */}
      <div className={scheduleSide && reportSide ? "home-week-cols two" : "home-week-cols"}>
      {familyCol(true)}
      {checkCol(true, !scheduleSide)}
      </div>
    </div>
  );
  const familyCard = () => (
    <div className="card home-family" data-testid="family-card">
      <IconTitle icon={Users}>
        우리 가족 소식
        <span className="hint"> · 다른 가족이 올리거나 고친 것</span>
      </IconTitle>
      {scheduleSide
        ? <div className="home-week-cols">{familyCol(false)}</div>
        : !editsArrived ? <p className="muted loading-line" role="status">불러오는 중…</p>
        : <p className="muted home-week-empty" data-testid="family-empty">최근 7일 동안 다른 가족이 올리거나 고친 것이 없습니다.</p>}
    </div>
  );
  // 가정용 TODO 108 — **한 카드**: 위에 내 차례(내가 담당이거나 내가 쓴 것), 아래에 가족이 함께 볼 것. 전에는 두 카드라
  // 내 할 일(남은 할 일 · 저장 안 한 글)이 살펴볼 것에 있고, 같은 종류가 양쪽에 나뉘어 "(내 차례에 올린 N건은 빼고)" 라고 적어야 했다.
  // 가족 쪽은 내 차례를 받은 뒤에 세운다(겹치는 줄을 빼므로 — 줄이 보였다 사라지지 않게: 가정용 TODO 81)
  const myTasks = (week.open_tasks?.items ?? []).filter((item) => item.mine);
  const careCard = () => (
    <div className="card home-week home-care" data-testid="care-card">
      <IconTitle icon={CalendarClock}>
        살펴볼 것
        <span className="hint"> · 내 차례부터, 그다음 가족이 함께 볼 것</span>
      </IconTitle>
      <div className="home-care-cols">
        <MyWorkCard meta={meta} work={mine} error={mineError} embedded
          extraCount={myTasks.filter((item) => !taskDone[taskKey(item)]).length + drafts.length}
          extra={(myTasks.length > 0 || drafts.length > 0) && <div className="home-week-col my-extra">{tasksBox("mine")}{draftsBox()}</div>} />
        {reportSide && (mine !== null || mineError !== null) && (
          <section className="home-care-family" data-testid="check-card">
            <h3 className="care-title">가족이 함께 볼 것</h3>
            <div className="home-week-cols">{checkCol(false, false)}</div>
          </section>
        )}
      </div>
    </div>
  );

  // ── [가족 현황] 탭 — 정리 때 보는 표들 (TODO 232 ①) ────────────────────────
  const status = (
    <>
      {/* 가족 현황 · 연도별 추이를 나란히 (TODO 123) — 좁은 화면에서는 한 줄씩 선다 */}
      <div className="home-top home-status-top">
        <div className="card home-team">
          <IconTitle icon={ChartColumn}>{year === ALL_YEARS ? "전체" : `${year}년`} 가족 현황</IconTitle>
          <div className="home-stats">
            {/* 일 = 그 해에 수행한 일(수행기간이 그 해와 겹침) — 다년도 일은 해마다 하나씩 (TODO 181) */}
            <a
              className="home-stat"
              href={listLink({ year: yearParam })}
              title={yearParam ? "그 해에 수행한 일 — 여러 해에 걸친 일은 해마다 셉니다" : undefined}
            >
              <span className="home-stat-label">일</span>
              <strong>{team.total}건</strong>
            </a>
            {yearParam && (
              <a className="home-stat" href={listLink({ year: yearParam, new: "1" })} title="그 해에 새로 시작한 일(일 번호의 연도)">
                <span className="home-stat-label">새로 시작</span>
                <strong>{team.new ?? 0}건</strong>
              </a>
            )}
            <a className="home-stat" href={listLink({ status: "in_progress", year: yearParam })}>
              <span className="home-stat-label">진행중</span>
              <strong>{team.in_progress}건</strong>
            </a>
            {/* 완료 = **그 해에 끝낸 일** 하나 (TODO 181). 반기 · 분기를 고르면 그 기간에 끝낸 것만(완료일). */}
            {data.period ? (
              <a className="home-stat" href={listLink({ done_year: yearParam, year: "all" })} title="이 기간에 완료일이 든 일">
                <span className="home-stat-label">완료</span>
                <strong>{team.done_in_year ?? 0}건</strong>
              </a>
            ) : (
              <a
                className="home-stat"
                href={listLink({ status: "done", year: yearParam })}
                title={yearParam ? "그 해에 끝낸 일 — 시작한 해와 무관하게" : undefined}
              >
                <span className="home-stat-label">완료</span>
                <strong>{team.done}건</strong>
              </a>
            )}
            <a
              className="home-stat"
              href={
                yearParam
                  ? screenLink("history", { from: `${yearParam}-01-01`, to: `${yearParam}-12-31` })
                  : screenLink("history")
              }
            >
              <span className="home-stat-label">정리 횟수</span>
              <strong>{team.reports}회</strong>
            </a>
            {/* 화살표만 놓으면 "42.9 중 10.5 달성 = 24%" 로 읽힌다. 쓴 돈은 끝난 일에서만
                나오므로 그 비율은 성립하지 않는다. **몇 건에서 나온 값인지**를 함께 적어
                분모를 드러낸다 (TODO 86). */}
            <div className="home-stat effect">
              <span className="home-stat-label" title={yearParam ? "예산 · 쓴 돈 모두 일이 끝나는 해(완료년도, 아니면 마감년도)에 셉니다" : undefined}>
                금액 (만원){yearParam ? " · 끝나는 해 기준" : ""}
              </span>
              <strong>
                예산 {money(team.effect_expected)}
                <span className="home-arrow"> → </span>
                쓴 돈 {money(team.effect_verified)}
                {(() => {
                  // 가정용 TODO 13 — 예산 대비
                  const percent = budgetPercent(team.effect_expected, team.effect_verified);
                  return percent == null ? null : <span className={`budget-pct ${budgetTone(percent)}`} title="쓴 돈 합 ÷ 예산 합"> ({percent}%)</span>;
                })()}
              </strong>
              {/* 분모도 **눌린다** (TODO 124). 홈의 다른 모든 수가 그렇듯, 여기만 글자였다. */}
              <span className="home-stat-note">
                <a href={listLink({ effect: "expected", year: yearParam })}>
                  예산 {team.effect_expected_projects ?? 0}건
                </a>{" "}
                ·{" "}
                <a href={listLink({ effect: "verified", year: yearParam })}>
                  쓴 돈 {team.effect_verified_projects ?? 0}건
                </a>
                에 입력됨{" "}
                {/* 쓴 돈 합계에 진행 중인 일의 중간 결산이 섞여 있으면 얼마인지 밝힌다 (TODO 217) */}
                {(team.effect_verified_interim_projects ?? 0) > 0 && (
                  <span className="interim-note" title="아직 진행중인 일에 미리 적어 둔 쓴 돈 — 일이 끝나면 최종 값으로 바뀝니다">
                    (쓴 돈 중 아직 진행중인 일 몫 {money(team.effect_verified_interim ?? 0)} · {team.effect_verified_interim_projects}건){" "}
                  </span>
                )}
                {/* 비대상이 있으면 분모를 "전체" 라고 적을 수 없다 (TODO 125) */}
                {(team.effect_managed ?? team.total) < team.total ? (
                  <>
                    (관리 대상 {team.effect_managed}건 ·{" "}
                    <a href={listLink({ no_effect: "none", year: yearParam })}>
                      비대상 {team.total - (team.effect_managed ?? 0)}건
                    </a>
                    {" "}제외)
                  </>
                ) : (
                  <>(전체 {team.total}건)</>
                )}
              </span>
              {/* 예산을 비용구분으로 나눠 본다 (TODO 136) — 적힌 일만 센다 */}
              {data.effect_by_cost.length > 0 && (
                <span className="home-stat-note cost-split">
                  {data.effect_by_cost.map((item, index) => (
                    <span key={item.key}>
                      {index > 0 && " · "}
                      <a href={listLink({ cost_kind: item.key, year: yearParam })}>
                        {item.key} {money(item.effect_expected)}
                      </a>
                    </span>
                  ))}
                </span>
              )}
              {/* 완료했는데 쓴 돈이 빈 일 (TODO 106-C). 연말에 빈칸을 만나기 전에 여기서 본다. */}
              {(team.done_unverified ?? 0) > 0 && (
                <a
                  className="home-stat-note warn-text"
                  href={listLink({ verified: "none", year: yearParam || "all" })}
                >
                  완료했는데 쓴 돈 미입력 {team.done_unverified}건 →
                </a>
              )}
              {/* 346 — 기한 준수율: 처음 마감일까지 끝낸 비율(마감을 미뤘어도 처음 마감으로 센다) */}
              {(team.on_time?.done_with_due ?? 0) > 0 && (
                <span className="home-stat-note" data-testid="home-on-time"
                  title="그 해에 끝낸 일 중 마감일이 있던 것 가운데, 처음 정한 마감일까지 끝낸 비율입니다. 마감을 미룬 일은 처음 마감일로 셉니다.">
                  마감 지킨 비율 <b>{Math.round((team.on_time!.on_time / team.on_time!.done_with_due) * 100)}%</b>
                  {" "}({team.on_time!.on_time}/{team.on_time!.done_with_due}건
                  {team.on_time!.moved > 0 ? ` · 마감을 미룬 일 ${team.on_time!.moved}건` : ""})
                </span>
              )}
            </div>
          </div>
          {/* 잘못 읽으면 숫자가 틀리게 정리되는 한 문장은 늘 보이게, 세는 규칙은 접는다 (TODO 232 ④) */}
          <Explain id="home-team" lead={<b>쓴 돈은 끝난 일에서만 나오므로 예산 대비 비율이 아닙니다.</b>}>
            일의 수는 <b>그 해에 수행한 일</b>(여러 해에 걸친 일은 해마다), 완료는 <b>그 해에 끝낸 일</b>, 신규는{" "}
            <b>그 해에 시작한 일</b>, 금액은 <b>끝나는 해</b>(예산 · 쓴 돈을 같은 해에), 정리 횟수는 <b>정리한 날의 연도</b>로 셉니다.
            {" "}정리 횟수는 <b>확정된 정리</b>만 셉니다 — 초안은 아직 정리한 것이 아닙니다.
          </Explain>
        </div>
        {/* ── 연도 비교 — 한 해만 보면 늘고 있는지 줄고 있는지 알 수 없다 ── */}
        {data.compare.length > 1 && (
          <div className="card home-compare">
            <CardTitle
              icon={TrendingUp}
              actions={
                <CopyTableButton
                  headers={["연도", "일", "완료", "정리 횟수", "예산(만원)", "쓴 돈(만원)"]}
                  rows={() =>
                    data.compare.map((item) => [
                      item.year,
                      item.total,
                      item.done,
                      item.reports,
                      item.effect_expected,
                      item.effect_verified,
                    ])
                  }
                />
              }
            >
              연도별 추이
            </CardTitle>
            {/* 일이 있는 모든 해 (TODO 228) — 지난해 회색 · 올해 파랑 · 내년 이후 초록. 넘치면 가로로 넘기고, 올해가 보이게 둔다 */}
            <div className="bar-row trend" ref={trendRef}>
              {data.compare.map((item) => (
                <a
                  key={item.year}
                  className={["bar-col", `when-${item.when ?? "past"}`, item.year === year ? "on" : ""].filter(Boolean).join(" ")}
                  href={listLink({ year: item.year })}
                  title={`${item.year}년 일 ${item.total}건 · 완료 ${item.done}건 · 정리 ${item.reports}회`}
                >
                  <span className="bar-value">{item.total}</span>
                  <span className="bar" style={{ height: `${(item.total / maxCompare) * 100}%` }}>
                    <span
                      className="bar-done"
                      style={{ height: `${item.total ? (item.done / item.total) * 100 : 0}%` }}
                    />
                  </span>
                  <span className="bar-label">{item.year}</span>
                </a>
              ))}
            </div>
            <Explain
              id="home-trend"
              lead={
                <>
                  막대는 일의 수, 진한 부분이 <b>완료</b>입니다. <span className="trend-key past">지난해</span> <span className="trend-key current">올해</span>{" "}
                  <span className="trend-key future">내년 이후</span>
                </>
              }
            >
              — 내년 이후는 <b>그 해에 수행기간이 걸친 일</b>(이어지는 다년도 일 · 그 해에 시작할 일)입니다.
              누르면 그 해 우리집일로 갑니다.
            </Explain>
          </div>
        )}
        {/* ── 달별 쓴 돈 (가정용 TODO 18) — 진행일지에 적은 쓴 돈만, 일지 날짜의 달로 ── */}
        {data.spent_by_month && data.spent_by_month.total + data.spent_by_month.income > 0 && (() => {
          const byMonth = data.spent_by_month;
          const keys = monthSplit === "type" ? byMonth.types : byMonth.costs;
          const keyLabel = (key: string) =>
            monthSplit === "type"
              ? key === "none" ? "속성 없음" : meta.types.find((row) => row.key === key)?.label ?? key
              : key === "none" ? "구분 없음" : key;
          const cell = (value: number) => (value ? formatMoney(value) : DASH);
          const monthLabel = (month: string) => (yearParam ? `${Number(month.slice(5))}월` : month);
          const split = (item: (typeof byMonth.months)[number]) => (monthSplit === "type" ? item.by_type : item.by_cost);
          const keyTotal = (key: string) => byMonth.months.reduce((sum, item) => sum + (split(item)[key] ?? 0), 0);
          // 가정용 TODO 35 D9 — 그래프 둘: 가장 많이 쓴 달(막대의 기준) · 갈래별 몫(순액이 0 이하인 갈래는 몫에서 뺀다)
          const peak = byMonth.months.reduce((best, item) => (item.spent > best.spent ? item : best), byMonth.months[0]);
          const positive = keys.map((key) => ({ key, value: keyTotal(key) })).filter((row) => row.value > 0).sort((a, b) => b.value - a.value);
          const shareSum = positive.reduce((sum, row) => sum + row.value, 0);
          const shares = positive.map((row) => ({ ...row, percent: Math.round((row.value / shareSum) * 100) }));
          return (
            <div className="card home-spent-month wide" data-testid="home-spent-month">
              <CardTitle
                icon={ChartColumn}
                actions={
                  <CopyTableButton
                    headers={["달", "쓴 돈(만원)", "들어온 돈(만원)", "순액(만원)", ...keys.map(keyLabel)]}
                    rows={() =>
                      byMonth.months.map((item) => [
                        monthLabel(item.month),
                        item.spent,
                        item.income,
                        Math.round((item.spent - item.income) * 100) / 100,
                        ...keys.map((key) => split(item)[key] ?? 0),
                      ])
                    }
                  />
                }
              >
                달별 쓴 돈
              </CardTitle>
              {/* 가정용 TODO 35 D9 — 달별 막대. 한 갈래(쓴 돈)라 한 색, 값은 가장 큰 달과 올린 막대에만(나머지는 아래 표) */}
              {byMonth.total > 0 && (
                <div className="spent-chart" data-testid="spent-chart" role="img"
                  aria-label={`달별 쓴 돈 막대 그래프 — 가장 많이 쓴 달 ${monthLabel(peak.month)} ${formatMoney(peak.spent)}만원. 값은 아래 표에 있습니다.`}>
                  {byMonth.months.map((item) => (
                    <div key={item.month} className={`spent-col${item.month === peak.month ? " peak" : ""}${item.spent ? "" : " none"}`}
                      title={`${monthLabel(item.month)} — 쓴 돈 ${formatMoney(item.spent)}만원${item.income ? ` · 들어온 돈 ${formatMoney(item.income)}만원` : ""}`}>
                      <span className="spent-plot">
                        {/* 가정용 TODO 104 — 막대 위는 정수로(1,457.79 → 1,458). 정확한 값은 올렸을 때의 글 · 아래 표에 */}
                        <span className="spent-value">{item.spent ? wholeMoney(item.spent) : ""}</span>
                        <span className="spent-bar" style={{ height: `${(item.spent / peak.spent) * 100}%` }} />
                      </span>
                      <span className="spent-label">{monthLabel(item.month)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="view-tabs spent-month-split" role="tablist">
                <button type="button" role="tab" aria-selected={monthSplit === "type"} className={`view-tab${monthSplit === "type" ? " on" : ""}`}
                  onClick={() => setMonthSplit("type")}>속성별</button>
                <button type="button" role="tab" aria-selected={monthSplit === "cost"} className={`view-tab${monthSplit === "cost" ? " on" : ""}`}
                  onClick={() => setMonthSplit("cost")}>돈 구분별</button>
              </div>
              {/* 가정용 TODO 35 D9 — 어디에 많이 썼나: 큰 것부터 가로 막대(서로 견주기에는 조각 막대보다 한 줄씩이 정확하다) */}
              {shares.length > 1 && (
                <ul className="share-list" data-testid="spent-share" aria-label={monthSplit === "type" ? "속성별 비율" : "돈 구분별 비율"}>
                  {shares.map((row) => (
                    <li key={row.key} title={`${keyLabel(row.key)} — ${formatMoney(row.value)}만원 (${row.percent}%)`}>
                      <span className="share-name">{keyLabel(row.key)}</span>
                      <span className="share-track"><span className="share-bar" style={{ width: `${(row.value / shares[0].value) * 100}%` }} /></span>
                      <span className="share-figure">{row.percent}%</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="table-scroll">
                <table className="spent-month-table">
                  <thead>
                    <tr>
                      <th>달</th>
                      <th className="num">쓴 돈</th>
                      <th className="num">들어온 돈</th>
                      <th className="num">순액</th>
                      {keys.map((key) => (
                        <th key={key} className="num">{keyLabel(key)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {byMonth.months.map((item) => (
                      <tr key={item.month} className={item.entries ? undefined : "muted"}>
                        <td>{monthLabel(item.month)}</td>
                        <td className="num">{cell(item.spent)}</td>
                        <td className="num">{cell(item.income)}</td>
                        <td className="num">{cell(item.spent - item.income)}</td>
                        {keys.map((key) => (
                          <td key={key} className="num">{cell(split(item)[key] ?? 0)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>합계</th>
                      <td className="num">{cell(byMonth.total)}</td>
                      <td className="num">{cell(byMonth.income)}</td>
                      <td className="num">{cell(byMonth.total - byMonth.income)}</td>
                      {keys.map((key) => (
                        <td key={key} className="num">{cell(keyTotal(key))}</td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="hint">
                단위 만원. <b>진행일지에 적은 쓴 돈만</b> 일지 날짜의 달로 셉니다 — 일의 정보에만 적은 쓴 돈은 언제 쓴 돈인지 몰라 빠집니다.
                {" "}속성별 · 돈 구분별 칸은 그 달의 순액(쓴 돈 − 들어온 돈)입니다.
              </p>
            </div>
          );
        })()}
      </div>

      {/* ── 구성원별 맡은 일 (ROADMAP R1 의 실체) ───────────────────────── */}
      <div className="card home-members wide">
        <CardTitle
          icon={Users}
          actions={
            data.members.length > 0 && (
              <CopyTableButton
                headers={["담당자", "맡은 일", ...meta.statuses.map((item) => item.label), "예산(만원)", "쓴 돈(만원)", "정리 횟수", "마지막 정리"]}
                rows={() =>
                  data.members.map((member) => [
                    member.name,
                    member.total,
                    ...statusCells(meta, member.by_status),
                    member.effect_expected,
                    member.effect_verified,
                    member.reports,
                    member.last_reported_at ?? "",
                  ])
                }
              />
            )
          }
        >
          구성원별 맡은 일
        </CardTitle>
        {data.members.length === 0 ? (
          <p className="hint">담당자가 지정된 일이 없습니다.</p>
        ) : (
          <>
            <div className="table-scroll">
              <table className="grid home-member-table">
                <thead>
                  <tr>
                    {/* 357 — 머리를 눌러 정렬(화면 안에서). 상태 칸은 그대로 */}
                    <SortHeader {...memberSort.header("name", "asc")}>담당자</SortHeader>
                    <SortHeader {...memberSort.header("total")}>맡은 일</SortHeader>
                    <StatusHead statuses={memberStatuses} />
                    {memberCols.expected && (
                      <SortHeader {...memberSort.header("expected")}>
                        예산
                        <span className="th-unit">만원</span>
                      </SortHeader>
                    )}
                    {memberCols.verified && (
                      <SortHeader {...memberSort.header("verified")}>
                        쓴 돈
                        <span className="th-unit">만원</span>
                      </SortHeader>
                    )}
                    {memberCols.reports && <SortHeader {...memberSort.header("reports")}>정리 횟수</SortHeader>}
                    {memberCols.last && <SortHeader {...memberSort.header("last")}>마지막 정리</SortHeader>}
                  </tr>
                </thead>
                <tbody>
                  {(allMembers ? memberSort.apply(data.members) : memberSort.apply(data.members).slice(0, MEMBER_LIMIT)).map((member) => (
                    <tr key={member.name}>
                      <td>
                        <a href={listLink({ owner: member.name, year: yearParam })}>{member.name}</a>
                        {isLeader(meta, member.name) && <span className="tag leader-tag">대표</span>}
                        <LeftTag name={member.name} />
                      </td>
                      <td>{member.total || DASH}</td>
                      <StatusCells
                        statuses={memberStatuses}
                        counts={member.by_status}
                        link={(statusKey) => listLink({ owner: member.name, status: statusKey, year: yearParam })}
                      />
                      {memberCols.expected && <td>{cellEffect(member.effect_expected)}</td>}
                      {memberCols.verified && <td>{cellEffect(member.effect_verified)}</td>}
                      {memberCols.reports && <td>{member.reports || DASH}</td>}
                      {memberCols.last && <td className="muted">{member.last_reported_at ? formatDate(member.last_reported_at) : DASH}</td>}
                    </tr>
                  ))}
                </tbody>
                {/* 사람별로 더하므로 **담당 중복이 들어 있다** — 이름표에 밝힌다. 가족 합계는 위의 가족 현황이다 (TODO 157) */}
                <TotalRow
                  label={
                    <span title="한 일에 담당자가 여럿이면 양쪽에 잡힙니다. 가족 합계는 위의 가족 현황을 보세요.">
                      합계 <span className="total-note">중복 포함</span>
                    </span>
                  }
                  cells={[
                    String(memberSum || DASH),
                    ...statusTotals(memberStatuses, data.members),
                    ...(memberCols.expected ? [cellEffect(sumBy(data.members, (member) => member.effect_expected))] : []),
                    ...(memberCols.verified ? [cellEffect(sumBy(data.members, (member) => member.effect_verified))] : []),
                    ...(memberCols.reports ? [String(sumBy(data.members, (member) => member.reports) || DASH)] : []),
                    ...(memberCols.last ? [null] : []),
                  ]}
                />
              </table>
            </div>
            {data.members.length > MEMBER_LIMIT && (
              <button type="button" className="ghost small" onClick={() => setAllMembers((on) => !on)}>
                {allMembers ? "접기" : `나머지 ${data.members.length - MEMBER_LIMIT}명 더 보기`}
              </button>
            )}
            <HiddenColumns names={memberHidden} />
            {/* 이 문구는 수가 어긋날 때만 띄우면 안 된다. 담당자 없는 일이 중복분을
                상쇄해 **우연히 합이 맞는 순간**이 가장 위험하기 때문이다 — 그래서 늘 밝힌다(첫 문장은 접히지 않는다). */}
            <Explain
              id="home-members"
              lead={
                <>
                  <b>담당 중복 포함</b> — 한 일에 담당자가 여럿이면 양쪽에 잡힙니다.
                  {memberSum !== team.total && (
                    <>
                      {" "}그래서 이 표의 합({memberSum}건)은 가족 일의 수({team.total}건)와 다릅니다.
                    </>
                  )}
                </>
              }
            >
              <b>금액도 마찬가지로 중복 합산</b>되므로, 가족 합계는 위의 &ldquo;가족 현황&rdquo;에 있는
              일 기준 숫자를 보세요.
            </Explain>
          </>
        )}
      </div>

      {/* ── 속성별 · 그룹별 ─────────────────────────────────────────
          속성은 일의 *성격*(R&D·투자…), 그룹은 실제로 *지시사항 · 지시자 · 회의체*를 적는 칸이다(TODO 230).
          표 모양은 하나로 맞춘다 — 같은 화면에서 같은 것을 다르게 세지 않기 위해서다. 줄이 짧아 나란히 놓는다 (TODO 123) */}
      <div className="home-slices">
        <SliceTable
          meta={meta}
          title="속성별"
          column="속성"
          rows={data.types}
          param="type"
          yearParam={yearParam}
          note={<>일마다 속성은 하나뿐이라 이 표의 합은 <b>가족 일의 수와 정확히 맞습니다.</b></>}
          more={<>(담당 중복이 있는 위쪽 구성원별 표와 다른 점입니다)</>}
        />
        <SliceTable
          meta={meta}
          title="그룹별"
          column="그룹"
          rows={data.groups}
          param="group"
          yearParam={yearParam}
          note={
            <>
              {/* 그룹은 실제로 지시사항 · 지시자를 적는 칸이다 (TODO 230) — 일 폼의 예시와 같은 말 */}
              <span className="slice-example">예: 엄마 부탁 · 학교 안내문 · 가족회의</span>
              일마다 그룹은 하나뿐이므로 이 표의 합도 <b>가족 일의 수와 맞습니다.</b>
            </>
          }
          more={<>그룹은 <b>자유 입력</b>이라 표기가 흔들리면 줄이 갈라집니다(같은 이름을 다르게 적으면 두 줄).</>}
        />
      </div>

      {/* ── 성격별 · 분류별 (TODO 136) — 스마트과제 안의 두 축. 따로 묶어 밝힌다 (TODO 229) ── */}
      {(allTyped ? anyClassed : smartCount + outside.nature + outside.category > 0) && (data.natures.length > 0 || data.categories.length > 0) && (
        <div className="home-smart">
          {allTyped ? (
            <h2>{deliveries.length > 0 ? "성격 · 분류 · 하는 방법" : "성격 · 분류"}</h2>
          ) : (
            <h2>
              {smartLabel} · 성격 · 분류
              <span className="hint"> · {smartLabel} {smartCount}건 기준</span>
            </h2>
          )}
          {!allTyped && (
            <p className="hint">
              성격과 분류는 <b>{smartLabel}만</b> 가지는 칸이라, 이 두 표의 합은 위의 <b>가족 일의 수와 다릅니다.</b>
              {outsideNote}
            </p>
          )}
          <div className="home-slices">
            <SliceTable
              meta={meta}
              title="성격별"
              column="성격"
              rows={data.natures}
              param="nature"
              yearParam={yearParam}
              note={allTyped ? <>미지정은 성격이 비어 있는 일입니다.</> : <>미지정은 {smartLabel}인데 비어 있는 것입니다.</>}
            />
            <SliceTable
              meta={meta}
              title="분류별"
              column="분류"
              rows={data.categories}
              param="category"
              yearParam={yearParam}
              note={<>어느 분야에 일이 몰려 있는지 봅니다. 목록은 설정에서 고칩니다.</>}
            />
            {deliveries.length > 0 && (
              <SliceTable
                meta={meta}
                title="하는 방법별"
                column="하는 방법"
                rows={deliveries}
                param="delivery"
                yearParam={yearParam}
                note={<>직접 하는 일과 맡기는 일이 얼마나 되는지 봅니다. 미지정은 하는 방법이 비어 있는 일입니다.</>}
              />
            )}
          </div>
        </div>
      )}
    </>
  );

  return (
    <section className={reloading ? "home busy" : "home"} aria-busy={reloading || undefined}>
      {/* 읽지 못한 파일 · 값 — 백업 경고처럼 문제가 있을 때만 선다 (TODO 164) */}
      <ProblemsBanner
        problems={meta.problems ?? []}
        onReindexed={() => {
          load();
          onMetaChange?.();
        }}
      />
      {backupWarning(backup) && (
        <div className="home-backup-warn">
          <b>{backup?.hosted ? "백업" : "자동 백업"}</b> {backupWarning(backup)}
          <a href={screenLink("settings", { tab: "backup" })}>설정에서 보기 →</a>
        </div>
      )}
      <div className="home-head">
        {/* 제목은 **탭 이름 그대로**, 무엇을 보는 화면인지는 설명 줄에 (TODO 153) */}
        <div>
          <h1>홈</h1>
          {/* 가정용 TODO 35 D7 — 설명은 탭마다(전에는 [할 일]에서도 [가족 현황]의 설명이 보였다) */}
          <p className="hint page-desc">{tab === "status"
            ? "우리 집 한 해 — 그 해 우리 가족이 무엇을 했는지 봅니다. 숫자를 누르면 그 조건의 목록으로 갑니다."
            : "우리 집이 지금 어떤지 한 장으로 봅니다. 숫자를 누르면 그 조건의 목록으로 갑니다."}</p>
        </div>
        {/* 가정용 TODO 35 U4 — 가장 잦은 일을 홈 맨 위에. [할 일] 탭에서만(가족 현황은 보는 화면이다) */}
        {tab !== "status" && !isReadonly() && <QuickWrite />}
        <label className="home-year">
          기준 연도
          <select value={year} onChange={(event) => setYear(event.target.value)}>
            {!data.years.includes(thisYear) && <option value={thisYear}>{thisYear}년</option>}
            {data.years.map((item) => (
              <option key={item} value={item}>
                {item}년
              </option>
            ))}
            <option value={ALL_YEARS}>전체</option>
          </select>
        </label>
        {/* 반기 · 분기는 [가족 현황] 의 숫자만 따른다 — [할 일] 에서는 뜻이 없어 세우지 않는다 */}
        {year !== ALL_YEARS && tab === "status" && (
          <label className="home-period">
            기간
            <select value={period} onChange={(event) => setPeriod(event.target.value)} title="정리 횟수·완료처럼 날짜가 있는 숫자만 이 기간을 따릅니다. 일의 수는 연도 기준 그대로입니다.">
              <option value="">연도 전체</option>
              {/* 가정용 TODO 19 — 가족에게는 달이 먼저, 반기 · 분기는 그 아래 */}
              <optgroup label="달">
                {PERIODS.filter(([key]) => key.startsWith("M")).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="반기 · 분기">
                {PERIODS.filter(([key]) => key.startsWith("H") || key.startsWith("Q")).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
        )}
        {/* 가정용 TODO 20 — 한 해 돌아보기 묶음(.md 한 파일): 끝낸 일 · 쓴 돈 · 달별 표 · 돌아보기 · 내년으로 넘어가는 일 */}
        {year !== ALL_YEARS && tab === "status" && (
          <a className="button-link home-year-review" href={`/api/year-review/${year}`} download data-testid="year-review"
            onClick={(event) => { if (saveFile(`/api/year-review/${year}`)) event.preventDefault(); }}
            title="그 해에 끝낸 일 · 쓴 돈 · 달별 표 · 돌아보기 · 내년으로 넘어가는 일을 마크다운 한 파일로 내려받습니다">
            {year}년 돌아보기 내려받기 (.md)
          </a>
        )}
        {reloading && <span className="hint home-reloading" role="status">불러오는 중…</span>}
      </div>

      {/* 가정용 TODO 36 — 종이에는 탭 · 고르기 상자 대신 "무엇을 찍은 것인지" 한 줄 */}
      <p className="print-only print-note" data-testid="print-note">
        <b>{tab === "status" ? "한 해 통계" : "현황"}</b>
        {" · "}{year === ALL_YEARS ? "연도 전체" : `${year}년`}
        {tab === "status" && data.period ? ` · ${PERIODS.find(([key]) => key === data.period)?.[1] ?? ""}` : ""}
      </p>
      {/* 화면 안 탭 (TODO 232 ①) — 매일 보는 것과 정리 때 보는 것을 가른다 */}
      <ViewTabs
        label="홈 보기"
        className="home-tabs"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "", label: "현황", title: "우리 집 지금 · 내 차례 · 우리 가족 소식" },
          { key: "status", label: "한 해 통계", title: "그 해 가족 현황 · 연도별 추이 · 구성원별 · 속성별 · 그룹별 표" },
        ]}
      />
      {tab === "status" && data.period && (
        <p className="hint home-period-note">
          <b>{PERIODS.find(([key]) => key === data.period)?.[1]}</b> — 정리 횟수·완료처럼{" "}
          <b>날짜가 있는 숫자만</b> 이 기간을 따릅니다. 일의 수·상태별 수는 연도 기준 그대로입니다.
        </p>
      )}
      <div role="tabpanel" className={tab === "status" ? "home-panel home-panel-status" : "home-panel home-panel-todo"}>
        {/* 구성원 PC 의 [할 일] 은 내 할 일 (TODO 242) — 대표 PC 는 지금처럼 가족 중심 */}
        {/* 가정용 TODO 31 — 이름으로 로그인한 가족(관리자 · 구성원)은 내 할 일(내 진행 중인 일 · 답할 메모 · 남긴 한 줄)을 위에, 가족 할 일을 아래에.
            예전에는 기업용 팀원(member)에게만 내 할 일이 떠, 가족 로그인은 답할 메모를 볼 곳이 없었다 */}
        {/* 가정용 TODO 43 — [현황]: 맨 위에 우리 집 지금(숫자 한 줄), 그 아래 내 차례 | 우리 가족 소식을 넓은 화면에서는 나란히.
            예전에는 "○○ 님의 할 일" · "이번 주 할 일" 두 카드가 둘 다 일 이름 + 마감 목록이라 같은 일이 두 번 나왔다.
            이름 없이 보는 사람(집 PC 의 관리자 · 보기만)에게는 내 차례가 없어 가족 카드가 한 줄을 다 쓴다 */}
        {tab === "status" ? status : (
          <>
            {now}
            {showMine ? (
              <div className="home-todo-cols merged" data-testid="home-todo-cols">
                {/* 가정용 TODO 108 — 살펴볼 것(내 차례 + 가족이 함께 볼 것) 한 카드가 먼저, 우리 가족 소식이 그다음.
                    전에는(TODO 66) 왼쪽 내 차례 → 가족 소식, 오른쪽 살펴볼 것 */}
                {careCard()}
                {familyCard()}
              </div>
            ) : todo()}
          </>
        )}
      </div>
    </section>
  );
}


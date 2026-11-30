import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, errorText, OFFLINE_MESSAGE } from "../api";
import { filesBase, renderMarkdown } from "../markdown";
import { BACK_PARAM, backTarget, currentLocation, intakeBackLink, listLink, projectLink, queryOf, screenLink, setPageTitle } from "../nav";
import { attempt, notifyError, notifyInfo, useNotifyError } from "../notify";
import { isReadonly } from "../readonly";
import { toggleTask } from "../mdEdit";
import { canEditEntry, canEditProject, isManager, isMember } from "../me";
import { discardQuestion, dropDraft, hasDraft, loadDraft, useDrafts, useDraftKeeper, useEditLedger, useUnsaved } from "../unsaved";
import { EditingNow, PencilBadge, useEditGate, usePresenceList } from "../presence";
import MdToolbar from "./MdToolbar";
import type { DemotePlan, EditDiff, Entry, Meta, OpenTask, Project, Report, YearFix } from "../types";
import type { Attachment } from "../upload";
import { formatBytes, uploadAttachment } from "../upload";
import PasteOfferBar from "./PasteOffer";
import { type PasteOffer, handleEditorPaste, spliceAtCaret } from "../table";
import { placeImages } from "../pasteImages";
import { daysUntil, dueLabel, EFFECT_UNIT, effectText, formatDate, formatDateTime, periodText, scrollEditorIntoView, sinceText, todayIso } from "../util";
import AttachmentList from "./AttachmentList";
import EntryEditor from "./EntryEditor";
import VersionPanel from "./VersionPanel";
import ExportMenu from "./ExportMenu";
import ContributionsCard, { myName } from "./ContributionsCard";
import { DiffLines, diffCounts, diffQuery } from "./EditChanges";
import { NeedSkillsLine } from "./TeamPlans";
import type { ChangeMark } from "./EditChanges";
import LoadError from "./LoadError";
import ReportEditor from "./ReportEditor";
import PreviewToggle, { usePreview } from "./PreviewToggle";
import ProjectForm from "./ProjectForm";
import StatusBadge, { TypeBadge } from "./StatusBadge";
import { isLeader, leftLabel } from "../people";
import StageBand from "./StageBand";
import { UploadMeter, useUploadMeter } from "./RunningLine";
import { FORM_SHOWN_WARNING, REPORT_DRAFT_DAYS, addDays, reportDateProblem, warningList } from "../inputRules";

interface Props {
  projectId: string;
  meta: Meta;
  onMetaChange: () => void;
  /** 보고 대상 화면에서 초안을 만들고 넘어온 경우 그 보고를 바로 연다. */
  openReportId?: number;
  /** 검색 결과에서 넘어온 경우 그 진행일지로 이동해 잠깐 강조한다. */
  openEntryId?: number;
  /** 어느 화면에서 들어왔는지 (nav.ts). 뒤로 가기가 그리로 돌아간다. */
  back?: string | null;
  /** 과제 복제 직후처럼 정보 수정 칸을 열어 둔 채 들어온다 (TODO 109). */
  edit?: boolean;
  /** 홈의 "작성 중이던 글" 에서 왔다 — 그 편집기를 열어 둔다 (TODO 170): entry-new · entry-<번호> · overview */
  openDraft?: string | null;
  /** 홈 "팀원이 고친 것" 에서 왔다 — 바뀐 곳을 표시한다 (TODO 305) */
  changed?: ChangeMark;
}

/** 그 조건으로 걸러진 과제 목록. 홈의 것과 같은 규칙이다. */
/**
 * 번호의 연도가 시작일과 어긋났다는 알림 (TODO 95).
 *
 * 지난해 과제를 올해 뒤늦게 등록하면 그때까지는 `2026-…` 이 붙었다. 연도를 가르는 기준이
 * **번호 앞 네 자리**라, 그 과제는 홈·대시보드·목록에서 전부 올해 것으로 세인다.
 * 만들 때는 이제 시작일을 보지만, **시작일을 나중에 채우거나 고치는 일**이 남는다.
 *
 * 그때 번호를 소리 없이 따라 움직이게 하지 않는다 — 번호는 이미 보고 자리에서 불린
 * 이름이다. 어긋났다는 사실만 알리고, 옮기는 것은 사용자가 누를 때만 한다.
 */
function YearFixNote({ project, onMoved }: { project: Project; onMoved: (newId: string) => void }) {
  const [plan, setPlan] = useState<YearFix | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .yearFixPlan(project.id)
      // 옮길 것이 없으면 (이미 맞거나 시작일이 비었으면) 아무것도 띄우지 않는다.
      .then((row) => alive && setPlan(row.new_id ? row : null))
      .catch(() => alive && setPlan(null));
    return () => {
      alive = false;
    };
  }, [project.id, project.start_date]);

  if (!plan?.new_id) return null;

  return (
    <div className="year-fix">
      <span className="year-fix-text">
        과제 번호는 <b>{plan.from_year}년</b>인데 시작일은 <b>{plan.to_year}년</b>입니다.
        번호의 연도는 <b>착수년도</b>라, 이대로 두면 이 과제가 {plan.from_year}년 것으로 세입니다.
        {plan.renumbered && (
          <> 옮기면 일련번호도 {plan.to_year}년의 다음 번호로 다시 붙습니다.</>
        )}
      </span>
      <button
        className="ghost small"
        disabled={busy}
        onClick={async () => {
          const ok = window.confirm(
            `과제 번호를 ${plan.id} → ${plan.new_id} 로 옮깁니다.\n\n` +
              "과제 폴더 이름도 함께 바뀝니다. 진행일지·보고·첨부는 폴더째 따라옵니다.\n" +
              "다만 이미 보고 문서에 적어 둔 옛 번호는 그대로 남습니다.\n\n계속할까요?",
          );
          if (!ok) return;
          setBusy(true);
          setError(null);
          try {
            const done = await api.yearFixApply(project.id);
            if (done.new_id) onMoved(done.new_id);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "옮기는 중…" : `${plan.new_id} 로 옮기기`}
      </button>
      {error && <span className="year-fix-error">{error}</span>}
    </div>
  );
}

export default function ProjectDetail({
  projectId,
  meta,
  onMetaChange,
  openReportId,
  openEntryId,
  back,
  edit,
  openDraft,
  changed,
}: Props) {
  const [project, setProject] = useState<Project | null>(null);
  // 305 — 팀원이 고친 곳. [표시 끄기] 까지 남긴다(바뀐 줄을 읽을 시간). 도착하면 그 자리로 내려가 잠깐 반짝
  const [change, setChange] = useState<EditDiff | null>(null);
  const [changeOn, setChangeOn] = useState(Boolean(changed));
  const [showBefore, setShowBefore] = useState(false);
  useEffect(() => {
    if (!changed) return;
    let live = true;
    api.editDiff(diffQuery(projectId, changed)).then((diff) => live && setChange(diff)).catch(() => live && setChange(null));
    return () => { live = false; };
  }, [projectId, changed]);
  // 팀원 PC 에서 연 **담당 과제** (TODO 233) — 이 화면에서만 읽기 전용을 풀고, 팀장만 하는 단추([data-owner-only])와
  // 보고 · 첨부 칸(.readonly-zone)은 그대로 숨긴다. 숨기는 것은 편의 — 막는 것은 서버다(permissions.py)
  const memberEdit = isMember() && project !== null && canEditProject(project.id);
  useEffect(() => {
    if (!memberEdit) return;
    document.body.classList.remove("readonly");
    document.body.classList.add("member-editing");
    return () => {
      document.body.classList.add("readonly");
      document.body.classList.remove("member-editing");
    };
  }, [memberEdit]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [editingProject, setEditingProject] = useState(Boolean(edit));
  // 완료로 바꾼 직후 회고 양식을 열 사람 (TODO 237 A3) — 담당인 "나" 일 때만
  const [retroFor, setRetroFor] = useState<string | null>(null);
  // 방금 완료로 바꿨다 — 마친 과제 띠를 강조 (TODO 244 A4)
  const [justCompleted, setJustCompleted] = useState(false);
  const [editingOverview, setEditingOverview] = useState(false);
  const [showOverviewVersions, setShowOverviewVersions] = useState(false);
  const [preview, togglePreview] = usePreview();
  const overviewRef = useRef<HTMLDivElement>(null);
  // 개요에 직접 붙이는 첨부 — 효과 산출 근거(엑셀·PPT)를 위한 자리다.
  const overviewFileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const overviewMeter = useUploadMeter();
  const setUploadError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로
  const [overviewDraft, setOverviewDraft] = useState("");
  // 개요 저장 중 — 두 번 누르면 두 번 저장되던 것을 막는다 (TODO 161)
  const [savingOverview, setSavingOverview] = useState(false);
  // 저장하지 않고 남았던 글을 되살렸다 (TODO 162)
  const [overviewRestored, setOverviewRestored] = useState(false);
  // 개요 편집 한 번의 장부 (TODO 213 ⑤) — 편집 중에 올린 첨부. [취소] 로 버리면 지운다(삭제 보관함으로)
  const overviewLedger = useEditLedger<number>();
  // 개요 편집기 — 붙여넣기·첨부 링크를 커서 자리에 끼우려고 잡아 둔다 (TODO 137)
  const overviewAreaRef = useRef<HTMLTextAreaElement>(null);
  const [pasteOffer, setPasteOffer] = useState<PasteOffer | null>(null);
  const closeOffer = useCallback(() => setPasteOffer(null), []);
  const [creatingEntry, setCreatingEntry] = useState(false);
  // [이어쓰기]로 시작하면 지난 기록의 내용을 담아 온다. 없으면 서식에서 시작한다.
  const [entrySeed, setEntrySeed] = useState<string | null>(null);
  // 첨부 때문에 편집 도중 먼저 만들어진 기록. 편집기 아래 타임라인에 중복 표시하지 않는다.
  const [draftEntryId, setDraftEntryId] = useState<number | null>(null);
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);
  // 편집을 닫으면 배치가 다시 2단으로 돌아가므로, 고치던 기록 자리로 되돌려 놓는다.
  const lastEditedEntry = useRef<number | null>(null);
  // 접수에서 온 과제를 지우려 할 때 — [중단]을 먼저 권한다 (TODO 145)
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  // 접수로 되돌리기 미리보기 (TODO 171) — 판이 열려 있으면 그 내용
  const [demotePlan, setDemotePlan] = useState<DemotePlan | null>(null);
  const [demoting, setDemoting] = useState(false);
  // [이 과제로 새 과제] 의 미리 채운 값 (TODO 173) — 있으면 새 과제 칸이 열려 있다. 아직 아무것도 만들지 않았다.
  const [cloneDraft, setCloneDraft] = useState<Partial<Project> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<{ items: Attachment[]; total_bytes: number; orphan_count: number }>(
    { items: [], total_bytes: 0, orphan_count: 0 },
  );
  const [showFiles, setShowFiles] = useState(false);
  // 본문에서 쓰지 않는 파일 [정리] (TODO 204 · 197) — 요청 중 · 끝난 뒤 한 줄
  const [cleaning, setCleaning] = useState(false);
  const [cleanNote, setCleanNote] = useState<string | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [openReport, setOpenReport] = useState<number | null>(openReportId ?? null);
  // 보고 초안을 만들 때 쓸 날짜. 기본값은 다음 보고 예정일(주간 기준 화요일)이고
  // 그대로 두면 지금까지와 같지만, 여기서 바꿔 만들 수 있다.
  const [draftDate, setDraftDate] = useState("");
  const setReportError = useNotifyError(); // 351
  // [보고 초안 만들기] 요청 중 — 두 번 누르면 초안이 둘 생겼다 (TODO 209 ④)
  const [creatingDraft, setCreatingDraft] = useState(false);
  // 열린 보고 편집기에 "닫아도 되나" 를 묻는 길 — 다른 보고를 누르거나 새 초안을 만들 때 (TODO 211 ④ · 213 ⑥)
  const reportGuard = useRef<(() => Promise<boolean>) | null>(null);
  const registerReportGuard = useCallback((guard: (() => Promise<boolean>) | null) => {
    reportGuard.current = guard;
  }, []);
  const switchReport = useCallback(async (next: number | null): Promise<boolean> => {
    if (reportGuard.current && !(await reportGuard.current())) return false;
    setOpenReport(next);
    return true;
  }, []);
  // 기록이 쌓이면 전부 펼쳐져 스크롤이 길어진다. 최근 것만 펼쳐 둔다.
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [expandAll, setExpandAll] = useState(false);
  // 359 (C11) — 인쇄(Ctrl+P)할 때는 접힌 일지까지 모두 펼쳐 찍고, 끝나면 원래대로
  useEffect(() => {
    let before = false;
    const open = () => {
      // 인쇄 창이 그리기 전에 펼친 화면이 서야 한다 — 바로 그린다
      flushSync(() => setExpandAll((now) => { before = now; return true; }));
    };
    const restore = () => setExpandAll(before);
    window.addEventListener("beforeprint", open);
    window.addEventListener("afterprint", restore);
    return () => {
      window.removeEventListener("beforeprint", open);
      window.removeEventListener("afterprint", restore);
    };
  }, []);
  // 345 — 이 과제의 남은 할 일(개요 · 일지의 ☐). 일지 · 개요가 바뀌면 다시 센다
  const [openTasks, setOpenTasks] = useState<OpenTask[]>([]);
  const [showTasks, setShowTasks] = useState(false);
  const [entryFind, setEntryFind] = useState("");
  // 요약 바의 [미보고 N건] 을 누르면 미보고 기록만 남는다 (TODO 106-D).
  const [onlyUnreported, setOnlyUnreported] = useState(false);
  const [highlightEntryId, setHighlightEntryId] = useState<number | null>(null);

  const load = useCallback(() =>
    Promise.all([
      api.getProject(projectId),
      api.listEntries(projectId),
      api.projectAttachments(projectId),
      api.listReports(projectId),
    ])
      .then(([loadedProject, loadedEntries, loadedFiles, loadedReports]) => {
        setError(null);
        setProject(loadedProject);
        setEntries(loadedEntries);
        setFiles(loadedFiles);
        setReports(loadedReports);
      })
      .catch((err: Error) => setError(err.message)),
  [projectId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => setOpenReport(openReportId ?? null), [openReportId]);
  // 보고를 열고 닫고 바꾸면 주소의 `?report=` 도 맞춘다 (TODO 210 ⑥) — 전에는 닫아도 남아 F5 하면 닫은 보고가 다시 열렸다.
  // replaceState 라 history 가 쌓이지 않고 hashchange 도 나지 않는다. 온 곳(back) · 다른 조건은 그대로 둔다.
  useEffect(() => {
    const extra: Record<string, string> = {};
    queryOf(currentLocation()).forEach((value, key) => {
      if (key !== BACK_PARAM && key !== "report") extra[key] = value;
    });
    if (openReport !== null) extra.report = String(openReport);
    const next = projectLink(projectId, extra);
    if (decodeURIComponent(window.location.hash) !== decodeURIComponent(next)) window.history.replaceState(window.history.state, "", next);
  }, [openReport, projectId]);
  // 홈 "회고를 적을 과제" 에서 왔으면(`?retro=me`) 내 줄의 양식을 열어 둔다 (TODO 237) — 과제마다 한 번
  const retroOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!project || retroOpened.current === project.id) return;
    retroOpened.current = project.id;
    if (queryOf(currentLocation()).get("retro") !== "me") return;
    const me = myName(meta);
    if (me && (project.contributions ?? []).some((row) => row.name === me)) setRetroFor(me);
  }, [project, meta]);
  // 브라우저 탭 제목 (TODO 169)
  useEffect(() => {
    if (project) setPageTitle(`${project.id} ${project.title}`);
  }, [project]);

  // 과제 개요 편집 — 떠날 때 묻고, 쓰던 글은 임시 보관한다 (TODO 162)
  const overviewKey = `overview:${projectId}`;
  const overviewOriginal = project?.body ?? "";
  const overviewDirty = editingOverview && overviewDraft !== overviewOriginal;
  // 편집 중에 올린 첨부가 있어도 묻는다. 떠날 때는 지우지 않는다 — 임시 보관이 그 첨부를 가리킨다 (TODO 213 의 남는 것)
  useUnsaved(overviewKey, overviewDirty || (editingOverview && !overviewLedger.empty));
  useDraftKeeper(editingOverview ? overviewKey : null, overviewDraft, overviewDraft === overviewOriginal);
  // 317 — 이 과제의 글을 지금 다른 창에서 고치는 사람(15초마다)
  const editingNow = usePresenceList();
  // 318 — 부드러운 잠금: 다른 사람이 먼저 고치는 중이면 [수정]이 읽기 모드 안내를 띄운다
  const editGate = useEditGate();
  // 남은 임시 보관 — [기록 추가] 옆 · 카드의 "작성 중" 표시가 본다. 다른 창에서 쓴 것도 창으로 돌아오면 다시 읽는다 (TODO 170)
  useDrafts();

  /** 개요 [수정] — 남은 글이 있으면 되살린다 */
  // 개요를 연 때의 최근 수정 시각 (TODO 233 R7) — 그 뒤 다른 사람이 먼저 고쳤으면 [저장] 이 409 로 알린다
  const overviewBase = useRef<string | null>(null);
  // 325 — 개요를 연 때의 본문 지문. 같은 창에서 일지 · 담당과 역할을 저장해도 개요 글이 그대로면 부딪힘이 아니다
  const overviewRev = useRef<string | null>(null);
  async function startOverviewEdit() {
    if (!project) return;
    overviewBase.current = project.updated_at ?? null;
    overviewRev.current = project.body_rev ?? null;
    const original = project.body ?? "";
    const kept = await loadDraft<string>(overviewKey, (content) => content === original);
    setOverviewDraft(typeof kept === "string" ? kept : original);
    setOverviewRestored(typeof kept === "string");
    setEditingOverview(true);
  }

  // 홈의 "작성 중이던 글" 에서 왔으면 그 편집기를 연다 — 과제를 처음 읽었을 때 한 번만
  const draftOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!project || !openDraft || draftOpened.current === `${projectId}:${openDraft}`) return;
    draftOpened.current = `${projectId}:${openDraft}`;
    if (openDraft === "entry-new") setCreatingEntry(true);
    else if (openDraft === "overview") void startOverviewEdit();
    else if (openDraft.startsWith("entry-")) {
      const id = Number(openDraft.slice("entry-".length));
      if (Number.isFinite(id)) {
        setExpandedIds((prev) => new Set(prev).add(id));
        setEditingEntryId(id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, openDraft, projectId]);

  async function saveOverview() {
    if (!project || savingOverview) return;
    setSavingOverview(true);
    const saved = await attempt(() =>
      api.updateProject(project.id, {
        body: overviewDraft,
        ...(overviewBase.current ? { base_updated_at: overviewBase.current } : {}),
        ...(overviewRev.current ? { base_body_rev: overviewRev.current } : {}),
      }),
    );
    setSavingOverview(false);
    if (!saved) return; // 실패 — 편집기를 열어 둔 채 알림만 (쓰던 글은 그대로 남는다)
    // 편집 중에 올린 첨부는 이제 저장된 개요의 것이다 (TODO 213)
    void overviewLedger.commit((id) => api.deleteAttachment(id));
    dropDraft(overviewKey);
    setOverviewRestored(false);
    setEditingOverview(false);
    load();
  }
  // 다른 과제로 옮겨 오면 같은 부품이 그대로 쓰이므로 첫 상태만으로는 안 열린다 (TODO 109).
  // 앞 과제에서 열어 둔 판(새 과제 칸 · 접수로 되돌리기)은 닫는다 — 다른 과제의 것이다 (TODO 173).
  useEffect(() => {
    if (edit) setEditingProject(true);
    setCloneDraft(null);
    setDemotePlan(null);
  }, [projectId, edit]);

  // 다음 보고 예정일을 기본값으로 채워 둔다 (서버가 주간 주기로 계산한다).
  useEffect(() => {
    if (draftDate) return;
    api
      .reportCandidates()
      .then((data) => setDraftDate(data.default_report_date))
      .catch(() => setDraftDate(todayIso()));
  }, [draftDate]);

  // 305 — 바뀐 곳으로: 개요면 개요 카드, 새 일지면 첫 새 일지(펼치고 반짝). 일지 수정은 아래 openEntryId 가 맡는다
  useEffect(() => {
    if (!changed || !change || !project) return;
    let target: HTMLElement | null = null;
    if (change.kind === "new" && change.new_entries.length) {
      setExpandedIds((prev) => { const next = new Set(prev); change.new_entries.forEach((item) => next.add(item.id)); return next; });
      target = document.getElementById(`entry-${change.new_entries[0].id}`);
    } else if (changed.what === "개요 수정") {
      target = overviewRef.current;
    }
    if (!target) return;
    const el = target;
    const timer = window.setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("edit-flash");
    }, 150);
    const clear = window.setTimeout(() => el.classList.remove("edit-flash"), 2300);
    return () => { window.clearTimeout(timer); window.clearTimeout(clear); };
  }, [change, changed, project, entries.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // 345 — 남은 할 일: 일지 · 개요가 바뀔 때마다 다시 센다(체크하면 줄어든다)
  useEffect(() => {
    if (!project) return;
    api.projectTasks(project.id).then((data) => setOpenTasks(data.items)).catch(() => setOpenTasks([]));
  }, [project?.id, project?.body, entries]); // eslint-disable-line react-hooks/exhaustive-deps

  // 검색 결과에서 넘어왔다면 그 기록을 펼치고 화면에 보이게 한다.
  useEffect(() => {
    if (!openEntryId || entries.length === 0) return;
    setExpandedIds((prev) => new Set(prev).add(openEntryId));
    setHighlightEntryId(openEntryId);
    const timer = window.setTimeout(() => {
      document.getElementById(`entry-${openEntryId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    const clear = window.setTimeout(() => setHighlightEntryId(null), 2600);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
    };
  }, [openEntryId, entries.length]);

  // 개요에 파일을 붙이고, 링크를 개요 본문 끝에 이어 붙인다.
  const attachToOverview = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || !project) return;
      setUploadError(null);
      const links: string[] = [];
      try {
        for (const file of files) {
          setUploading(file.name);
          const saved = await uploadAttachment(
            `/api/projects/${project.id}/attachments`,
            file,
            overviewMeter.progress(file),   // 크기 · % · 속도 · 남은 시간 (TODO 268)
          ).promise;
          links.push(saved.markdown);
          // 편집 중에 올린 것만 장부에 — [취소] 하면 지운다. 같은 파일을 돌려받은 것(deduplicated)은 남의 것이라 빼고 (TODO 213 ⑤)
          if (editingOverview && !saved.deduplicated) overviewLedger.addUploaded(saved.id);
        }
        if (editingOverview) {
          // 편집 중이면 **편집기의 커서 자리**에 끼운다. 예전에는 서버의 개요 끝에 붙여 저장했는데,
          // 열려 있던 편집기의 [저장] 이 그 위를 덮어 링크가 사라졌다 (TODO 138).
          setOverviewDraft((prev) => spliceAtCaret(overviewAreaRef.current, prev, `\n${links.join("\n")}\n`));
          return;
        }
        const body = `${(project.body ?? "").replace(/\s*$/, "")}\n\n${links.join("\n")}\n`;
        await api.updateProject(project.id, { body });
        load();
      } catch (err) {
        setUploadError((err as Error).message);
      } finally {
        setUploading(null);
        overviewMeter.clear();
      }
    },
    // overviewLedger 의 함수는 ref 를 본다 — 렌더마다 새 객체여도 같은 장부다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, load, editingOverview],
  );

  // 개요 편집을 열면 그 카드로 데려간다 (좌측 칸이 맨 위로 올라오기 때문).
  useEffect(() => {
    if (editingOverview) scrollEditorIntoView(overviewRef.current);
  }, [editingOverview]);

  // 진행일지 편집을 닫으면 2단으로 되돌아가면서 그 기록이 다시 아래로 내려간다.
  // 방금 고치던 자리로 데려다 놓는다.
  useEffect(() => {
    if (editingEntryId !== null) {
      lastEditedEntry.current = editingEntryId;
      return;
    }
    const entryId = lastEditedEntry.current;
    if (entryId === null) return;
    lastEditedEntry.current = null;
    scrollEditorIntoView(document.getElementById(`entry-${entryId}`), "center");
  }, [editingEntryId]);

  if (error) {
    // 과제 번호를 일괄로 바꾸면 예전 주소(즐겨찾기·열어 둔 탭)가 없는 과제를 가리킨다.
    // 빈 오류만 띄우면 사용자는 자료가 사라진 줄 안다. 무슨 일이 있었는지 알려 준다.
    const missing = error.includes("찾을 수 없");
    return (
      <section className="project-detail">
        <a className="back" href={backTarget(back).href}>
          ← {backTarget(back).label}
        </a>
        <div className={missing ? "card" : "card load-error"}>
          <h2>{missing ? "이 과제를 찾을 수 없습니다" : "과제를 불러오지 못했습니다"}</h2>
          <p className="hint">
            <code>{projectId}</code>
            {missing ? (
              <>
                {" "}번 과제가 없습니다. <b>과제 번호가 바뀌었거나</b> 삭제 보관함으로 옮겨졌을 수
                있습니다.
                <br />
                번호를 일괄로 바꾸면 예전 주소·즐겨찾기는 더 이상 맞지 않습니다.
                과제목록에서 이름으로 찾아 주세요.
                <br />
                탐색기·다른 편집기로 과제 파일을 고쳤다면 <b>파일을 읽지 못했을 수도</b> 있습니다 —
                [다시 읽기] 를 누르면 무엇이 문제인지 알려 줍니다 (TODO 164).
              </>
            ) : (
              <> — {error}</>
            )}
          </p>
          <div className="form-actions">
            {!missing && (
              <button className="ghost" onClick={load}>
                다시 시도
              </button>
            )}
            {missing && (
              <button data-write
                className="ghost"
                onClick={async () => {
                  if (await attempt(() => api.reindex())) load();
                }}
              >
                다시 읽기
              </button>
            )}
            <a className="button-like primary-link" href="#/projects">
              과제목록으로
            </a>
          </div>
        </div>
      </section>
    );
  }
  if (!project) return <div className="app-loading">불러오는 중…</div>;

  const due = dueLabel(project.due_date, project.status);
  // 개요(index.md)는 과제 폴더 바로 아래에 있어 첨부 링크가 assets/… 이고,
  // 진행일지는 logs/ 안에 있어 ../assets/… 이다. 기준 경로가 서로 다르다.
  // renderEntry 는 아래에 선언된 함수라 project 가 null 이 아님을 스스로 알지 못한다.
  // 여기서 좁혀진 값을 붙잡아 넘긴다.
  const current = project;
  const base = filesBase(project.dir_name);
  const entryBase = filesBase(project.dir_name, "logs");
  // 편집기를 연 동안에는 2단을 잠시 1단으로 돌려 전체 폭을 쓴다.
  const editingSide: "left" | "right" | null =
    creatingEntry || editingEntryId !== null
      ? "right"
      : editingOverview || openReport !== null
        ? "left"
        : null;
  // 마지막 보고로부터 며칠 지났는지 (요약 바에 표시)
  const sinceLastReport = project.last_reported_at
    ? Math.max(0, -(daysUntil(project.last_reported_at) ?? 0))
    : null;
  const kept = entries.filter((entry) => entry.id !== draftEntryId);
  // 이 과제 안에서만 찾는다. 접힌 기록은 화면에 글자 자체가 없어 브라우저 찾기로도
  // 안 걸리기 때문이다 (TODO 68). 걸린 기록은 아래에서 자동으로 펼친다.
  const needle = entryFind.trim().toLowerCase();
  const matches = (entry: Entry) =>
    !needle ||
    `${entry.title} ${entry.body ?? ""} ${entry.tags.join(" ")} ${entry.date}`
      .toLowerCase()
      .includes(needle);
  const visibleEntries = (needle ? kept.filter(matches) : kept).filter(
    (entry) => !onlyUnreported || !entry.reported_on,
  );
  // 가장 최근 확정 보고에 담긴 기록 중 목록에서 맨 위에 오는 것 — 그 위에 선을 긋는다.
  const latestReportBoundary = project.last_reported_at
    ? visibleEntries.find((entry) => entry.reported_on === project.last_reported_at)?.id ?? null
    : null;

  const AUTO_OPEN = 5;
  const isOpen = (entry: Entry, index: number) =>
    // 찾는 중이면 걸린 기록을 모두 펼친다 — 접힌 채로는 왜 걸렸는지 알 수 없다.
    Boolean(needle) || expandAll || index < AUTO_OPEN || expandedIds.has(entry.id);
  const collapsedCount = Math.max(0, visibleEntries.length - AUTO_OPEN);
  // 기록마다 붙은 첨부를 타임라인에서 바로 확인할 수 있게 묶어 둔다.
  const filesByEntry = new Map<number, Attachment[]>();
  for (const file of files.items) {
    if (file.entry_id === null) continue;
    const list = filesByEntry.get(file.entry_id) ?? [];
    list.push(file);
    filesByEntry.set(file.entry_id, list);
  }

  return (
    <section className="project-detail">
      {/* 온 곳이 주소에 실려 있으면 그리로, 없으면 지금까지처럼 과제 목록으로. */}
      <a className="back" href={backTarget(back).href}>
        ← {backTarget(back).label}
      </a>

      <div className="card detail-header">
        <div className="detail-head">
          <div>
            <span className="project-id">{project.id}</span>
            <h1>
              {project.title} <StageBand stage={project.stage} />
            </h1>
            <div className="meta-line">
              <StatusBadge status={project.status} meta={meta} />
              {project.type && <TypeBadge type={project.type} meta={meta} />}
              {/* 과제 분류 넷 (TODO 136). 누르면 같은 분류의 과제만 걸러 본다. */}
              {meta.classifications.map((info) => {
                const value = project[info.key];
                return value ? (
                  <a key={info.key} className="chip class-chip" href={listLink({ [info.key]: value, year: "all" })}
                     title={`${info.label} — 같은 ${info.label}의 과제 보기`}>
                    <span className="class-chip-label">{info.label}</span> {value}
                  </a>
                ) : null;
              })}
              {project.group && <span className="chip">{project.group}</span>}
              {project.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </div>
            <div className="meta-line muted">
              <span>{periodText(project.start_date, project.due_date)}</span>
              {/* 346 — 마감을 미뤘으면 처음 마감일을 곁에 */}
              {project.due_date_original && project.due_date_original !== project.due_date && (
                <span title="처음 정한 마감일 — 마감을 바꾼 흔적은 진행일지에 남습니다">처음 마감 {project.due_date_original}</span>
              )}
              {project.completed_at && <span>완료 {project.completed_at}</span>}
              {due && <span className={`due due-${due.tone}`}>{due.text}</span>}
              {/* 347 — 보류 · 중단 사유와 재검토일 */}
              {(project.status === "on_hold" || project.status === "dropped") && project.hold_reason && (
                <span data-testid="hold-reason">{project.status === "on_hold" ? "보류" : "중단"} 사유: {project.hold_reason}</span>
              )}
              {project.status === "on_hold" && project.review_on && (
                <span className={project.review_on <= todayIso() ? "due due-warn" : undefined}>재검토 {project.review_on}</span>
              )}
              {project.owners.length > 0 && (
                <span>
                  담당{" "}
                  {project.owners.map((name, i) => (
                    <span key={name}>
                      {i > 0 && ", "}
                      {name}
                      {isLeader(meta, name) && <span className="tag leader-tag">팀장</span>}
                      {/* 떠난 사람이면 딱지. 이름은 지우지 않는다 (TODO 122) */}
                      {leftLabel(meta, name) && (
                        <span className="tag left-tag">{leftLabel(meta, name)}</span>
                      )}
                    </span>
                  ))}
                </span>
              )}
              <span>최근 업데이트 {formatDate(project.updated_at)}</span>
            </div>
            {/* 292 D — 필요 역량 · [후보 보기](팀장 화면만) */}
            <NeedSkillsLine skills={project.need_skills ?? []} owners={project.owners} canSee={!isReadonly() && !isMember()} />
            {/* 이 과제가 온 접수 · 이 과제에 병합된 접수 (TODO 136) — 양쪽 링크의 과제 쪽 끝 */}
            {(project.intakes ?? []).length > 0 && (
              <div className="meta-line intake-line">
                <span className="muted">접수</span>
                {(project.intakes ?? []).map((item) => (
                  <a key={item.id} className="intake-link" href={intakeBackLink(item.id)}>
                    {item.relation === "started" ? "← " : "⇠ "}
                    <span className="intake-link-id">{item.id}</span> {item.title}
                    <span className="muted"> · {item.relation === "started" ? "여기서 승격" : "병합됨"}</span>
                    {item.precheck_score != null && <span className="muted"> · 사전점검 {item.precheck_score}점</span>}
                  </a>
                ))}
              </div>
            )}
            {/* 다년도 과제의 줄기 (TODO 172) — 이어진 과제를 단계별로. 한 단계에 여럿일 수 있다 */}
            {/* 유관부서 (TODO 92). 누르면 그 팀·사람과 함께 하는 과제만 걸러 본다 —
                "설비기술팀이랑 뭐뭐 하고 있더라" 가 실제로 자주 하는 물음이다. */}
            {(project.partners ?? []).length > 0 && (
              <div className="meta-line partner-line">
                <span className="muted">유관부서</span>
                {project.partners.map((partner) => (
                  <span key={partner.team} className="partner-chip">
                    <a href={listLink({ partner: partner.team })}>{partner.team}</a>
                    {partner.people.length > 0 ? (
                      partner.people.map((name) => (
                        <a key={name} className="partner-person" href={listLink({ partner: name })}>
                          {name}
                        </a>
                      ))
                    ) : (
                      <span className="partner-person muted">담당자 미정</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="detail-actions">
            <ExportMenu projectId={project.id} />
            {/* 365 (D7) — 팀원은 상태를 바꾸지 못한다. 대신 팀장에게 완료 · 보류를 요청한다(진행일지 한 줄 + 팀장 홈) */}
            {memberEdit && !["done", "dropped"].includes(project.status) && (
              <>
                {(["done", "on_hold"] as const).filter((kind) => kind !== project.status).map((kind) => (
                  <button
                    key={kind}
                    className="ghost"
                    data-testid={`request-${kind}`}
                    onClick={async () => {
                      const label = kind === "done" ? "완료" : "보류";
                      const note = window.prompt(`팀장에게 ${label}를 요청합니다. 까닭을 한 줄 적어 주세요(진행일지에 남습니다).`, "");
                      if (note === null) return;
                      try {
                        await api.memberRequest(project.id, kind, note);
                        notifyInfo(`${label} 요청을 남겼습니다 — 팀장 홈에 보입니다.`);
                        void load();
                      } catch (err) {
                        notifyError((err as Error).message);
                      }
                    }}
                  >
                    {kind === "done" ? "완료 요청" : "보류 요청"}
                  </button>
                ))}
              </>
            )}
            <button data-write data-owner-only className="ghost" onClick={() => setEditingProject((value) => !value)}>
              {editingProject ? "닫기" : "과제 정보 수정"}
            </button>
            {/* 끝난 과제의 후속 과제 (TODO 109). 개요·담당자·태그가 넘어오고 이력은 남지 않는다.
                누르면 **미리 채운 새 과제 칸**만 연다 — [만들기] 를 눌러야 생긴다 (TODO 173). */}
            <button data-write data-owner-only
              className={cloneDraft ? "ghost on" : "ghost"}
              title="이 과제의 개요·담당자·태그를 가져와 새 과제 칸을 엽니다. 진행일지·보고는 넘어오지 않습니다."
              onClick={async () => {
                if (cloneDraft) {
                  setCloneDraft(null);
                  return;
                }
                // 실패는 알림으로 — 불러오기 오류(error)에 넣으면 화면 전체가 "과제를 불러오지 못했습니다" 가 됐다 (TODO 209 ①)
                try {
                  setCloneDraft(await api.cloneDraft(project.id));
                } catch (err) {
                  notifyError((err as Error).message);
                }
              }}
            >
              이 과제로 새 과제
            </button>
            {/* 접수를 거치지 않고 만든 스마트과제를 풀로 (TODO 171) — 무엇이 어디로 가는지 판에서 먼저 보인다 */}
            {(project.intakes ?? []).length === 0 && project.type === meta.classified_type && (
              <button data-write data-owner-only // 쓰기 — 읽기 전용 공유에서는 숨긴다 (TODO 208)
                className={demotePlan ? "ghost on" : "ghost"}
                title="이 과제를 접수로 되돌려 풀에서 검토 · 사전점검 · 판정을 받게 합니다"
                onClick={async () => {
                  if (demotePlan) {
                    setDemotePlan(null);
                    return;
                  }
                  try {
                    setDemotePlan(await api.toIntakePlan(project.id));
                  } catch (err) {
                    notifyError((err as Error).message); // 동작 실패는 알림 (TODO 209 ①)
                  }
                }}
              >
                접수로 되돌리기
              </button>
            )}
            <button
              className="ghost danger"
              data-owner-only
              onClick={async () => {
                // 접수에서 온 과제면 확인창 대신 판을 연다 — 지우면 접수가 풀로 돌아간다는 것과
                // 그만둔 과제는 [중단]이 맞다는 것을 함께 말해야 한다 (TODO 145)
                if ((project.intakes ?? []).length > 0) {
                  setConfirmingArchive((value) => !value);
                  return;
                }
                if (!window.confirm("이 과제를 삭제 보관함으로 옮길까요?\n\n설정 → [보관과 백업] → 삭제 보관함에서 되돌릴 수 있습니다.")) return;
                if (!(await attempt(() => api.archiveProject(project.id)))) return;
                // 보관한 과제는 사라진다. 온 곳이 목록 성격이면 그리로 돌려보낸다.
                window.location.hash = backTarget(back).href;
              }}
            >
              {/* 이름은 **삭제** — 기록·접수·첨부의 삭제와 같은 말. 모두 보관함으로 옮길 뿐이다 (TODO 147) */}
              삭제
            </button>
          </div>
        </div>

        {/* 다년도 과제의 단계 흐름 (TODO 172 · 176). 한 줄 띠는 한 단계에 과제가 여럿이면 꺾여 어느 과제가 몇 단계인지
            흐려졌다 — 단계마다 칸 하나, 같은 단계의 과제는 그 칸 안에 위아래로. 머리 아래 카드 폭 전체를 쓴다. */}
        {project.lineage?.stage != null && (
          <div className="stage-flow" aria-label="다년도 과제의 단계">
            <div className="stage-flow-head">
              <b>다년도 과제</b>
              <span className="muted">
                {project.lineage.stages.length}단계 중 <b className="stage-flow-now">{project.lineage.stage}단계</b>
              </span>
              <a className="lineage-roadmap" href={screenLink("roadmap", { focus: project.id })}>
                로드맵에서 보기 →
              </a>
            </div>
            <div className="stage-flow-columns">
              {project.lineage.stages.map((group, index) => (
                <Fragment key={group.stage}>
                  {index > 0 && (
                    <span className="stage-flow-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  <div className={group.stage === project.lineage?.stage ? "stage-flow-col current" : "stage-flow-col"}>
                    <div className="stage-flow-name">
                      {group.stage}단계
                      <span className="muted">{stageYears(group.items)}</span>
                    </div>
                    {group.items.map((item) =>
                      item.missing ? (
                        <div key={item.id} className="stage-flow-item missing" title="삭제 보관함에 있거나 찾을 수 없는 과제입니다">
                          <span className="project-id">{item.id}</span>
                          <span className="stage-flow-title">찾을 수 없음</span>
                        </div>
                      ) : (
                        <a
                          key={item.id}
                          className={item.here ? "stage-flow-item here" : "stage-flow-item"}
                          href={item.here ? undefined : projectLink(item.id)}
                          title={`${item.id} ${item.title ?? ""}${item.here ? " — 지금 보고 있는 과제" : ""}`}
                          aria-current={item.here ? "page" : undefined}
                        >
                          <span className="stage-flow-top">
                            <span className="project-id">{item.id}</span>
                            {item.status && <StatusBadge status={item.status} meta={meta} />}
                          </span>
                          <span className="stage-flow-title">{item.title}</span>
                        </a>
                      ),
                    )}
                  </div>
                </Fragment>
              ))}
            </div>
          </div>
        )}

        {cloneDraft && (
          <div className="card clone-panel">
            <h2>새 과제 — {project.id} 를 바탕으로</h2>
            <p className="hint">
              과제명 · 담당자 · 유관부서 · 태그 · 분류와 <b>개요</b>가 넘어오고, 이 과제가 <b>선행 과제</b>로 이어집니다. 진행일지 ·
              보고 · 첨부 · 효과 금액 · 기간은 넘어오지 않습니다. <b>[만들기]</b>를 눌러야 과제가 생깁니다 — [취소]하면 아무것도
              남지 않습니다.
            </p>
            <ProjectForm
              meta={meta}
              onMetaChange={onMetaChange}
              initial={cloneDraft}
              submitLabel="만들기"
              onCancel={() => setCloneDraft(null)}
              onSubmit={async (payload) => {
                const created = await api.createProject({ ...payload, body: cloneDraft.body });
                setCloneDraft(null);
                onMetaChange();
                window.location.hash = projectLink(created.id);
              }}
            />
          </div>
        )}

        {demotePlan && (
          <div className="archive-panel demote-panel">
            {demotePlan.eligible ? (
              <>
                <p>
                  이 과제를 접수 <b>{demotePlan.next_intake_id}</b>(검토중)로 되돌려 <b>풀에서 관리</b>합니다.
                </p>
                <ul className="hint">
                  <li>과제 개요 → 요청 내용 · 분류와 기대효과 → 그대로(기대효과는 요청 효과 자리에)</li>
                  <li>진행일지 {demotePlan.entries}건 → 검토 기록 · 첨부 {demotePlan.attachments}개 → 복사</li>
                  <li>
                    접수일은 처음 과제로 등록한 날({demotePlan.received_on})이 됩니다 — 풀의 경과가 실제로 기다린 날수가 되게
                  </li>
                  <li>
                    과제 <b>{project.id}</b> 는 삭제 보관함으로 갑니다. 이 번호는 다시 쓰지 않고, 접수에서 다시 착수하면 새 번호가
                    붙습니다.
                  </li>
                  {demotePlan.successors > 0 && (
                    <li className="warn-text">
                      이 과제를 선행으로 둔 후속 과제가 {demotePlan.successors}건 있습니다 — 그쪽 줄기에는 "찾을 수 없음" 으로
                      남습니다.
                    </li>
                  )}
                </ul>
                <div className="form-actions">
                  <button className="ghost" onClick={() => setDemotePlan(null)}>
                    취소
                  </button>
                  <button
                    disabled={demoting}
                    onClick={async () => {
                      setDemoting(true);
                      try {
                        const done = await api.toIntake(project.id);
                        onMetaChange();
                        window.location.hash = `#/intakes/${encodeURIComponent(done.intake_id)}`;
                      } catch (err) {
                        notifyError((err as Error).message);
                      } finally {
                        setDemoting(false);
                      }
                    }}
                  >
                    {demoting ? "되돌리는 중…" : "접수로 되돌리기"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>{demotePlan.reason}</p>
                <div className="form-actions left">
                  <button className="ghost" onClick={() => setDemotePlan(null)}>
                    닫기
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {confirmingArchive && (
          <div className="archive-panel">
            <p>
              이 과제는 접수{" "}
              <b>{(project.intakes ?? []).map((item) => item.id).join(", ")}</b> 와(과) 이어져 있습니다. 보관함으로
              삭제하면(삭제 보관함으로) 그 접수는 <b>검토중으로 풀에 돌아갑니다</b>(검토 기록에 한 줄 남습니다).
            </p>
            <p className="hint">
              <b>하다가 그만둔 과제</b>라면 지우지 말고 상태를 <b>중단</b>으로 두세요 — 요청이 어떻게 끝났는지가
              기록에 남습니다. 삭제는 <b>잘못 만든 과제</b>를 치울 때 씁니다.
            </p>
            <div className="form-actions">
              <button className="ghost" onClick={() => setConfirmingArchive(false)}>
                취소
              </button>
              <button
                className="ghost danger"
                onClick={async () => {
                  try {
                    await api.archiveProject(project.id);
                    window.location.hash = backTarget(back).href;
                  } catch (err) {
                    notifyError((err as Error).message); // 동작 실패는 알림 (TODO 209 ①)
                  }
                }}
              >
                그래도 삭제
              </button>
              {project.status !== "dropped" && (
                <button
                  onClick={async () => {
                    try {
                      await api.updateProject(project.id, { status: "dropped" });
                      setConfirmingArchive(false);
                      load();
                    } catch (err) {
                      notifyError((err as Error).message); // 동작 실패는 알림 (TODO 209 ①)
                    }
                  }}
                >
                  중단으로 바꾸기
                </button>
              )}
            </div>
          </div>
        )}

        {/* 번호의 연도가 시작일과 어긋났으면 여기서 알린다 (TODO 95) — 번호를 옮기는 것은 팀장 (233) */}
        {!memberEdit && <YearFixNote
          project={project}
          onMoved={(newId) => {
            // projectLink 가 지금 주소의 back 을 그대로 실어 준다 — 온 곳을 잃지 않는다.
            window.location.hash = projectLink(newId);
            onMetaChange();
          }}
        />}

        {/* 지난 보고에서 받고 아직 답하지 않은 지시 (TODO 107). 다음 초안이 이것을 맨 위에 문다. */}
        {(project.open_feedback?.length ?? 0) > 0 && (
          <div className="feedback-band" data-testid="open-feedback">
            <b>답하지 않은 지시 {project.open_feedback!.length}건</b>
            <ul>
              {project.open_feedback!.map((item) => (
                <li key={item.id}>
                  <a
                    href={projectLink(project.id, { report: item.id })}
                    onClick={(event) => {
                      // 같은 주소면 hashchange 가 안 나 열리지 않는다 — 여기서 연다(편집 중이면 먼저 묻는다) (TODO 210 ⑥)
                      event.preventDefault();
                      void switchReport(item.id);
                    }}
                  >
                    {formatDate(item.report_date)}
                    {item.audience && ` · ${item.audience}`}
                  </a>
                  <span className="feedback-excerpt">{item.feedback}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 최근 진행일지의 계획 칸 — 다음 할 일 (TODO 112). 진행일지가 알려 주는 것을 위로 올린다. */}
        {project.next_plan && (
          <p className="next-plan" data-testid="next-plan">
            <span className="muted">다음 할 일</span>{" "}
            <a href={projectLink(project.id, { entry: project.next_plan.entry_id })} title={`${formatDate(project.next_plan.date)} 진행일지의 계획`}>
              {project.next_plan.text}
            </a>
            <span className="muted"> · {formatDate(project.next_plan.date)}</span>
          </p>
        )}

        <dl className="summary-bar">
          {/* 345 — 일지 · 개요 속 남은 할 일. 누르면 줄마다 어디 있는지 펼친다 */}
          {openTasks.length > 0 && (
            <div>
              <dt>남은 할 일</dt>
              <dd>
                <button type="button" className={`linkish${showTasks ? " on" : ""}`} onClick={() => setShowTasks((v) => !v)}
                  aria-expanded={showTasks} data-testid="open-tasks-toggle">
                  {openTasks.length}건
                </button>
              </dd>
            </div>
          )}
          <div>
            <dt>진행일지</dt>
            <dd><button type="button" className="linkish" onClick={() => jumpTo("detail-entries")} title="진행일지로 내려가기">{project.entry_count}건</button></dd>
          </div>
          <div>
            <dt>미보고</dt>
            <dd className={(project.unreported_entries ?? 0) > 0 ? "accent" : undefined}>
              {(project.unreported_entries ?? 0) > 0 ? (
                <button
                  className={`linkish${onlyUnreported ? " on" : ""}`}
                  title={onlyUnreported ? "모든 기록 보기" : "미보고 기록만 보기"}
                  onClick={() => setOnlyUnreported((value) => !value)}
                >
                  {project.unreported_entries}건
                </button>
              ) : (
                "0건"
              )}
            </dd>
          </div>
          <div>
            <dt>보고 이력</dt>
            <dd><button type="button" className="linkish" onClick={() => jumpTo("detail-reports")} title="보고 이력으로 내려가기">{project.report_count ?? 0}건</button></dd>
          </div>
          <div>
            <dt>마지막 보고</dt>
            <dd>
              {project.last_reported_at ? (
                <>
                  {formatDate(project.last_reported_at)}
                  {sinceLastReport !== null && <span className="muted" title={`D+${sinceLastReport}`}> · {sinceText(sinceLastReport)}</span>}
                </>
              ) : (
                <span className="muted">없음</span>
              )}
            </dd>
          </div>
          <div>
            <dt>효과 <span className="muted">{EFFECT_UNIT}</span></dt>
            <dd>
              {(() => {
                const effect = effectText(project.effect_expected, project.effect_verified);
                // 비대상 과제 — 금액이 있어도 합계에서 빠진다(흐리게) (TODO 214 D2). 진행중 과제의 실증은 중간 결산으로 합계에 든다 (217)
                if (project.no_effect)
                  return (
                    <span className="effect-dim" title="효과성 관리 비대상 과제 — 적어 둔 금액은 합계에서 빠집니다">
                      {effect ? effect.text : "비대상"}
                      {effect && <span className="muted"> · 비대상, 합계에서 빠집니다</span>}
                    </span>
                  );
                if (!effect) return <span className="muted">미입력</span>;
                return (
                  <span className={effect.verified ? "accent" : undefined}>
                    {effect.text}
                    {!effect.verified && <span className="muted"> · 기대</span>}
                    {effect.verified && project.status !== "done" && (
                      <span className="muted" title="진행중 과제의 실증효과 — 분기 · 반기 결산으로 적은 값이 홈 합계에 들어갑니다">
                        {" "}· 중간 결산
                      </span>
                    )}
                  </span>
                );
              })()}
              {/* 금액 아닌 성과 한 줄 (TODO 237 A4) */}
              {project.outcome && (
                <div className="outcome-line" title="그 밖의 성과 — 금액이 아닌 숫자">
                  <span className="muted">그 밖의 성과 · </span>
                  {project.outcome}
                </div>
              )}
            </dd>
          </div>
          <div>
            <dt>첨부</dt>
            <dd>
              <button type="button" className="linkish" onClick={() => jumpTo("detail-files")} title="첨부 자료로 내려가기">{project.attachment_count ?? 0}건</button>
              <span className="muted"> · {formatBytes(project.attachment_bytes ?? 0)}</span>
            </dd>
          </div>
        </dl>
        {showTasks && openTasks.length > 0 && (
          <ul className="open-task-list" data-testid="open-task-list">
            {openTasks.map((task) => (
              <li key={`${task.entry_id ?? "o"}-${task.line}`}>
                <span className="muted">{task.date ?? "개요"}</span>{" "}
                {task.entry_id ? (
                  <a href={projectLink(project.id, { entry: String(task.entry_id) })} title={`${task.entry_title} — 그 일지로`}>☐ {task.text}</a>
                ) : (
                  <button type="button" className="linkish" onClick={() => overviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>☐ {task.text}</button>
                )}
              </li>
            ))}
          </ul>
        )}

        {editingProject && (
          <ProjectForm
            meta={meta}
            onMetaChange={onMetaChange}
            initial={project}
            submitLabel="저장"
            onCancel={() => setEditingProject(false)}
            onSubmit={async (payload) => {
              const saved = await api.updateProject(project.id, payload);
              // 완료로 **바뀌는** 순간 — 내가 담당이면 회고 양식을 연다 (TODO 237 A3). 비워 두고 닫아도 된다
              const opening = payload.status === "done" && project.status !== "done";
              if (opening) setJustCompleted(true);
              // 서버가 막지 않고 알린 것 — 폼이 저장 전에 이미 보인 것(같은 이름 · 효과 · 선행 과제 연도)은 빼고 (TODO 214)
              for (const warning of warningList(saved, FORM_SHOWN_WARNING)) notifyError(`저장했습니다 — ${warning}`);
              setEditingProject(false);
              // 325 — 완료로 **바뀌는** 순간 내 줄의 회고 양식을 연다(TODO 237 A3). 과제를 다시 읽은 **뒤에** 연다 —
              // 먼저 열면 양식이 저장 전 과제를 기준으로 잡아, 바로 써서 저장하면 내 저장에 내가 걸려 409 였다
              await load();
              const me = myName(meta);
              if (opening && me && saved.owners.includes(me)) setRetroFor(me);
              onMetaChange();
            }}
          />
        )}
      </div>

      {/* 305 — 홈 "팀원이 고친 것" 에서 왔다: 누가 · 언제 · 무엇, 바뀐 줄 수, [고치기 전 전체 보기] · [표시 끄기] */}
      {changed && changeOn && (
        <div className="card edit-band" role="status" data-testid="edit-band">
          <div className="edit-band-head">
            <span>
              <b>{changed.by}</b> · {(changed.to || changed.from).slice(5, 16).replace("T", " ")} 고침 — {changed.what}{changed.count > 1 ? ` ${changed.count}번` : ""}
              {change && <> · <b>{diffCounts(change)}</b></>}
              {change?.others.length ? <span className="muted"> · 그 뒤 {change.others.join(", ")} 도 고침</span> : null}
            </span>
            <span className="edit-band-actions">
              {change?.kind === "diff" && change.before !== undefined && (
                <button type="button" className="ghost small" aria-expanded={showBefore} onClick={() => setShowBefore((on) => !on)}>고치기 전 전체 보기</button>
              )}
              <button type="button" className="ghost small" onClick={() => setChangeOn(false)}>표시 끄기</button>
            </span>
          </div>
          {change === null ? <p className="muted">바뀐 곳을 찾는 중…</p>
            : change.kind === "none" ? <p className="muted">고치기 전 보관본이 없어(보관 기간이 지났거나 바뀐 글이 없음) 바뀐 줄은 표시하지 못합니다 — 그 자리만 강조합니다.</p>
            : change.kind === "gone" ? <p className="muted">그 글은 지금 없습니다(지워졌거나 옮겨짐).</p>
            : change.kind === "files" ? <p className="muted">첨부 파일 속은 비교하지 않습니다 — 아래 첨부 목록을 확인하세요.</p>
            : change.kind === "new" ? <p className="muted">새로 들어온 일지는 아래 진행일지에서 <b>새로 들어옴</b> 표시로 보입니다.</p>
            : changed.what.startsWith("역할") ? <DiffLines lines={change.lines} />   /* 역할 · 회고는 여기서 바로 */
            : <p className="muted">바뀐 줄은 아래 {changed.entry ? "그 진행일지" : "과제 개요"}에 색으로 표시했습니다 — <span className="edit-diff-add">더한 줄</span> · <span className="edit-diff-new">고친 줄</span> · <span className="edit-diff-del">지운 줄</span>.</p>}
          {showBefore && change?.kind === "diff" && (
            <pre className="edit-before" data-testid="edit-before">{change.before || "(비어 있었음)"}</pre>
          )}
        </div>
      )}

      <div className={`detail-columns${editingSide ? ` editing editing-${editingSide}` : ""}`}>
      <div className="detail-left">

      <div
        className="card"
        ref={overviewRef}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void attachToOverview(Array.from(event.dataTransfer.files));
        }}
      >
        <div className="card-head">
          <h2>
            과제 개요
            {/* 서식 그대로면 진짜 내용처럼 보인다 — 아직 안 썼다고 말해 준다 (TODO 106-B) */}
            {project.overview_blank && !editingOverview && (
              <span className="tag blank-tag" title="아래 안내 문장은 서식입니다. [수정]을 눌러 채워 주세요.">
                아직 작성 전
              </span>
            )}
            {/* 쓰다 만 개요가 데이터 폴더에 남아 있다 — [수정] 을 누르면 되살아난다 (TODO 170) */}
            {!editingOverview && hasDraft(overviewKey) && (
              <span className="draft-waiting" title="저장하지 않은 개요가 남아 있습니다 — [수정] 을 누르면 되살아납니다">
                작성 중
              </span>
            )}
            {!editingOverview && <PencilBadge people={editingNow.get(overviewKey)} />}
          </h2>
          <div className="overview-actions">
            <input
              ref={overviewFileRef}
              data-testid="overview-file"
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void attachToOverview(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
            <button
              className="attach-button"
              disabled={uploading !== null}
              onClick={() => overviewFileRef.current?.click()}
              title="효과 산출 근거 등 과제에 딸린 자료를 붙입니다 (엑셀·PPT·PDF·이미지)"
            >
              {uploading ? `올리는 중… ${uploading}` : "📎 파일 첨부"}
            </button>
            <button data-write data-owner-only
              className={showOverviewVersions ? "ghost on" : "ghost"}
              onClick={() => setShowOverviewVersions((value) => !value)}
              title="과제 개요의 이전 내용으로 되돌립니다."
            >
              이전 버전
            </button>
            <button data-write
              className="ghost"
              onClick={() => {
                if (editingOverview) {
                  // [취소] — 쓴 것이나 편집 중에 올린 첨부가 있으면 사실대로 묻고, 버리면 그 첨부도 지운다 (TODO 162 · 213 ⑤)
                  const uploaded = overviewLedger.uploaded.length;
                  if (
                    (overviewDirty || uploaded > 0) &&
                    !window.confirm(discardQuestion({ what: "개요를", uploaded }))
                  )
                    return;
                  if (uploaded > 0) void overviewLedger.rollback((id) => api.deleteAttachment(id)).then(load);
                  dropDraft(overviewKey);
                  setOverviewRestored(false);
                  setEditingOverview(false);
                  return;
                }
                void editGate.tryEdit(overviewKey, () => void startOverviewEdit());
              }}
            >
              {editingOverview ? "취소" : "수정"}
            </button>
          </div>
        </div>
        {editGate.noticeFor(overviewKey)}
        <UploadMeter meter={overviewMeter.meter} />
        {showOverviewVersions && (
          <VersionPanel
            path={`projects/${project.dir_name}/index.md`}
            onRestored={() => {
              setEditingOverview(false);
              overviewLedger.clear(); // 되돌린 개요가 그 첨부를 쓰는지 알 수 없어 지우지 않는다
              load();
            }}
          />
        )}
        {editingOverview ? (
          <>
            <EditingNow target={overviewKey} />
            <MdToolbar target={overviewAreaRef} />
            <PreviewToggle on={preview} onToggle={togglePreview} />
            <div className={preview ? "split" : "split solo"}>
              <textarea
                ref={overviewAreaRef}
                value={overviewDraft}
                onChange={(event) => setOverviewDraft(event.target.value)}
                onKeyDown={(event) => {
                  // 다른 편집기와 같이 Ctrl+S 로 저장 (TODO 162). 읽기 전용 공유에서는 403 toast 대신 아무 일도 (208)
                  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                    event.preventDefault();
                    if (!isReadonly()) void saveOverview();
                  }
                }}
                onPaste={(event) =>
                  // 다른 편집기와 같은 판 — 표는 커서 자리에, 캡처는 첨부로 (TODO 137)
                  handleEditorPaste(event, {
                    onInsert: (snippet) =>
                      setOverviewDraft((prev) => spliceAtCaret(overviewAreaRef.current, prev, snippet)),
                    onFiles: (files) => void attachToOverview(files),
                    onOffer: setPasteOffer,
                    // 섞인 붙여넣기의 그림은 그 자리에 (TODO 225)
                    onImages: (jobs, spare) =>
                      void placeImages(
                        jobs,
                        spare,
                        async (file) => {
                          const saved = await uploadAttachment(`/api/projects/${project.id}/attachments`, file, () => undefined).promise;
                          if (!saved.deduplicated) overviewLedger.addUploaded(saved.id);
                          return saved.markdown;
                        },
                        (marker, text) => setOverviewDraft((prev) => prev.replace(marker, text)),
                      ),
                  })
                }
                spellCheck={false}
              />
              {preview && (
                <div
                  className="preview markdown"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(overviewDraft, base) }}
                />
              )}
            </div>
            <PasteOfferBar
              offer={pasteOffer}
              area={overviewAreaRef.current}
              setValue={setOverviewDraft}
              onFiles={(files) => void attachToOverview(files)}
              onClose={closeOffer}
            />
            {overviewRestored && (
              <p className="hint restored">
                저장하지 않은 작성 중 내용을 복구했습니다.{" "}
                <button
                  className="ghost small"
                  onClick={() => {
                    dropDraft(overviewKey);
                    setOverviewDraft(project.body ?? "");
                    setOverviewRestored(false);
                  }}
                >
                  복구한 내용 버리기
                </button>
              </p>
            )}
            <div className="form-actions">
              <span className="hint">Ctrl+S 로도 저장됩니다</span>
              <button disabled={savingOverview} onClick={() => void saveOverview()}>
                {savingOverview ? "저장 중…" : "저장"}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* 305 — 팀원이 고친 개요의 바뀐 줄 */}
            {changeOn && change?.kind === "diff" && changed?.what === "개요 수정" && (
              <div className="edit-inline" data-testid="edit-inline-overview"><span className="edit-inline-title">바뀐 곳</span><DiffLines lines={change.lines} /></div>
            )}
            <MarkdownBody text={project.body ?? ""} base={base}
              onToggleTask={canEditProject(project.id) && !isReadonly() ? (next) =>
                api.updateProject(project.id, {
                  body: next,
                  ...(project.updated_at ? { base_updated_at: project.updated_at } : {}),
                  ...(project.body_rev ? { base_body_rev: project.body_rev } : {}),
                }).then(() => load()).catch((err: Error) => { notifyError(err.message); return load(); })
              : undefined} />
          </>
        )}
      </div>

      {/* 담당과 역할 · 회고 (TODO 237) — 업무 이력 정리의 재료. 팀원은 자기 줄만 */}
      <ContributionsCard
        project={project}
        meta={meta}
        onSaved={(saved) => setProject(saved)}
        openFor={retroFor}
        onOpened={() => setRetroFor(null)}
        celebrate={justCompleted}
      />

      {/* 보고는 팀장의 일 (TODO 233 ④) — 팀원이 담당 과제를 고칠 때도 이 칸은 읽기 전용 그대로 */}
      <div className="card reports-card readonly-zone" id="detail-reports">
        <div className="card-head">
          <h2>
            보고 이력 {reports.length}건
            {project.last_reported_at && (
              <span className="muted"> · 마지막 보고 {formatDate(project.last_reported_at)}</span>
            )}
          </h2>
          {/* 초안 만들기는 쓰기 — 읽기 전용 공유에서는 날짜 칸만 덩그러니 남지 않게 묶음째 숨긴다 (TODO 208) */}
          <div className="draft-controls" data-write>
            {/* 초안 날짜는 오늘 앞뒤 1년 (TODO 214 D5) — 달력이 먼저 흐리고, 손으로 친 값은 단추 옆에 이유 */}
            <input
              type="date"
              value={draftDate}
              min={addDays(todayIso(), -REPORT_DRAFT_DAYS)}
              max={addDays(todayIso(), REPORT_DRAFT_DAYS)}
              onChange={(event) => setDraftDate(event.target.value)}
              title="이 날짜로 보고 초안을 만듭니다. 만든 뒤에도 바꿀 수 있습니다."
              aria-invalid={reportDateProblem(draftDate) ? true : undefined}
            />
            {reportDateProblem(draftDate) && <span className="form-warn date-warn">{reportDateProblem(draftDate)}</span>}
            <button
              className="report"
              disabled={!draftDate || creatingDraft || Boolean(reportDateProblem(draftDate))}
              onClick={async () => {
                if (creatingDraft) return;
                // 열린 보고를 고치던 중이면 먼저 묻는다 (TODO 211 ④)
                if (reportGuard.current && !(await reportGuard.current())) return;
                setReportError(null);
                setCreatingDraft(true);
                try {
                  const draft = await api.createDraft(project.id, draftDate);
                  setOpenReport(draft.id);
                  load();
                } catch (err) {
                  setReportError((err as Error).message);
                } finally {
                  setCreatingDraft(false);
                }
              }}
            >
              {creatingDraft ? "만드는 중…" : "보고 초안 만들기"}
            </button>
          </div>
        </div>
        {reports.length === 0 ? (
          <p className="hint">아직 보고 이력이 없습니다. 마지막 보고 이후의 진행일지로 초안을 만들 수 있습니다.</p>
        ) : (
          <ul className="report-list">
            {reports.map((report) => (
              <li key={report.id} className={report.frozen ? "frozen" : "draft"}>
                {/* 다른 보고로 바꾸거나 닫을 때도 [닫기] 와 같이 묻는다 (TODO 211 ④) */}
                <button
                  className="report-open"
                  aria-expanded={report.id === openReport}
                  onClick={() => void switchReport(report.id === openReport ? null : report.id)}
                >
                  <span className="report-date">{report.report_date}</span>
                  {/* 초안의 본문 · 확정 보고의 지시사항 — 둘 다 같은 열쇠에 남는다 (TODO 207) */}
                  {hasDraft(`report:${report.id}`) && <span className="draft-waiting">작성 중</span>}
                  <PencilBadge people={editingNow.get(`report:${report.id}`)} />
                  {report.audience ? (
                    <span className="report-audience" title={report.audience}>{report.audience}</span>
                  ) : (
                    <span className="report-audience missing">(피보고자 미입력)</span>
                  )}
                  {report.frozen ? (
                    /* 확정 시각까지 적으면 줄이 길어지고, 정작 중요한 것은 '보고일'이다.
                       확정 시각은 마우스를 올리면 보인다. */
                    <span
                      className="report-done"
                      title={`확정 ${formatDateTime(report.frozen_at)}`}
                    >
                      보고 완료
                    </span>
                  ) : (
                    <span className="draft-tag">작성 중</span>
                  )}
                  <span className="muted">진행일지 {report.entry_count}건</span>
                </button>
                {/* 확정된 보고는 여기서도 못 지운다 — 편집기와 말이 맞아야 한다 (TODO 61).
                    비활성 단추로 두면 "지울 수 있나?" 를 한 번 생각하게 하므로 아예 세우지
                    않는다 (TODO 103-F). 지우려면 [확정 해제] 를 먼저 누르게 한다. */}
                {!report.frozen && (
                <button
                  className="ghost small danger"
                  onClick={async () => {
                    if (!window.confirm(`${report.report_date} 보고를 삭제 보관함으로 옮길까요?`)) return;
                    try {
                      await api.deleteReport(report.id);
                      setOpenReport(null);
                      load();
                    } catch (err) {
                      setReportError((err as Error).message);
                    }
                  }}
                >
                  삭제
                </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {openReport !== null && reports.some((report) => report.id === openReport) && (
        <div className="readonly-zone">
        <ReportEditorLoader
          reportId={openReport}
          dirName={project.dir_name}
          audiences={meta.audiences}
          docPath={`projects/${project.dir_name}/${
            reports.find((item) => item.id === openReport)?.rel_path ?? ""
          }`}
          onChanged={load}
          onClose={() => setOpenReport(null)}
          registerCloseGuard={registerReportGuard}
          onDeleted={() => {
            setOpenReport(null);
            // 주소에 지운 보고가 남아 있으면 새로고침했을 때 없는 문서를 열려 한다.
            // projectLink 가 온 곳(back)은 그대로 두고 report 만 뗀다.
            window.history.replaceState(window.history.state, "", projectLink(project.id));
            load();
          }}
        />
        </div>
      )}

      {/* 첨부 자료 묶음 — 정리 · 지우기는 팀장 (233). 팀원은 기록 · 개요 편집기 안에서 붙이고 뗀다 */}
      <div className="card readonly-zone" id="detail-files">
        <div className="card-head">
          <h2>
            첨부 자료 {files.items.length}건 · {formatBytes(files.total_bytes)}
            {files.orphan_count > 0 && (
              <span className="orphan-tag">본문에서 쓰지 않는 파일 {files.orphan_count}건</span>
            )}
            {files.orphan_count > 0 && (
              <button
                data-write
                className="ghost small orphan-cleanup"
                disabled={cleaning}
                title="본문 어디에서도 쓰지 않는 첨부를 삭제 보관함으로 옮깁니다. 보고 자료는 옮기지 않습니다."
                onClick={async () => {
                  if (!window.confirm(`본문에서 쓰지 않는 파일 ${files.orphan_count}건을 삭제 보관함으로 옮길까요?`)) return;
                  setCleaning(true);
                  try {
                    const result = await cleanupOrphans(project.id);
                    setCleanNote(`${result.moved}건을 보관함으로 옮겼습니다`);
                    window.setTimeout(() => setCleanNote(null), 6000);
                    load();
                  } catch (err) {
                    notifyError((err as Error).message);
                  } finally {
                    setCleaning(false);
                  }
                }}
              >
                {cleaning ? "정리 중…" : "정리"}
              </button>
            )}
            {cleanNote && (
              <span className="hint clean-note" role="status">
                {cleanNote}
              </span>
            )}
          </h2>
          <button className="ghost" onClick={() => setShowFiles((value) => !value)}>
            {showFiles ? "접기" : "펼치기"}
          </button>
        </div>
        {showFiles && (
          <AttachmentList
            attachments={files.items}
            onDelete={async (attachment) => {
              if (!window.confirm(`${attachment.orig_name} 을(를) 삭제 보관함으로 옮길까요?`)) return;
              if (!(await attempt(() => api.deleteAttachment(attachment.id)))) return;
              load();
            }}
          />
        )}
      </div>

      </div>
      <div className="detail-right">

      <div className="card-head timeline-head" id="detail-entries">
        <h2>
          진행일지 ({entries.length}건)
          {needle && <span className="muted"> · 찾은 것 {visibleEntries.length}건</span>}
          {onlyUnreported && !needle && (
            <button className="linkish small" onClick={() => setOnlyUnreported(false)}>
              · 미보고만 보는 중 — 모두 보기
            </button>
          )}
        </h2>
        <div className="timeline-actions">
          {/* 이 과제 안에서만 찾는다. 상단 검색은 전체를 훑지만, 여기서는
              "이 과제의 그 기록" 하나를 찾는 일이 더 흔하다 (TODO 68). */}
          <input
            type="search"
            className="entry-find"
            value={entryFind}
            onChange={(event) => setEntryFind(event.target.value)}
            placeholder="이 과제에서 찾기"
            aria-label="이 과제의 진행일지에서 찾기"
          />
          {collapsedCount > 0 && !needle && (
            <button className="ghost small" onClick={() => setExpandAll((value) => !value)}>
              {expandAll ? `최근 ${AUTO_OPEN}건만 보기` : `모두 펼치기 (+${collapsedCount})`}
            </button>
          )}
          {/* 쓰다 만 새 기록이 브라우저에 남아 있으면 알린다 — 전에는 편집기를 열어야 알 수 있었다 (TODO 162) */}
          {!creatingEntry && hasDraft(`entry:new-${projectId}`) && (
            <span className="draft-waiting" title="저장하지 않고 남은 기록이 있습니다 — [기록 추가] 를 누르면 되살아납니다">
              작성 중이던 기록 있음
            </span>
          )}
          {/* 317 — 다른 창에서 이 과제에 새 기록을 쓰는 중 */}
          <PencilBadge people={editingNow.get(`entry:new-${projectId}`)} label="새 기록 쓰는 중" />
          <button onClick={() => setCreatingEntry(true)}>기록 추가</button>
        </div>
      </div>

      {creatingEntry && (
        <EntryEditor
          projectId={project.id}
          knownTags={meta.tags}
          dirName={project.dir_name}
          period={{ start: project.start_date, due: project.status === "done" && project.completed_at ? project.completed_at : project.due_date }}
          initial={{ body: entrySeed ?? project.entry_template ?? "" }}
          onCancel={() => {
            // 편집기가 임시 기록 · 이번에 올린 첨부를 지운 **뒤에** 불린다 — 다시 읽어 수행 이력에서 빠지게 (TODO 213 ①)
            setCreatingEntry(false);
            setEntrySeed(null);
            setDraftEntryId(null);
            load();
            onMetaChange();
          }}
          onSaved={(entry, options) => {
            if (options.close) {
              setCreatingEntry(false);
              setEntrySeed(null);
              setDraftEntryId(null);
            } else {
              setDraftEntryId(entry.id);
            }
            load();
            onMetaChange();
          }}
        />
      )}

      <ol className="timeline">
        {visibleEntries.map((entry, index) => (
          <Fragment key={entry.id}>
            {/* 선은 **가장 최근 보고 하나만** 긋는다 (TODO 35).
                보고마다 그으면 이력이 쌓일수록 선이 늘어 정작 경계가 안 보인다.
                그 아래에서 개별 기록의 보고 여부는 각 기록의 [미보고] 딱지가 말해 준다. */}
            {entry.id === latestReportBoundary && (
              <li className="report-marker" aria-hidden="true">
                <span>여기까지 {entry.reported_on} 보고함</span>
              </li>
            )}
            {renderEntry(entry, index)}
          </Fragment>
        ))}
        {visibleEntries.length === 0 && !creatingEntry && (
          <li className="empty card">
            {needle
              ? `"${entryFind.trim()}" 이(가) 든 기록이 없습니다.`
              : "아직 기록이 없습니다. [기록 추가]로 첫 진행 내용을 남겨 보세요."}
          </li>
        )}
      </ol>

      </div>
      </div>
    </section>
  );

  function toggleEntry(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderEntry(entry: Entry, index: number) {
    return (
        editingEntryId === entry.id ? (
            <li key={entry.id}>
              <EntryEditor
                projectId={current.id}
                knownTags={meta.tags}
                dirName={current.dir_name}
                period={{ start: current.start_date, due: current.status === "done" && current.completed_at ? current.completed_at : current.due_date }}
                initial={entry}
                docPath={`projects/${current.dir_name}/${entry.rel_path}`}
                onRestored={() => {
                  setEditingEntryId(null);
                  load();
                }}
                onCancel={() => {
                  setEditingEntryId(null);
                  load();
                }}
                onSaved={(_saved, options) => {
                  if (options.close) setEditingEntryId(null);
                  load();
                  onMetaChange();
                }}
              />
            </li>
          ) : (
            <li
              key={entry.id}
              id={`entry-${entry.id}`}
              className={`card entry${isOpen(entry, index) ? "" : " collapsed"}${
                highlightEntryId === entry.id ? " highlight" : ""
              }${entry.tags.includes("상태변경") ? " status-change" : ""}${
                changeOn && change?.new_entries.some((item) => item.id === entry.id) ? " edit-new" : ""}`}
            >
              <div className="entry-head" onClick={() => toggleEntry(entry.id)}>
                <div>
                  <span className="entry-date">
                    {entry.date}
                    {entry.author && <span className="entry-author">{entry.author}</span>}
                  </span>
                  {/* 접고 펴기를 키보드로도 — 제목이 단추다 (TODO 212). 머리 아무 데나 눌러도 되는 것은 그대로 */}
                  <h3>
                    <button
                      type="button"
                      className="entry-fold"
                      aria-expanded={isOpen(entry, index)}
                      aria-controls={`entry-body-${entry.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleEntry(entry.id);
                      }}
                    >
                      {entry.title}
                    </button>
                  </h3>
                  {/* 보고 여부는 기록 자체에 붙인다 (TODO 35).
                      선만으로는 "8/25 보고 뒤에 8/20 자로 쓴 기록"을 표현할 수 없다 —
                      날짜순으로는 선 아래에 놓이는데 실제로는 미보고이기 때문이다. */}
                  {changeOn && change?.new_entries.some((item) => item.id === entry.id) && (
                    <span className="tag edit-new-tag" data-testid="edit-new-tag">새로 들어옴</span>
                  )}
                  {!entry.reported_on && (
                    <span className="tag unreported" title="아직 확정된 보고에 담기지 않았습니다.">
                      미보고
                    </span>
                  )}
                  {entry.tags.map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="entry-actions">
                  <button data-write
                    className="ghost"
                    title="이 기록의 내용을 가져와 오늘 날짜로 새 기록을 씁니다"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEntrySeed(entry.body ?? "");
                      setCreatingEntry(true);
                    }}
                  >
                    이어쓰기
                  </button>
                  {/* 고치다 만 글이 남아 있다 — [수정] 을 누르면 되살아난다 (TODO 170) */}
                  {hasDraft(`entry:${entry.id}`) && (
                    <span className="draft-waiting" title="저장하지 않은 고친 내용이 남아 있습니다 — [수정] 을 누르면 되살아납니다">
                      작성 중
                    </span>
                  )}
                  <PencilBadge people={editingNow.get(`entry:${entry.id}`)} />
                  {/* 370 (D8) — 팀장 메모(질문)는 본문 끝 인용 줄. 담당자는 답할 메모가 있으면 [답하기] */}
                  {isManager() && !isReadonly() && (
                    <button className="ghost" data-testid="entry-memo" title="이 일지에 질문 메모를 남깁니다 — 담당자의 '내 할 일' 에 답할 메모로 뜹니다"
                      onClick={async () => {
                        const text = window.prompt("팀장 메모 — 담당자에게 물을 것을 한 줄로 적어 주세요(일지 끝에 남습니다).", "");
                        if (!text) return;
                        if (await attempt(() => api.addEntryMemo(entry.id, text))) load();
                      }}>
                      메모
                    </button>
                  )}
                  {hasWaitingMemo(entry.body) && canEditProject(projectId) && !isReadonly() && (
                    <button className="ghost" data-testid="entry-memo-answer"
                      onClick={async () => {
                        const text = window.prompt("메모에 답하기 — 한 줄로 적어 주세요(일지 끝에 남습니다).", "");
                        if (!text) return;
                        if (await attempt(() => api.answerEntryMemo(entry.id, text))) load();
                      }}>
                      답하기
                    </button>
                  )}
                  {/* 팀원은 본인이 쓴 기록만 고치고 지운다 (TODO 233 ③) */}
                  <button data-write data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true} className="ghost" onClick={() => void editGate.tryEdit(`entry:${entry.id}`, () => setEditingEntryId(entry.id))}>
                    수정
                  </button>
                  <button
                    className="ghost danger"
                    data-owner-only={canEditEntry(projectId, entry.author) ? undefined : true}
                    onClick={async () => {
                      if (!window.confirm("이 기록을 삭제 보관함으로 옮길까요?\n이 기록에만 쓰인 첨부도 함께 옮기고, 되돌리면 함께 돌아옵니다.")) return;
                      if (!(await attempt(() => api.deleteEntry(entry.id)))) return;
                      load();
                    }}
                  >
                    삭제
                  </button>
                </div>
              </div>
              {editGate.noticeFor(`entry:${entry.id}`)}
              {changeOn && change?.kind === "diff" && changed?.entry === entry.id && (
                <div className="edit-inline" data-testid="edit-inline-entry"><span className="edit-inline-title">바뀐 곳</span><DiffLines lines={change.lines} /></div>
              )}
              {isOpen(entry, index) && (
                <div id={`entry-body-${entry.id}`}>
                  <MarkdownBody text={entry.body ?? ""} base={entryBase}
                    onToggleTask={canEditEntry(projectId, entry.author) && !isReadonly() ? (next) =>
                      api.updateEntry(entry.id, { body: next, ...(entry.updated_at ? { base_updated_at: entry.updated_at } : {}) })
                        .then(() => load()).catch((err: Error) => { notifyError(err.message); return load(); })
                    : undefined} />
                </div>
              )}
              {isOpen(entry, index) && (filesByEntry.get(entry.id) ?? []).length > 0 && (
                <div className="entry-files">
                  <span className="muted">첨부</span>
                  {(filesByEntry.get(entry.id) ?? []).map((file) => (
                    <a key={file.id} href={file.url} target="_blank" rel="noreferrer" className="file-chip">
                      {file.is_image ? "🖼" : "📄"} {file.orig_name}
                      <span className="muted">{formatBytes(file.size_bytes)}</span>
                    </a>
                  ))}
                </div>
              )}
            </li>
          )
    );
  }
}


function ReportEditorLoader({
  reportId,
  dirName,
  audiences,
  onChanged,
  onClose,
  onDeleted,
  docPath,
  registerCloseGuard,
}: {
  reportId: number;
  dirName?: string;
  audiences: string[];
  onChanged: () => void;
  onClose: () => void;
  onDeleted: () => void;
  docPath?: string;
  registerCloseGuard?: (guard: (() => Promise<boolean>) | null) => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);

  // 못 읽으면 말한다 (TODO 209 ②) — 전에는 삼켜서 보고를 눌러도 아무 일도 안 일어났다.
  // 처음 열 때는 그 자리에 사유와 [다시 시도], 열린 뒤 다시 읽다 실패하면 알림만(편집 중인 글은 그대로).
  const reload = useCallback(() => {
    setError(null);
    api
      .getReport(reportId)
      .then((row) => {
        shown.current = true;
        setReport(row);
      })
      .catch((err: Error) => {
        if (shown.current) notifyError(err.message);
        else setError(err.message);
      });
  }, [reportId]);

  useEffect(reload, [reload]);

  if (!report) return error ? <LoadError message={`보고를 열지 못했습니다 — ${error}`} onRetry={reload} /> : null;
  return (
    <ReportEditor
      // 보고마다 새로 세운다 — 앞 보고의 장부 · 저장 표시가 다음 보고로 새지 않게 (TODO 213)
      key={report.id}
      registerCloseGuard={registerCloseGuard}
      report={report}
      dirName={dirName}
      audiences={audiences}
      onChanged={() => {
        reload();
        onChanged();
      }}
      onClose={onClose}
      onDeleted={onDeleted}
      docPath={docPath}
    />
  );
}

/**
 * 본문에서 쓰지 않는 첨부를 보관함으로 (TODO 204 · 197). api.ts 에 아직 없어 같은 규칙(오류 문구 · 연결 실패)으로 여기서 부른다.
 * 404 — 없는 과제, 423 — 다른 프로그램이 파일을 쓰는 중. 보고 자료는 서버가 옮기지 않는다.
 */
async function cleanupOrphans(projectId: string): Promise<{ moved: number; names: string[] }> {
  let response: Response;
  try {
    response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/attachments/cleanup`, { method: "POST" });
  } catch {
    throw new Error(OFFLINE_MESSAGE);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(errorText(response.status, body));
  }
  return (await response.json()) as { moved: number; names: string[] };
}

/** 마크다운 본문 — 변환은 글이 바뀔 때만 (TODO 212). 개요를 치거나 이 과제에서 찾을 때 기록 100건을 매번 다시 바꾸지 않게. */
const MarkdownBody = memo(function MarkdownBody({ text, base, onToggleTask }: { text: string; base?: string; onToggleTask?: (next: string) => Promise<unknown> }) {
  const tasks = Boolean(onToggleTask);
  // 325 — 저장하고 다시 읽는 동안은 다른 체크박스를 받지 않는다. 받으면 아직 옛 글로 계산해 앞의 체크를 되돌리거나
  // 옛 수정 시각을 보내 내 저장에 내가 걸렸다(빠르게 두 번 누를 때)
  const busy = useRef(false);
  const html = useMemo(() => renderMarkdown(text, base, { tasks }), [text, base, tasks]);
  // 321 2단계 — 읽기 화면에서 할 일 체크박스를 누르면 그 줄의 [ ] ↔ [x] 한 글자만 바꿔 저장(부르는 쪽이)
  return (
    <div className="markdown" dangerouslySetInnerHTML={{ __html: html }}
      onClick={onToggleTask ? (event) => {
        const box = (event.target as HTMLElement).closest("input.task-box") as HTMLInputElement | null;
        if (!box) return;
        if (busy.current) { event.preventDefault(); return; }
        const next = toggleTask(text, Number(box.dataset.taskLine));
        if (next === null) { event.preventDefault(); return; }
        busy.current = true;
        void onToggleTask(next).finally(() => { busy.current = false; });
      } : undefined} />
  );
});

/** 단계 칸 머리의 연도 — 그 단계 과제들의 시작 ~ 끝 연도 (TODO 176) */
function stageYears(items: { start_date?: string | null; end_date?: string | null; missing?: boolean }[]): string {
  const years = items
    .filter((item) => !item.missing)
    .flatMap((item) => [item.start_date, item.end_date])
    .filter((text): text is string => Boolean(text && /^\d{4}/.test(text)))
    .map((text) => Number(text.slice(0, 4)));
  if (years.length === 0) return "";
  const first = Math.min(...years);
  const last = Math.max(...years);
  return first === last ? String(first) : `${first}~${String(last).slice(2)}`;
}

/** 340 — 머리 숫자를 누르면 그 부분으로(주소는 #/… 라 링크 대신 굴린다). 머리가 고정이라 그만큼 띄운다 */
function jumpTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const header = document.querySelector(".app-header") as HTMLElement | null;
  const top = target.getBoundingClientRect().top + window.scrollY - (header?.offsetHeight ?? 0) - 12;
  window.scrollTo({ top, behavior: "smooth" });
}

/** 370 — 일지 본문의 메모 · 답 줄 중 마지막이 메모면 답할 것이 남았다(서버 entry_memos.waiting 과 같은 규칙) */
export function hasWaitingMemo(body: string | null | undefined): boolean {
  const marks = (body ?? "").split("\n").map((line) => line.trim())
    .filter((line) => line.startsWith("> 💬 **팀장 메모**") || line.startsWith("> ↳ **답**"));
  return marks.length > 0 && marks[marks.length - 1].startsWith("> 💬");
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { filesBase } from "../markdown";
import { BACK_PARAM, currentLocation, projectLink, queryOf, setPageTitle } from "../nav";
import { attempt, useNotifyError } from "../notify";
import { canEditProject, getMe, isFamily, isMember, syncMyProject } from "../me";
import { isReadonly } from "../readonly";
import { dropDraft, loadDraft, useDrafts, useDraftKeeper, useEditLedger, useUnsaved } from "../unsaved";
import { useEditGate, usePresenceList } from "../presence";
import type { EditDiff, Entry, Meta, OpenTask, Project, Report } from "../types";
import type { Attachment } from "../upload";
import { uploadAttachment } from "../upload";
import { type PasteOffer, spliceAtCaret } from "../table";
import { daysUntil, dueLabel, keepInView, scrollEditorIntoView, todayIso } from "../util";
import { myName } from "./ContributionsCard";
import { diffQuery } from "./EditChanges";
import type { ChangeMark } from "./EditChanges";
import { usePreview } from "./PreviewToggle";
import { usePrinting } from "../usePrinting";
import { useUploadMeter } from "./RunningLine";

import type { Project as ProjectRow } from "../types";

/** 376 — 다시 읽을 몫. 일의 머리는 늘 함께 읽는다 */
type LoadPart = "project" | "entries" | "files" | "reports";

export interface Props {
  projectId: string;
  meta: Meta;
  onMetaChange: () => void;
  /** 함께 돌아볼 일 화면에서 초안을 만들고 넘어온 경우 그 정리를 바로 연다. */
  openReportId?: number;
  /** 검색 결과에서 넘어온 경우 그 진행일지로 이동해 잠깐 강조한다. */
  openEntryId?: number;
  /** 가정용 TODO 112 — 그 일지의 어느 메모에 화면을 맞출지: 사람 이름 · "open"(답이 없는 메모) · "mine"(내 메모) */
  openMemo?: string | null;
  /** 어느 화면에서 들어왔는지 (nav.ts). 뒤로 가기가 그리로 돌아간다. */
  back?: string | null;
  /** 일 복제 직후처럼 정보 수정 칸을 열어 둔 채 들어온다 (TODO 109). */
  edit?: boolean;
  /** 홈의 "작성 중이던 글" 에서 왔다 — 그 편집기를 열어 둔다 (TODO 170): entry-new · entry-<번호> · overview */
  openDraft?: string | null;
  /** 홈 "구성원이 고친 것" 에서 왔다 — 바뀐 곳을 표시한다 (TODO 305) */
  changed?: ChangeMark;
}

/**
 * 381 — 일 화면의 상태 · 불러오기 · 저장 동작(예전 ProjectDetail 본체의 앞부분). 화면 조각들은 `DetailView` 하나를 받아 쓴다.
 * 동작은 그대로 — 코드만 옮겼다.
 */
export function useProjectDetail({ projectId, meta, onMetaChange, openReportId, openEntryId, openMemo, back, edit, openDraft, changed }: Props) {
  const [project, setProject] = useState<Project | null>(null);
  const printing = usePrinting();   // 가정용 TODO 36 — 인쇄하는 동안 접어 둔 기록을 펼친다
  // 305 — 구성원이 고친 곳. [표시 끄기] 까지 남긴다(바뀐 줄을 읽을 시간). 도착하면 그 자리로 내려가 잠깐 반짝
  const [change, setChange] = useState<EditDiff | null>(null);
  const [changeOn, setChangeOn] = useState(Boolean(changed));
  const [showBefore, setShowBefore] = useState(false);
  useEffect(() => {
    if (!changed) return;
    let live = true;
    api.editDiff(diffQuery(projectId, changed)).then((diff) => live && setChange(diff)).catch(() => live && setChange(null));
    return () => { live = false; };
  }, [projectId, changed]);
  // 구성원 PC 에서 연 **맡은 일** (TODO 233) — 이 화면에서만 읽기 전용을 풀고, 대표만 하는 단추([data-owner-only])와
  // 정리 · 첨부 칸(.readonly-zone)은 그대로 숨긴다. 숨기는 것은 편의 — 막는 것은 서버다(permissions.py)
  const memberEdit = isMember() && project !== null && canEditProject(project.id);
  // 가정용 TODO 81 — 숨김 표시는 **그리기 전에**(useLayoutEffect). 그린 뒤에 붙이면(useEffect) 단추가 한 번 보였다 사라졌다
  useLayoutEffect(() => {
    if (!memberEdit) return;
    document.body.classList.remove("readonly");
    document.body.classList.add("member-editing");
    return () => {
      document.body.classList.add("readonly");
      document.body.classList.remove("member-editing");
    };
  }, [memberEdit]);
  // 가정용 TODO 38 — 구성원이 연 **남이 담당인 일**: 일(개요 · 상태 · 정리 · 일의 첨부)의 쓰기 단추를 숨긴다(body.family-other).
  // 진행일지 쪽은 그대로다 — 새 일지 · 메모 · 할 일 체크는 어느 일에나 한다. 숨기는 것은 편의 — 막는 것은 서버다(permissions.family_check)
  const familyOther = isFamily() && project !== null && !(project.owners ?? []).includes(getMe().name);
  if (project !== null) syncMyProject(project.id, project.owners);
  useLayoutEffect(() => {   // 가정용 TODO 81 — 위와 같다: 남이 담당인 일의 쓰기 단추가 잠깐 보였다 사라지지 않게
    if (!familyOther) return;
    document.body.classList.add("family-other");
    return () => document.body.classList.remove("family-other");
  }, [familyOther]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [editingProject, setEditingProject] = useState(Boolean(edit));
  // 완료로 바꾼 직후 회고 양식을 열 사람 (TODO 237 A3) — 담당인 "나" 일 때만
  const [retroFor, setRetroFor] = useState<string | null>(null);
  // 방금 완료로 바꿨다 — 마친 일 띠를 강조 (TODO 244 A4)
  const [justCompleted, setJustCompleted] = useState(false);
  const [editingOverview, setEditingOverview] = useState(false);
  // 가정용 TODO 81 — "작성 중이던 개요" 로 왔다: 남은 글을 받는 동안(잠깐) 읽는 글을 보였다 편집기로 바꾸지 않는다
  const [openingOverview, setOpeningOverview] = useState(openDraft === "overview");
  const [showOverviewVersions, setShowOverviewVersions] = useState(false);
  const [preview, togglePreview] = usePreview();
  const overviewRef = useRef<HTMLDivElement>(null);
  // 개요에 직접 붙이는 첨부 — 예산 산출 근거(엑셀·PPT)를 위한 자리다.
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
  // [이 일로 새 일] 의 미리 채운 값 (TODO 173) — 있으면 새 일 칸이 열려 있다. 아직 아무것도 만들지 않았다.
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
  // 정리 초안을 만들 때 쓸 날짜. 기본값은 다음 정리 예정일(주간 기준 화요일)이고
  // 그대로 두면 지금까지와 같지만, 여기서 바꿔 만들 수 있다.
  const [draftDate, setDraftDate] = useState("");
  const setReportError = useNotifyError(); // 351
  // [정리 초안 만들기] 요청 중 — 두 번 누르면 초안이 둘 생겼다 (TODO 209 ④)
  const [creatingDraft, setCreatingDraft] = useState(false);
  // 열린 정리 편집기에 "닫아도 되나" 를 묻는 길 — 다른 정리를 누르거나 새 초안을 만들 때 (TODO 211 ④ · 213 ⑥)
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
  // 359 (C11) — 인쇄(Ctrl+P)할 때 접힌 일지까지 펼쳐 찍는 일은 usePrinting 이 맡는다(가정용 TODO 36 — 전에는 expandAll 을
  // 켰다 되돌렸는데, 인쇄 사건이 두 번 겹치면 "원래 값"을 잃고 펼친 채로 남았다)
  // 345 — 이 일의 남은 할 일(개요 · 일지의 ☐). 일지 · 개요가 바뀌면 다시 센다
  const [openTasks, setOpenTasks] = useState<OpenTask[]>([]);
  const [showTasks, setShowTasks] = useState(false);
  const [entryFind, setEntryFind] = useState("");
  // 요약 바의 [미정리 N건] 을 누르면 미정리 기록만 남는다 (TODO 106-D).
  const [onlyUnreported, setOnlyUnreported] = useState(false);
  const [highlightEntryId, setHighlightEntryId] = useState<number | null>(null);

  // 376 (E1) — 무엇이 바뀌었는지 알면 그것만 다시 읽는다. 예전에는 일지 하나를 고쳐도 일 · 일지 전부(본문 포함) · 첨부 · 정리
  // 넷을 통째로 다시 받았다. 일의 머리(건수 · 날짜)는 늘 함께 — 가볍고, 다른 셋의 결과가 거기 모인다. 모르면 넷 다.
  const load = useCallback((parts: LoadPart[] = ["project", "entries", "files", "reports"]) =>
    Promise.all([
      api.getProject(projectId),
      parts.includes("entries") ? api.listEntries(projectId) : Promise.resolve(null),
      parts.includes("files") ? api.projectAttachments(projectId) : Promise.resolve(null),
      parts.includes("reports") ? api.listReports(projectId) : Promise.resolve(null),
    ])
      .then(([loadedProject, loadedEntries, loadedFiles, loadedReports]) => {
        setError(null);
        setProject(loadedProject);
        if (loadedEntries) setEntries(loadedEntries);
        if (loadedFiles) setFiles(loadedFiles);
        if (loadedReports) setReports(loadedReports);
      })
      .catch((err: Error) => setError(err.message)),
  [projectId]);

  useEffect(() => { void load(); }, [load]);
  useLayoutEffect(() => setOpenReport(openReportId ?? null), [openReportId]);
  // 정리를 열고 닫고 바꾸면 주소의 `?report=` 도 맞춘다 (TODO 210 ⑥) — 전에는 닫아도 남아 F5 하면 닫은 정리가 다시 열렸다.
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
  // 홈 "회고를 적을 일" 에서 왔으면(`?retro=me`) 내 줄의 양식을 열어 둔다 (TODO 237) — 일마다 한 번
  const retroOpened = useRef<string | null>(null);
  useLayoutEffect(() => {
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

  // 개요 편집 — 떠날 때 묻고, 쓰던 글은 임시 보관한다 (TODO 162)
  const overviewKey = `overview:${projectId}`;
  const overviewOriginal = project?.body ?? "";
  const overviewDirty = editingOverview && overviewDraft !== overviewOriginal;
  // 편집 중에 올린 첨부가 있어도 묻는다. 떠날 때는 지우지 않는다 — 임시 보관이 그 첨부를 가리킨다 (TODO 213 의 남는 것)
  const overviewEdited = overviewDirty || (editingOverview && !overviewLedger.empty);   // 가정용 TODO 82 (기업용 525) — [저장] 을 켤 때
  useUnsaved(overviewKey, overviewEdited);
  useDraftKeeper(editingOverview ? overviewKey : null, overviewDraft, overviewDraft === overviewOriginal);
  // 317 — 이 일의 글을 지금 다른 창에서 고치는 사람(15초마다)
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
    setOpeningOverview(false);
  }

  // 홈의 "작성 중이던 글" 에서 왔으면 그 편집기를 연다 — 일을 처음 읽었을 때 한 번만
  const draftOpened = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!project || !openDraft || draftOpened.current === `${projectId}:${openDraft}`) return;
    draftOpened.current = `${projectId}:${openDraft}`;
    if (openDraft === "entry-new") setCreatingEntry(true);
    else if (openDraft === "overview") { setOpeningOverview(true); void startOverviewEdit(); }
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
    if (!project || savingOverview || !overviewEdited) return;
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
  // 다른 일로 옮겨 오면 같은 부품이 그대로 쓰이므로 첫 상태만으로는 안 열린다 (TODO 109).
  // 앞 일에서 열어 둔 판(새 일 칸 · 접수로 되돌리기)은 닫는다 — 다른 일의 것이다 (TODO 173).
  useLayoutEffect(() => {
    if (edit) setEditingProject(true);
    setCloneDraft(null);
  }, [projectId, edit]);

  // 다음 정리 예정일을 기본값으로 채워 둔다 (서버가 주간 주기로 계산한다).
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

  // 가정용 TODO 76 — 주소의 일지가 이 일에 없다. 다른 일로 옮겼으면 그 일로 바로 잇고(옛 소식 · 옛 링크), 지웠으면 안내 한 줄
  const [missingEntry, setMissingEntry] = useState(false);
  const shownEntry = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!openEntryId || !project || project.id !== projectId) return;
    if (entries.some((entry) => entry.id === openEntryId)) {
      setMissingEntry(false);
      if (shownEntry.current !== openEntryId) {
        shownEntry.current = openEntryId;
        setEntryFind("");          // 찾기 · "정리 전인 기록만" 이 그 일지를 가리지 않게(처음 한 번만)
        setOnlyUnreported(false);
      }
      return;
    }
    let stop = false;
    api.entryPlace(openEntryId)
      .then((found) => {
        if (stop) return;
        if (found.id && found.project_id && found.project_id !== projectId) window.location.replace(projectLink(found.project_id, { entry: found.id }));
        else setMissingEntry(true);
      })
      .catch(() => { if (!stop) setMissingEntry(true); });
    // 안내가 화면 밖(휴대폰은 탭 아래)이면 그리로 — 눌러서 온 사람이 "아무 일도 안 일어났다" 고 느끼지 않게
    const show = window.setTimeout(() => document.querySelector("[data-testid=entry-missing]")?.scrollIntoView({ behavior: "smooth", block: "center" }), 600);
    return () => { stop = true; window.clearTimeout(show); };
  }, [openEntryId, project?.id, projectId, entries]); // eslint-disable-line react-hooks/exhaustive-deps

  // 검색 결과에서 넘어왔다면 그 기록을 펼치고 화면에 보이게 한다.
  useLayoutEffect(() => {
    if (!openEntryId || !entries.some((entry) => entry.id === openEntryId)) return;
    setExpandedIds((prev) => new Set(prev).add(openEntryId));
    setHighlightEntryId(openEntryId);
    // 가정용 TODO 112 — 어디에 맞출까. 메모 소식 · 답할 메모 · 메모 알림으로 왔으면 **그 메모 줄**에. 전에는 늘 일지의 가운데를 화면 가운데에
    // 두어, 본문이 긴 일지는 글 중간이 보이고 맨 아래의 메모는 화면 밖에 남았다(사용자 확인 2026-12-30).
    // 메모가 아니면: 화면보다 긴 일지는 **머리**부터, 짧은 일지는 가운데에
    const aim = (): { el: HTMLElement; memo: boolean } | null => {
      const row = document.getElementById(`entry-${openEntryId}`);
      if (!row) return null;
      if (openMemo) {
        const lines = [...row.querySelectorAll<HTMLElement>(".memo-line[data-memo-by]")];
        const pick = openMemo === "open" ? row.querySelector<HTMLElement>(".memo-group.open .memo-line")
          : lines.filter((line) => line.dataset.memoBy === (openMemo === "mine" ? getMe().name : openMemo)).pop();
        const found = pick ?? lines[lines.length - 1];
        if (found) return { el: found, memo: true };
      }
      return { el: row, memo: false };
    };
    let marked: HTMLElement | null = null;
    const show = (again: boolean) => {
      const target = aim();
      if (!target) return;
      const box = target.el.getBoundingClientRect();
      if (again && box.top >= 80 && box.bottom <= window.innerHeight - 80) return;   // 이미 잘 보인다 — 두 번 움직이지 않는다
      target.el.scrollIntoView({ behavior: "smooth", block: target.memo || box.height < window.innerHeight * 0.7 ? "center" : "start" });
      if (target.memo && !again) { marked = target.el; marked.classList.add("memo-focus"); }
    };
    const timer = window.setTimeout(() => show(false), 100);
    const settle = window.setTimeout(() => show(true), 900);   // 사진이 늦게 자리를 잡아 밀렸으면 한 번 더
    const clear = window.setTimeout(() => { setHighlightEntryId(null); marked?.classList.remove("memo-focus"); }, 2600);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settle);
      window.clearTimeout(clear);
      marked?.classList.remove("memo-focus");
    };
  }, [openEntryId, openMemo, entries.length]);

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
  // 방금 고치던 자리로 데려다 놓는다. (가정용 TODO 92 — 그리기 전에 곧바로. 긴 기록도 머리부터 보이게)
  useLayoutEffect(() => {
    if (editingEntryId !== null) {
      lastEditedEntry.current = editingEntryId;
      return;
    }
    const entryId = lastEditedEntry.current;
    if (entryId === null) return;
    lastEditedEntry.current = null;
    keepInView(document.getElementById(`entry-${entryId}`));
  }, [editingEntryId]);

  // 가정용 TODO 120 — 일지 목록에서 고른 일지로: 접혀 있으면 펼치고, 머리가 화면 위쪽에 오게 옮기고, 잠깐 짚어 준다.
  // 주소는 바꾸지 않는다(목록을 여러 번 눌러도 [뒤로] 가 한 번에 이 일을 벗어난다).
  const jumpTimers = useRef<number[]>([]);
  function jumpToEntry(id: number) {
    jumpTimers.current.forEach((timer) => window.clearTimeout(timer));
    setExpandedIds((prev) => new Set(prev).add(id));
    setHighlightEntryId(id);
    const show = () => document.getElementById(`entry-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    jumpTimers.current = [
      window.setTimeout(show, 60),
      window.setTimeout(() => { const top = document.getElementById(`entry-${id}`)?.getBoundingClientRect().top ?? 0; if (top < 0 || top > window.innerHeight * 0.5) show(); }, 900),   // 사진이 늦게 자리를 잡아 밀렸으면 한 번 더
      window.setTimeout(() => setHighlightEntryId((now) => (now === id ? null : now)), 2600),
    ];
  }

  return {
    jumpToEntry,
    overviewEdited, openingOverview, missingEntry, setMissingEntry, printing, projectId, meta, onMetaChange, openReportId, openEntryId, back, edit, openDraft, changed, project, setProject, change, setChange, changeOn, setChangeOn, showBefore, setShowBefore, memberEdit, entries, setEntries, editingProject, setEditingProject, retroFor, setRetroFor, justCompleted, setJustCompleted, editingOverview, setEditingOverview, showOverviewVersions, setShowOverviewVersions, preview, togglePreview, overviewRef, overviewFileRef, uploading, setUploading, overviewMeter, setUploadError, overviewDraft, setOverviewDraft, savingOverview, setSavingOverview, overviewRestored, setOverviewRestored, overviewLedger, overviewAreaRef, pasteOffer, setPasteOffer, closeOffer, creatingEntry, setCreatingEntry, entrySeed, setEntrySeed, draftEntryId, setDraftEntryId, editingEntryId, setEditingEntryId, lastEditedEntry, cloneDraft, setCloneDraft, error, setError, files, setFiles, showFiles, setShowFiles, cleaning, setCleaning, cleanNote, setCleanNote, reports, setReports, openReport, setOpenReport, draftDate, setDraftDate, setReportError, creatingDraft, setCreatingDraft, reportGuard, registerReportGuard, switchReport, expandedIds, setExpandedIds, expandAll, setExpandAll, openTasks, setOpenTasks, showTasks, setShowTasks, entryFind, setEntryFind, onlyUnreported, setOnlyUnreported, highlightEntryId, setHighlightEntryId, load, retroOpened, overviewKey, overviewOriginal, overviewDirty, editingNow, editGate, overviewBase, overviewRev, startOverviewEdit, draftOpened, saveOverview, attachToOverview,
  };
}

export type DetailState = ReturnType<typeof useProjectDetail>;

/** 381 — 불러온 뒤에 셈하는 값(일이 있을 때만). 예전 본체의 return 바로 앞 */
export function deriveView(d: DetailState, project: ProjectRow) {
  const {
    entries, editingOverview, creatingEntry, draftEntryId, editingEntryId, files, openReport, reports, expandedIds, expandAll, entryFind, onlyUnreported, printing,
  } = d;

  const due = dueLabel(project.due_date, project.status);
  // 개요(index.md)는 일 폴더 바로 아래에 있어 첨부 링크가 assets/… 이고,
  // 진행일지는 logs/ 안에 있어 ../assets/… 이다. 기준 경로가 서로 다르다.
  // renderEntry 는 아래에 선언된 함수라 project 가 null 이 아님을 스스로 알지 못한다.
  // 여기서 좁혀진 값을 붙잡아 넘긴다.
  const current = project;
  const base = filesBase(project.dir_name);
  const entryBase = filesBase(project.dir_name, "logs");
  // 편집기를 연 동안에는 2단을 잠시 1단으로 돌려 전체 폭을 쓴다.
  // 395 — 정리는 **쓰는 초안**만 넓게(편집 칸 + 미리보기). 확정된 정리 · 읽기 전용은 읽기라 2단 그대로 — 왼쪽 단 안에 펼치고
  // 오른쪽 진행일지와 나란히 본다(전에는 확정 정리도 가로 전체로 늘어져 읽기 어려웠다)
  const openReportRow = openReport !== null ? reports.find((report) => report.id === openReport) : undefined;
  const writingReport = openReportRow !== undefined && !openReportRow.frozen && !isReadonly() && canEditProject(project.id);
  // 가정용 TODO 14 (기업용 419) — 정리 카드가 오른쪽 단으로 옮겨 가 정리 초안 쓰기도 "right"(넓게 · 그 단이 먼저)
  const editingSide: "left" | "right" | null =
    creatingEntry || editingEntryId !== null || writingReport
      ? "right"
      : editingOverview
        ? "left"
        : null;
  // 마지막 정리로부터 며칠 지났는지 (요약 바에 표시)
  const sinceLastReport = project.last_reported_at
    ? Math.max(0, -(daysUntil(project.last_reported_at) ?? 0))
    : null;
  const kept = entries.filter((entry) => entry.id !== draftEntryId);
  // 이 일 안에서만 찾는다. 접힌 기록은 화면에 글자 자체가 없어 브라우저 찾기로도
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
  // 가장 최근 확정 정리에 담긴 기록 중 목록에서 맨 위에 오는 것 — 그 위에 선을 긋는다.
  const latestReportBoundary = project.last_reported_at
    ? visibleEntries.find((entry) => entry.reported_on === project.last_reported_at)?.id ?? null
    : null;

  const AUTO_OPEN = 5;
  const isOpen = (entry: Entry, index: number) =>
    // 찾는 중이면 걸린 기록을 모두 펼친다 — 접힌 채로는 왜 걸렸는지 알 수 없다.
    // 가정용 TODO 36 — 인쇄할 때는 접어 둔 옛 기록까지 다 펼쳐 찍는다
    Boolean(needle) || expandAll || printing || index < AUTO_OPEN || expandedIds.has(entry.id);
  const collapsedCount = Math.max(0, visibleEntries.length - AUTO_OPEN);
  // 기록마다 붙은 첨부를 타임라인에서 바로 확인할 수 있게 묶어 둔다.
  const filesByEntry = new Map<number, Attachment[]>();
  for (const file of files.items) {
    if (file.entry_id === null) continue;
    const list = filesByEntry.get(file.entry_id) ?? [];
    list.push(file);
    filesByEntry.set(file.entry_id, list);
  }

  return { ...d, project, due, current, base, entryBase, editingSide, sinceLastReport, kept, needle, matches, visibleEntries, latestReportBoundary, AUTO_OPEN, isOpen, collapsedCount, filesByEntry };
}

export type DetailView = ReturnType<typeof deriveView>;

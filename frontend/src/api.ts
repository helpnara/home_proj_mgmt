import type { PresenceHolder, PresencePerson, EditDiff, ModeStatus, UpdateStatus, UpdateCheck, UpdateJob, RestoreJob, RunningTask, Roadmap, AppSettings, BackupStatus, BackupCheck, AutostartStatus, Dashboard, Home, MonthGrid, DocumentVersion, Entry, ErrorEntry, LinkFixReport, Meta, OpenDraft, Project, RenumberPlan, Report, ReportCandidate, ReportDiff, ReportHistoryItem, SearchResults, SpreadsheetPreview, Person, ProjectTypeRow, TrashItem, YearFix, FolderListing, BackupJob, BackupEstimate, OpenTask, MemberRequestItem, RestoreProjectItem, LoginAnswer, SecondStatus } from "./types";
import type { Attachment } from "./upload";
import type { PushState } from "./types";
import type { RepeatTidyItem, Contribution, EditItem, Health, LoginEvent, Me, MyWork, RestoreResult, RetroDue, SetupPerson, SetupState, Visitor } from "./types";
import { notifyError, notifyInfo } from "./notify";
import { seedPhotoSizes } from "./photos";
import { isManager } from "./me";

/**
 * 앞선 일 고르기용 가벼운 목록 (TODO 212) — 일 폼이 열릴 때마다 전체 일(200+ 줄, 모든 칸)를 받던 것을
 * **창마다 한 번** 받아 번호 · 제목만 들고 있는다. 일을 만들거나 · 고치거나 · 지우거나 · 번호를 바꾸면 비운다.
 */
let projectOptionsCache: Promise<{ id: string; title: string }[]> | null = null;

export const hasProjectOptions = () => projectOptionsCache !== null;

export function forgetProjectOptions(): void {
  projectOptionsCache = null;
}

/** 쓰기 요청이 끝나면 목록 기억을 비운다 — 실패해도(일부만 바뀌었을 수 있다) */
function invalidating<T>(work: Promise<T>): Promise<T> {
  return work.finally(forgetProjectOptions);
}

/** 서버에 닿지 못했을 때 (TODO 165) — 브라우저의 영어 `Failed to fetch` 대신 */
export const OFFLINE_MESSAGE =
  "프로그램에 연결하지 못했습니다 — 느린 가족 창(run.bat)이 켜져 있는지 확인하세요.";

/**
 * 서버가 돌려준 실패를 사람이 읽을 한 줄로 (TODO 165).
 *
 * 사유는 대개 글이지만 입력 검사(422)는 **목록**으로 온다 — 그대로 `new Error` 에 넣으면 `[object Object]`
 * 가 됐다(140 의 병합 칸). 글이 아닌 500 은 `Internal Server Error` 대신 오류 기록 자리를 알려 준다.
 */
export function errorText(status: number, body: unknown): string {
  // 서버가 사람 말로 한 줄 정리해 주면 그것이 먼저 (TODO 205) — 422 의 `message` 는 "예산: 숫자로 적어 주세요" 처럼 항목 이름이 든다
  const message = (body as { message?: unknown } | null)?.message;
  if (typeof message === "string" && message.trim()) return message;
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    // 사유 목록의 msg 도 이제 한국어다 — 한글이 든 것만 이어 쓴다(영어 기본 문구 "Field required" 같은 것은
    // 아래의 "항목: …" 안내가 낫다)
    const messages = [
      ...new Set(
        detail
          .map((item) => (typeof item?.msg === "string" ? item.msg.trim() : ""))
          .filter((text): text is string => /[가-힣]/.test(text)),
      ),
    ];
    if (messages.length > 0) return messages.join(" · ");
    const fields = detail
      .map((item) => (Array.isArray(item?.loc) ? item.loc[item.loc.length - 1] : null))
      .filter((field): field is string => typeof field === "string" && field !== "body");
    const unique = [...new Set(fields)];
    return `입력값을 서버가 받지 못했습니다${unique.length ? ` (항목: ${unique.join(", ")})` : ""}.`;
  }
  if (status >= 500) return "서버에서 오류가 났습니다 — 설정 › 최근 오류에 남았습니다.";
  if (status === 404) return "찾을 수 없습니다 — 지워졌거나 번호가 바뀌었을 수 있습니다.";
  return `요청에 실패했습니다 (${status}).`;
}

/** 333 — 권한이 없어 받지 못한 것인가(그런 카드는 지금처럼 조용히 숨긴다) */
export function isForbidden(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 403;
}

/** 450 D — 읽기(GET)는 이만큼 기다리고 그만둔다. 데이터 폴더(네트워크 드라이브)가 멎어도 "불러오는 중" 이 끝없이 남지 않게.
 *  저장은 제한하지 않는다 — 서버는 이미 받아 쓰는 중일 수 있어, 그만두고 다시 보내면 두 번 들어간다(서버가 30초 뒤 503 으로 끝낸다). */
export const READ_TIMEOUT_MS = 60_000;
export const TIMEOUT_MESSAGE = "서버가 1분 넘게 답하지 않습니다 — 서버 PC 와 데이터 폴더(네트워크 드라이브)가 켜져 있는지 확인해 주세요.";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  const reading = !init?.method || init.method === "GET";
  const stop = reading && !init?.signal ? new AbortController() : null;
  const timer = stop ? window.setTimeout(() => stop.abort(), (window as { __readTimeoutMs?: number }).__readTimeoutMs ?? READ_TIMEOUT_MS) : 0;
  try {
    response = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...init,
      ...(stop ? { signal: stop.signal } : {}),
    });
  } catch {
    throw new Error(stop?.signal.aborted ? TIMEOUT_MESSAGE : OFFLINE_MESSAGE);
  } finally {
    if (timer) window.clearTimeout(timer);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    // 302 — 서버 PC 가 새 판을 적용하는 중(run.py 의 진행 창구가 답함) — 화면에 덮개를 띄우고 끝나면 저절로 새로 연다
    if (response.status === 503 && (response.headers.get("x-update") === "applying" || String(body?.detail ?? "").includes("업데이트를 적용하는 중"))) {
      window.dispatchEvent(new Event("server-updating"));
    }
    // 가정용 TODO 5 — 로그인이 풀렸다(비밀번호가 바뀜 · 떠난 날) — 화면이 로그인 창을 띄운다
    if (response.status === 401 && body?.login) window.dispatchEvent(new Event("login-required"));
    const error = new Error(errorText(response.status, body)) as Error & { status?: number };
    error.status = response.status;   // 333 — 권한(403)으로 숨기는 카드와 못 불러온 카드를 가린다
    throw error;
  }
  // 354 — 지우기가 삭제 보관함으로 옮겼으면 [되돌리기] 알림(보관함을 다룰 수 있는 대표 · 관리자만)
  const trashed = response.headers.get("x-trash-name");
  if (trashed && isManager()) offerUndo(decodeURIComponent(trashed));
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

function offerUndo(name: string): void {
  notifyInfo("삭제 보관함으로 옮겼습니다.", {
    label: "되돌리기",
    run: async () => {
      try {
        await request(`/api/trash/${encodeURIComponent(name)}/restore`, { method: "POST" });
        notifyInfo("되돌렸습니다 — 화면을 새로 고칩니다.");
        window.setTimeout(() => window.location.reload(), 600);
      } catch (err) {
        notifyError((err as Error).message);
      }
    },
  });
}

export const api = {
  meta: () => request<Meta>("/api/meta"),
  // 전체 백업에서 되살리기 (TODO 246) — 살펴보기는 파일 올리기라 RestoreCard 가 uploadAttachment 로 부른다
  restoreBackup: (token: string) =>
    request<RestoreResult>("/api/backup/restore", { method: "POST", body: JSON.stringify({ token }) }),
  dashboard: (year?: string) =>
    request<Dashboard>(`/api/dashboard${year ? `?year=${year}` : ""}`),
  home: (year?: string, period?: string) => {
    const params = new URLSearchParams();
    if (year) params.set("year", year);
    if (year && period) params.set("period", period);
    const query = params.toString();
    return request<Home>(`/api/home${query ? `?${query}` : ""}`);
  },
  /** 일 × 월 정리 표 (정리 이력 화면) */
  monthGrid: (year: string) => request<MonthGrid>(`/api/report-month-grid?year=${year}`),
  listProjects: (params: Record<string, string>) => {
    // `year=all` 은 **주소의 말**이다(연도 전체). 서버는 네 자리 연도나 빈 값만 받는다 —
    // 부르는 쪽마다 바꾸게 두면 한 곳이 빠진다(TODO 140: 병합 칸이 422 로 빈 목록을 보였다).
    const query = new URLSearchParams(
      Object.entries(params).filter(([key, v]) => v && !(key === "year" && v === "all")),
    );
    return request<Project[]>(`/api/projects?${query.toString()}`);
  },
  /**
   * 일 만들기. 서버가 막지는 않지만 알릴 것(같은 이름 일 등, `warnings`)을 주면 아래 알림으로 띄운다 (TODO 205 · 212) —
   * 만드는 길이 여럿(새 일 · 이 일로 새 일)이라 한 자리에서.
   */
  createProject: (payload: Partial<Project>) =>
    invalidating(request<Project>("/api/projects", { method: "POST", body: JSON.stringify(payload) })).then((created) => {
      for (const warning of Array.isArray(created?.warnings) ? created.warnings : []) {
        // 같은 이름 · 예산 · 앞선 일 연도는 일 폼이 저장 **전에** 보였다 — 두 번 알리지 않는다 (TODO 214 D11)
        if (typeof warning === "string" && warning.trim() && !/같은 이름|예산|앞선 일/.test(warning))
          notifyError(`만들었습니다 — ${warning}`);
      }
      return created;
    }),
  /** 앞선 일 자동완성용 번호 · 제목 (TODO 212) — 창마다 한 번, 바뀌면 다시 */
  projectOptions: (fresh = false) => {
    if (fresh || !projectOptionsCache) {
      projectOptionsCache = request<Project[]>("/api/projects")
        .then((rows) => rows.map((row) => ({ id: row.id, title: row.title })))
        .catch((err: unknown) => {
          projectOptionsCache = null; // 실패는 기억하지 않는다 — 다음에 다시
          throw err;
        });
    }
    return projectOptionsCache;
  },
  getProject: (id: string) => request<Project>(`/api/projects/${id}`),
  /** 353 — 여러 일 한꺼번에(상태 · 그룹 · 태그 · 정리 불필요 · 보관) */
  bulkProjects: (payload: Record<string, unknown>) =>
    invalidating(request<{ done: string[]; failed: { id: string; error: string }[] }>("/api/projects/bulk", { method: "POST", body: JSON.stringify(payload) })),
  /** 가정용 TODO 22 — [해마다 되풀이로 정리]. dryRun 이면 바꿀 계획만 */
  repeatTidy: (ids: string[], dryRun: boolean) => {
    const call = request<{ plan: RepeatTidyItem[]; done: string[]; failed: { id: string; error: string }[] }>(
      "/api/projects/repeat-tidy", { method: "POST", body: JSON.stringify({ ids, dry_run: dryRun }) });
    return dryRun ? call : invalidating(call);
  },
  /** 345 — 이 일의 남은 할 일(개요 · 일지의 ☐) */
  projectTasks: (id: string) => request<{ items: OpenTask[]; carried?: OpenTask[] }>(`/api/projects/${encodeURIComponent(id)}/tasks`),
  /** 389 — 넘어온 할 일 닫기(원본 줄에) */
  closeCarried: (id: string, payload: { source_project: string; entry_id: number | null; line: number; text: string; action: "done" | "drop" }) =>
    request<{ items: OpenTask[]; carried?: OpenTask[] }>(`/api/projects/${encodeURIComponent(id)}/carried`, { method: "POST", body: JSON.stringify(payload) }),
  /** 390 — 진행일지 옮기기 · 이어 쓰기 */
  moveEntry: (id: number, projectId: string) =>
    request<{ id: number; project_id: string; project_title: string; from_project: string }>(`/api/entries/${id}/move`, { method: "POST", body: JSON.stringify({ project_id: projectId }) }),
  continueEntry: (id: number, projectId: string) =>
    request<{ id: number; project_id: string; project_title: string; from_project: string }>(`/api/entries/${id}/continue`, { method: "POST", body: JSON.stringify({ project_id: projectId }) }),
  moveTargets: (id: string) =>
    request<{ items: { id: string; title: string; status: string; relation: string }[] }>(`/api/projects/${encodeURIComponent(id)}/move-targets`),
  updateProject: (id: string, payload: Partial<Project> & { base_updated_at?: string; base_body_rev?: string }) =>
    invalidating(request<Project>(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(payload) })),
  /** 담당과 역할 한 사람 줄 (TODO 237) — 보낸 칸만 바뀐다. 구성원은 자기 줄만, 기간은 대표만 */
  /** 가정용 TODO 65 — 담당과 역할에서 한 사람을 흔적 없이 뺀다(지금 담당이면 담당자에서도). 대표 · 관리자만 */
  removeContribution: (id: string, name: string, baseUpdatedAt?: string) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}/contributions/${encodeURIComponent(name)}${baseUpdatedAt ? `?base_updated_at=${encodeURIComponent(baseUpdatedAt)}` : ""}`, {
      method: "DELETE",
    }),
  updateContribution: (
    id: string,
    name: string,
    payload: Partial<Pick<Contribution, "role" | "part" | "from" | "to" | "did" | "result" | "skills" | "praise" | "milestones">> & { base_updated_at?: string; base_rev?: string },
  ) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}/contributions/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  // 지금 고치는 중 (TODO 317)
  presenceBeat: (target: string, client: string, idle = 0) =>
    request<{ others: PresencePerson[]; holder: PresenceHolder | null }>("/api/presence/beat", { method: "POST", body: JSON.stringify({ target, client, idle }) }),
  // 318 — [수정] 앞에서: 먼저 고치는 사람(부드러운 잠금)
  presenceLock: (target: string, client: string) =>
    request<{ holder: PresenceHolder | null }>(`/api/presence/lock?target=${encodeURIComponent(target)}&client=${encodeURIComponent(client)}`),
  presenceLeave: (target: string, client: string) =>
    request<void>("/api/presence/leave", { method: "POST", body: JSON.stringify({ target, client }), keepalive: true }),
  presenceList: (client: string) => request<{ items: { target: string; people: PresencePerson[] }[] }>(`/api/presence?client=${encodeURIComponent(client)}`),
  // 가족 역량 · 기술 스택 (TODO 284) — 대표 · 관리자만
  // 업데이트 (TODO 298) — 서버 PC 만
  updateStatus: () => request<UpdateStatus>("/api/update"),
  applyUpdate: (name: string, backup: boolean) => request<UpdateJob>("/api/update", { method: "POST", body: JSON.stringify({ name, backup }) }),
  updateCheck: () => request<UpdateCheck>("/api/update/check"),
  updateJob: () => request<UpdateJob>("/api/update/job"),
  rollbackUpdate: () => request<{ restarting: boolean }>("/api/update/rollback", { method: "POST" }),
  // 체험 자료 · 내 자료 (TODO 295)
  mode: () => request<ModeStatus>("/api/mode"),
  switchMode: (body: { mode: "demo" | "mine"; mine_dir?: string; reset?: boolean }) =>
    request<ModeStatus>("/api/mode", { method: "POST", body: JSON.stringify(body) }),
  // 분류 넷의 값 정리 · 역량 이름 바꾸기 (TODO 275)
  classificationUsage: () =>
    request<{ usage: Record<string, { value: string; projects: number; listed: boolean }[]> }>("/api/settings/classifications/usage"),
  renameClassification: (field: string, old: string, next: string) =>
    request<{ field: string; old: string; new: string; merged: boolean; projects: number }>("/api/settings/classifications/rename", {
      method: "POST", body: JSON.stringify({ field, old, new: next }),
    }),
  // 341 — 그룹 · 태그 이름 바꾸기 · 합치기
  labelUsage: () =>
    request<{ usage: Record<"group" | "tag", { value: string; projects: number }[]> }>("/api/settings/labels/usage"),
  renameLabel: (kind: "group" | "tag", old: string, next: string) =>
    request<{ kind: string; old: string; new: string; merged: boolean; projects: number }>("/api/settings/labels/rename", {
      method: "POST", body: JSON.stringify({ kind, old, new: next }),
    }),
  /** 내 할 일 — 내 진행 중인 일 · 일지 알림 · 회고를 적을 일 · 인정 한 줄 (TODO 242) */
  myWork: () => request<MyWork>("/api/projects/my-work"),
  /** 회고를 적을 일 — 내 것, 끝난 지 1년 안 (TODO 237) */
  retroDue: () => request<RetroDue>("/api/projects/retro-due"),
  archiveProject: (id: string) => invalidating(request<void>(`/api/projects/${id}/archive`, { method: "POST" })),
  /**
   * 이 시작일로 만들면 어떤 번호가 붙는지 (TODO 95).
   * 번호의 연도는 **등록한 날이 아니라 착수년도**다 — 적어 두기보다 실제 번호를 보여 준다.
   */
  nextProjectId: (startDate: string) =>
    request<{ id: string; year: number }>(
      `/api/projects/next-id${startDate ? `?start_date=${encodeURIComponent(startDate)}` : ""}`,
    ),
  /** 번호의 연도가 시작일과 어긋났는지, 옮기면 몇 번이 되는지. 파일은 건드리지 않는다. */
  yearFixPlan: (id: string) => request<YearFix>(`/api/projects/${id}/year-fix`),
  /** 미리보기대로 이 일 하나의 번호를 옮긴다. */
  yearFixApply: (id: string) => invalidating(request<YearFix>(`/api/projects/${id}/year-fix`, { method: "POST" })),
  /** 끝난 일을 바탕으로 새 일을 만든다 (TODO 109). 개요·담당자·태그가 넘어오고 이력은 남지 않는다. */
  // 다년도 일 로드맵 (TODO 174)
  roadmap: () => request<Roadmap>("/api/roadmap"),
  // 미리 채울 값만 — 만들지 않는다. [만들기] 가 createProject 를 부른다 (TODO 173)
  cloneDraft: (id: string) => request<Partial<Project>>(`/api/projects/${encodeURIComponent(id)}/clone`),
  listEntries: (projectId: string) => request<Entry[]>(`/api/projects/${projectId}/entries`),
  createEntry: (projectId: string, payload: Omit<Partial<Entry>, "spent"> & { spent?: string }) =>
    request<Entry>(`/api/projects/${projectId}/entries`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateEntry: (id: number, payload: Omit<Partial<Entry>, "spent"> & { spent?: string; base_updated_at?: string }) =>
    request<Entry>(`/api/entries/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  /** 가정용 TODO 76 — 이 번호의 일지가 지금 어느 일에 있나(없으면 id null — 404 가 아니다). 옛 소식 · 옛 링크가 옮긴 일지를 따라간다 */
  entryPlace: (id: number) => request<{ id: number | null; project_id: string | null }>(`/api/entries/${id}/place`),
  deleteEntry: (id: number) => request<void>(`/api/entries/${id}`, { method: "DELETE" }),
  /** 가정용 TODO 70 — 👍 누르기(on) · 거두기. memo 가 있으면 그 메모(답)에 */
  /** 가정용 TODO 109 — 확인 부탁: 부탁하기 · 거두기 · 받은 부탁을 확인함으로 */
  askEntry: (id: number, to: string[], note: string) =>
    request<Entry>(`/api/entries/${id}/ask`, { method: "POST", body: JSON.stringify({ to, note }) }),
  withdrawAsk: (id: number, to: string) => request<Entry>(`/api/entries/${id}/ask?to=${encodeURIComponent(to)}`, { method: "DELETE" }),
  askDone: (id: number) => request<Entry>(`/api/entries/${id}/ask/done`, { method: "POST" }),
  /** 가정용 TODO 109 — 휴대폰 알림 */
  pushState: (endpoint: string) => request<PushState>(`/api/push${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ""}`),
  pushSubscribe: (payload: { endpoint: string; keys: { p256dh: string; auth: string }; ua: string }) =>
    request<{ devices: number }>("/api/push/subscribe", { method: "POST", body: JSON.stringify(payload) }),
  pushUnsubscribe: (endpoint: string) => request<{ devices: number }>("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint }) }),
  pushPrefs: (prefs: { now?: boolean; mine?: boolean; digest?: boolean }) => request<{ prefs: { now: boolean; mine: boolean; digest: boolean } }>("/api/push/prefs", { method: "PUT", body: JSON.stringify(prefs) }),
  pushTest: () => request<{ sent: number; failed: number; gone: number; why?: string }>("/api/push/test", { method: "POST" }),
  likeEntry: (id: number, on: boolean, memo?: string) =>
    request<Entry>(`/api/entries/${id}/like`, { method: "POST", body: JSON.stringify({ on, ...(memo ? { memo } : {}) }) }),
  // 가정용 TODO 100 — 첨부 목록을 받는 대로 사진 크기를 적어 둔다(본문을 그리기 전에 — 사진이 오기 전에 자리가 잡힌다)
  listEntryAttachments: (entryId: number) =>
    request<Attachment[]>(`/api/entries/${entryId}/attachments`).then((items) => { seedPhotoSizes(items); return items; }),
  projectAttachments: (projectId: string) =>
    request<{ items: Attachment[]; total_bytes: number; orphan_count: number }>(
      `/api/projects/${projectId}/attachments`,
    ).then((data) => { seedPhotoSizes(data.items); return data; }),
  deleteAttachment: (id: number) => request<void>(`/api/attachments/${id}`, { method: "DELETE" }),
  settings: () => request<AppSettings>("/api/settings"),
  settingsDefaults: () =>
    request<{
      entry_template: string;
      report_template: string;
      ai_prompt_prefix: string;
      project_types: { key: string; label: string }[];   // 가정용 TODO 12 — [기본값으로]
      classifications: Record<string, string[]>;
    }>(
      "/api/settings/defaults",
    ),
  /** 이 정리를 AI 에게 넘길 글. **서버가 AI 를 부르지는 않는다** (TODO 71). */
  // 가정용 TODO 30 (기업용 462) — past: 이 일의 지난 확정 정리 몇 건을 함께(최근 것부터)
  aiPrompt: (reportId: number, past = 3) => request<{ text: string }>(`/api/reports/${reportId}/ai-prompt?past=${past}`),
  people: () => request<{ people: Person[]; unregistered: { name: string; used: number }[] }>("/api/people"),
  // 오늘 바깥에서 접속한 주소 (TODO 233)
  peopleVisitors: () => request<{ items: Visitor[] }>("/api/people/visitors"),
  // 지금 누구인가 (TODO 233)
  me: () => request<Me>("/api/me"),
  // 가정용 TODO 5 — 로그인
  /** typed — 인터넷 서버 모드: 이름 목록을 주지 않는다(직접 적는다). min_length — 비밀번호 최소 길이 (가정용 TODO 41) */
  loginNames: () => request<{ names: string[]; typed?: boolean; min_length?: number }>("/api/auth/names"),
  /** change — 맞지만 지금 규칙보다 짧은 비밀번호라 로그인하지 않았다: 새로 정해야 한다 */
  login: (name: string, password: string) =>
    request<LoginAnswer>("/api/auth/login", {
      method: "POST", body: JSON.stringify({ name, password }),
    }),
  // 가정용 TODO 58 — 2단계 인증: 둘째 걸음(코드) · 대표가 로그인하다가 켜기 · 내 설정 · 대표가 꺼 주기
  loginCode: (ticket: string, code: string, remember: boolean) =>
    request<LoginAnswer>("/api/auth/login/code", { method: "POST", body: JSON.stringify({ ticket, code, remember }) }),
  loginSetup: (ticket: string, code: string, remember: boolean) =>
    request<LoginAnswer>("/api/auth/login/setup", { method: "POST", body: JSON.stringify({ ticket, code, remember }) }),
  secondStatus: () => request<SecondStatus>("/api/auth/second"),
  secondStart: (password: string) =>
    request<{ secret: string; uri: string; ticket: string }>("/api/auth/second/start", { method: "POST", body: JSON.stringify({ password }) }),
  secondEnable: (ticket: string, code: string) =>
    request<SecondStatus & { recovery: string[] }>("/api/auth/second/enable", { method: "POST", body: JSON.stringify({ ticket, code }) }),
  secondDisable: (password: string, code: string) =>
    request<SecondStatus>("/api/auth/second/disable", { method: "POST", body: JSON.stringify({ password, code }) }),
  secondRecovery: (code: string) =>
    request<SecondStatus & { recovery: string[] }>("/api/auth/second/recovery", { method: "POST", body: JSON.stringify({ code }) }),
  secondForgetDevices: () => request<SecondStatus>("/api/auth/second/forget-devices", { method: "POST" }),
  secondReset: (name: string) =>
    request<{ name: string; has_second: boolean }>("/api/auth/second/reset", { method: "POST", body: JSON.stringify({ name }) }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  // 가정용 TODO 41 — 본인이 비밀번호 바꾸기 · 내 모든 기기에서 로그아웃 · 처음 설정(설치 열쇠)
  changePassword: (current: string, next: string, name = "", passed = "") =>
    request<{ name: string; role: string }>("/api/auth/password", { method: "POST", body: JSON.stringify({ name, current, new: next, passed }) }),
  logoutAll: () => request<{ ok: boolean }>("/api/auth/logout-all", { method: "POST" }),
  setupState: () => request<SetupState>("/api/setup/state"),
  setupUnlock: (key: string) =>
    request<{ unlocked: boolean; needed: boolean }>("/api/setup/unlock", { method: "POST", body: JSON.stringify({ key }) }),
  setupPeople: () => request<{ people: SetupPerson[]; needed: boolean; min_length: number }>("/api/setup/people"),
  setupLeader: (name: string, password: string) =>
    request<{ name: string; role: string }>("/api/setup/leader", { method: "POST", body: JSON.stringify({ name, password }) }),
  setupLock: () => request<{ ok: boolean }>("/api/setup/lock", { method: "POST" }),
  setPassword: (name: string, password: string | null) =>
    request<{ name: string; has_password: boolean }>("/api/people/password", { method: "POST", body: JSON.stringify({ name, password }) }),
  // 구성원이 고친 것 — 대표 홈 (TODO 233 ⑥)
  recentEdits: () => request<{ days: number; items: EditItem[] }>("/api/edits/recent"),
  /** 가정용 TODO 102 — 소식을 확인했다고 계정에 적는다(기기끼리 같다) */
  markEditsSeen: (keys: string[]) => request<{ count: number }>("/api/edits/seen", { method: "POST", body: JSON.stringify({ keys }) }),
  // 305 — 구성원이 고친 곳(고치기 전 보관본 ↔ 지금)
  editDiff: (params: Record<string, string | number | undefined>) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
    return request<EditDiff>(`/api/edits/diff?${query.toString()}`);
  },
  savePeople: (people: Person[]) =>
    request<{ people: Person[] }>("/api/people", { method: "PUT", body: JSON.stringify({ people }) }),
  addPerson: (name: string) =>
    request<{ people: Person[] }>("/api/people", { method: "POST", body: JSON.stringify({ name }) }),
  /** 담당자를 넘긴다 (TODO 122). 표기 통일과 달리 **구성원 목록은 그대로** 두고, 끝난 일은 뺀다. */
  handover: (old: string, next: string, includeFinished = false, more?: { assignments?: Record<string, string>; memo?: string }) =>
    request<{ count: number; changed: string[] }>("/api/people/handover", {
      method: "POST",
      body: JSON.stringify({ old, new: next, include_finished: includeFinished, ...(more ?? {}) }),
    }),
  /** 가정용 TODO 38 — 메모 **하나**에 답한다(index: 그 메모가 메모 · 답 줄 가운데 몇 번째, expect: 화면이 본 메모 글) */
  answerEntryMemoAt: (entryId: number, index: number, text: string, expect: string) =>
    request<Entry>(`/api/entries/${entryId}/memo/${index}/answer`, { method: "POST", body: JSON.stringify({ text, expect }) }),
  /** 가정용 TODO 38 — 할 일 한 줄의 체크만 바꾼다(남이 쓴 일지여도 된다). line: 본문의 몇 번째 줄, expect: 화면이 본 그 줄 */
  /** 가정용 TODO 107 — 홈에서 할 일 한 줄 체크: 줄 전체 대신 할 일의 글로 견준다. 개요의 할 일은 일 번호로 */
  checkHomeTask: (task: { project_id?: string; from_project?: string; entry_id: number | null; line: number; text: string }, checked: boolean) =>
    // 끝난 앞 단계에서 넘어온 것은 일 화면의 [체크] 와 같은 길로 닫는다(되돌릴 때는 원본 줄을 다시 비운다)
    task.from_project && checked
      ? request<unknown>(`/api/projects/${encodeURIComponent(task.project_id ?? "")}/carried`, { method: "POST",
          body: JSON.stringify({ source_project: task.from_project, entry_id: task.entry_id, line: task.line, text: task.text, action: "done" }) })
    : task.entry_id
      ? request<unknown>(`/api/entries/${task.entry_id}/task`, { method: "POST", body: JSON.stringify({ line: task.line, checked, text: task.text }) })
      : request<unknown>(`/api/projects/${encodeURIComponent(task.from_project ?? task.project_id ?? "")}/task`, { method: "POST", body: JSON.stringify({ line: task.line, checked, text: task.text }) }),
  toggleEntryTask: (entryId: number, line: number, checked: boolean, expect: string) =>
    request<Entry>(`/api/entries/${entryId}/task`, { method: "POST", body: JSON.stringify({ line, checked, expect }) }),
  /** 370 — 일지에 메모(댓글) · 답 */
  addEntryMemo: (entryId: number, text: string) =>
    request<Entry>(`/api/entries/${entryId}/memo`, { method: "POST", body: JSON.stringify({ text }) }),
  answerEntryMemo: (entryId: number, text: string) =>
    request<Entry>(`/api/entries/${entryId}/memo/answer`, { method: "POST", body: JSON.stringify({ text }) }),
  /** 383 — 메모 · 답 한 줄 고치기 · 지우기(index: 일지의 메모 · 답 줄 가운데 몇 번째, expect: 화면이 본 글) */
  editEntryMemo: (entryId: number, index: number, text: string, expect: string) =>
    request<Entry>(`/api/entries/${entryId}/memo/${index}`, { method: "PATCH", body: JSON.stringify({ text, expect }) }),
  deleteEntryMemo: (entryId: number, index: number, expect: string) =>
    request<Entry>(`/api/entries/${entryId}/memo/${index}?expect=${encodeURIComponent(expect)}`, { method: "DELETE" }),
  /** 371 — 일 하나 되살리기: ZIP 을 올려 살펴보고, 고른 일을 넣는다 */
  inspectProjectRestore: (file: File) =>
    request<{ items: RestoreProjectItem[]; token: string }>("/api/backup/restore/project/inspect", {
      method: "POST", body: file, headers: { "Content-Type": "application/zip" },
    }),
  applyProjectRestore: (token: string, key: string, mode: "new" | "overwrite") =>
    request<{ id: string; title: string; from_id: string; renumbered: boolean; replaced: string | null }>(
      "/api/backup/restore/project", { method: "POST", body: JSON.stringify({ token, key, mode }) }),
  /** 365 — 구성원의 완료 · 보류 요청 */
  memberRequest: (projectId: string, kind: "done" | "on_hold", note: string) =>
    request<{ entry_id: number }>(`/api/projects/${encodeURIComponent(projectId)}/request`, {
      method: "POST", body: JSON.stringify({ kind, note }),
    }),
  pendingRequests: () => request<{ items: MemberRequestItem[] }>("/api/projects/requests/pending"),
  closeRequest: (projectId: string, note: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/request/close`, {
      method: "POST", body: JSON.stringify({ note }),
    }),
  /** 352 — 넘기기 창에 보일 끝나지 않은 일(담당 · 함께하는 곳 담당) */
  handoverTargets: (old: string) =>
    request<{ projects: { id: string; title: string; status: string; role: string }[] }>(
      `/api/people/handover?old=${encodeURIComponent(old)}`,
    ),
  renameOwner: (old: string, next: string) =>
    request<{ count: number; changed: string[] }>("/api/people/rename", {
      method: "POST",
      body: JSON.stringify({ old, new: next }),
    }),
  trash: () => request<TrashItem[]>("/api/trash"),
  restoreFromTrash: (name: string) =>
    invalidating(
      request<{ restored_to: string; label: string; attachments_left?: string[] }>(
        `/api/trash/${encodeURIComponent(name)}/restore`,
        { method: "POST" },
      ),
    ),
  saveSettings: (payload: Partial<AppSettings>) =>
    request<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify(payload) }),
  listReports: (projectId: string) => request<Report[]>(`/api/projects/${projectId}/reports`),
  createDraft: (projectId: string, reportDate?: string, audience?: string) =>
    request<Report>(`/api/projects/${projectId}/reports/draft`, {
      method: "POST",
      body: JSON.stringify({ report_date: reportDate ?? null, audience: audience ?? null }),
    }),
  getReport: (id: number) => request<Report>(`/api/reports/${id}`),
  updateReport: (
    id: number,
    payload: { title?: string; body?: string; audience?: string; report_date?: string; feedback?: string },
  ) =>
    request<Report>(`/api/reports/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  freezeReport: (id: number) => request<Report>(`/api/reports/${id}/freeze`, { method: "POST" }),
  unfreezeReport: (id: number) => request<Report>(`/api/reports/${id}/unfreeze`, { method: "POST" }),
  /** 정리 지시사항에 답했다/아직 (TODO 107). */
  feedbackDone: (id: number, done = true) =>
    request<Report>(`/api/reports/${id}/feedback-done`, {
      method: "POST",
      body: JSON.stringify({ done }),
    }),
  deleteReport: (id: number) => request<void>(`/api/reports/${id}`, { method: "DELETE" }),
  listReportAttachments: (id: number) => request<Attachment[]>(`/api/reports/${id}/attachments`).then((items) => { seedPhotoSizes(items); return items; }),
  /** 지난 정리 대비 변경분 (T11). */
  reportDiff: (id: number) => request<ReportDiff>(`/api/reports/${id}/diff`),
  /** 일을 가로질러 정리를 찾는다 (T13). */
  searchReports: (filters: {
    audience?: string;
    from?: string;
    to?: string;
    q?: string;
    state?: string;
    feedback?: string;
  }) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    const query = params.toString();
    return request<ReportHistoryItem[]>(`/api/reports${query ? `?${query}` : ""}`);
  },
  /** 330 — 정리 이력 화면: 최근 `limit` 건과 조건에 맞는 전체 수 */
  searchReportsPage: (filters: Record<string, string>, limit: number, withIds = false) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    params.set("limit", String(limit));
    params.set("with_total", "1");
    if (withIds) params.set("with_ids", "1");   // 452 — 일 × 월 표가 같은 조건에 든 정리를 붉게(조건이 있을 때만)
    return request<{ items: ReportHistoryItem[]; total: number; ids?: number[] }>(`/api/reports?${params.toString()}`);
  },
  /**
   * 폴더 고르기 (TODO 97) — 브라우저는 고른 폴더의 실제 경로를 주지 않으므로
   * 서버가 목록을 주고 화면에서 눌러 들어간다. 내주는 것은 폴더 이름과 경로뿐이다.
   */
  listFolders: (path: string) =>
    request<FolderListing>(`/api/folders${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  createFolder: (parent: string, name: string) =>
    request<{ path: string }>("/api/folders", {
      method: "POST",
      body: JSON.stringify({ parent, name }),
    }),
  /**
   * 일의 속성 목록 (TODO 100). 줄마다 **그 속성을 쓰는 일의 수**가 함께 온다 —
   * 쓰고 있는 속성은 뺄 수 없으므로 화면이 그 사실을 알아야 한다.
   */
  projectTypes: () =>
    request<{ types: ProjectTypeRow[]; orphans: { key: string; count: number }[] }>(
      "/api/settings/project-types",
    ),
  saveProjectTypes: (types: { key: string; label: string }[]) =>
    request<{ types: ProjectTypeRow[]; orphans: { key: string; count: number }[] }>(
      "/api/settings/project-types",
      { method: "PUT", body: JSON.stringify({ types }) },
    ),
  /** 일 번호를 새 번호 앞 코드로 한 번에 맞춘다. preview 는 파일을 건드리지 않는다. */
  renumberPreview: (code: string) =>
    request<RenumberPlan>("/api/settings/project-code/renumber/preview", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  renumberApply: (code: string) =>
    invalidating(
      request<{ code: string; changed: { id: string; new_id: string; title: string }[] }>(
        "/api/settings/project-code/renumber",
        { method: "POST", body: JSON.stringify({ code }) },
      ),
    ),
  reportCandidates: (options: {
    includeInactive?: boolean;
    status?: string;
    type?: string;
    owner?: string;
    sort?: string;
    order?: string;
  } = {}) => {
    const params = new URLSearchParams({ include_inactive: String(options.includeInactive ?? false) });
    for (const key of ["status", "type", "owner", "sort", "order"] as const) {
      if (options[key]) params.set(key, options[key] as string);
    }
    return request<{
      cycle_days: number;
      default_report_date: string;
      /** 확정을 기다리는 초안. 후보보다 먼저 걸리는 일이라 함께 받는다 (TODO 91) */
      drafts: OpenDraft[];
      items: ReportCandidate[];
    }>(`/api/report-candidates?${params.toString()}`);
  },
  spreadsheetPreview: (attachmentId: number) =>
    request<SpreadsheetPreview>(`/api/attachments/${attachmentId}/preview`),
  /** 첨부가 알려 준 미리보기 주소로 — 일 첨부와 접수 첨부가 주소만 다르다 (TODO 138) */
  spreadsheetPreviewAt: (url: string) => request<SpreadsheetPreview>(url),
  search: (query: string, sort: "relevance" | "recent" = "relevance", limit?: number) =>
    request<SearchResults>(`/api/search?q=${encodeURIComponent(query)}${sort === "recent" ? "&sort=recent" : ""}${limit ? `&limit=${limit}` : ""}`),
  /** 이 문서의 이전 버전 (TODO 37-1). path 는 vault 기준 상대경로. */
  versions: (path: string) =>
    request<{ path: string; items: DocumentVersion[] }>(
      `/api/versions?path=${encodeURIComponent(path)}`,
    ),
  versionContent: (path: string, stamp: string) =>
    request<{ text: string }>(
      `/api/versions/content?path=${encodeURIComponent(path)}&stamp=${encodeURIComponent(stamp)}`,
    ),
  restoreVersion: (path: string, stamp: string) =>
    request<{ restored_from: string }>("/api/versions/restore", {
      method: "POST",
      body: JSON.stringify({ path, stamp }),
    }),
  versionsOverview: () =>
    request<{ versions: number; documents: number; total_bytes: number; keep_days: number }>(
      "/api/versions/overview",
    ),
  backupStatus: () => request<BackupStatus>("/api/settings/backup/status"),
  /** 가정용 TODO 48 — 최근 로그인 기록(대표만) */
  recentLogins: () => request<{ items: LoginEvent[] }>("/api/logins"),
  /** 가정용 TODO 35 S2 — 가장 새 백업을 열어 되살릴 수 있는지 본다 */
  backupCheck: () => request<BackupCheck>("/api/settings/backup/check", { method: "POST" }),
  /** 가정용 TODO 35 S1 — PC 를 켜면 함께 켜기 */
  autostart: () => request<AutostartStatus>("/api/settings/autostart"),
  setAutostart: (enabled: boolean) =>
    request<AutostartStatus>("/api/settings/autostart", { method: "POST", body: JSON.stringify({ enabled }) }),
  backupNow: () =>
    request<{ file: string; bytes: number; directory: string; verified?: boolean; second?: { ok: boolean; error?: string; directory: string } | null }>("/api/settings/backup/run", {
      method: "POST",
    }),
  errors: () => request<{ items: ErrorEntry[]; keep_months: number }>("/api/errors"),
  /** 깨진 첨부 링크 정리 (TODO 116). 먼저 세고, 그다음 고친다. */
  linkFixScan: (includeFrozen: boolean) =>
    request<LinkFixReport>(`/api/maintenance/link-fix${includeFrozen ? "?include_frozen=true" : ""}`),
  linkFixApply: (includeFrozen: boolean) =>
    request<LinkFixReport>("/api/maintenance/link-fix", {
      method: "POST",
      body: JSON.stringify({ include_frozen: includeFrozen }),
    }),
  clearErrors: () => request<{ removed_files: number }>("/api/errors", { method: "DELETE" }),
  reindex: () =>
    invalidating(
      request<{ indexed: number; problems: { path: string; reason: string }[] }>("/api/reindex", {
        method: "POST",
      }),
    ),
  /** 점검 (TODO 204 · 206) — 첨부 전체 용량 · 이전 버전 보관 실패. 새 칸은 서버가 아직 안 줄 수도 있다 */
  health: () => request<Health>("/api/health"),
  // 전체 백업 진행 표시 (TODO 266)
  backupEstimate: (assets: boolean) => request<BackupEstimate>(`/api/backup/estimate?assets=${assets ? "all" : "none"}`),
  startBackupJob: (assets: boolean) => request<BackupJob>("/api/backup/jobs", { method: "POST", body: JSON.stringify({ assets }) }),
  currentBackupJob: () => request<{ job: BackupJob | null }>("/api/backup/jobs/current"),
  backupJob: (id: string) => request<BackupJob>(`/api/backup/jobs/${id}`),
  cancelBackupJob: (id: string) => request<BackupJob>(`/api/backup/jobs/${id}/cancel`, { method: "POST" }),
  // 되살리기를 뒤에서 · 단계별 진행 (TODO 268)
  startRestoreJob: (token: string) =>
    request<RestoreJob>("/api/backup/restore/jobs", { method: "POST", body: JSON.stringify({ token }) }),
  currentRestoreJob: () => request<{ job: RestoreJob | null }>("/api/backup/restore/jobs/current"),
  restoreJob: (id: string) => request<RestoreJob>(`/api/backup/restore/jobs/${id}`),
  cancelRestoreJob: (id: string) => request<RestoreJob>(`/api/backup/restore/jobs/${id}/cancel`, { method: "POST" }),
  // 지금 도는 오래 걸리는 일 (TODO 268)
  running: (key = "") => request<{ tasks: RunningTask[] }>(`/api/running${key ? `?key=${encodeURIComponent(key)}` : ""}`),
};

// ── TODO 214 D11 — 같은 이름 일을 저장 **전에** 묻는다 ─────────────────────────────
/** 같은 제목의 일들. 서버가 아직 이 길을 모르거나 실패하면 빈 목록 — 묻지 못해도 저장은 막지 않는다 */
export function projectTitleCheck(title: string, exclude?: string | null): Promise<{ id: string; title: string }[]> {
  const params = new URLSearchParams({ title });
  if (exclude) params.set("exclude", exclude);
  return request<{ same?: unknown }>(`/api/projects/title-check?${params.toString()}`)
    .then((data) =>
      Array.isArray(data?.same)
        ? (data.same as { id?: unknown; title?: unknown }[])
            .filter((row) => typeof row?.id === "string")
            .map((row) => ({ id: String(row.id), title: String(row.title ?? "") }))
        : [],
    )
    .catch(() => []);
}

export interface StatusInfo {
  key: string;
  label: string;
  candidate: boolean;
  collapsed: boolean;
}

export interface TypeInfo {
  key: string;
  label: string;
}

export interface Meta {
  /** 364 — 서버가 정한 입력 한도 */
  limits?: { title: number; name: number; group: number; effect_max: number; year_min: number; year_max: number };
  statuses: StatusInfo[];
  types: TypeInfo[];
  groups: string[];
  /** 그룹을 안 적은 일이 있는가 — 거르기 상자에 [미지정] 을 세울지 정한다 (TODO 96) */
  groups_none: boolean;
  /** 어디든(일·진행일지) 실제로 붙어 있는 태그 — 자동완성용 */
  tags: string[];
  /** **일에** 붙어 있는 태그만 — 우리집일의 거르기 상자용 (TODO 96) */
  project_tags: string[];
  /** 일이 실제로 있는 해, 최근 것부터. 거르기 상자는 이것만 세운다 (TODO 96) */
  years: string[];
  owners: string[];
  /** 지금 돌고 있는 배포본 — 배포본-정보.txt (TODO 117). 저장소에서 실행하면 null */
  build?: { name: string; built?: string; source?: string } | null;
  /** 구성원 목록에서 떠난 사람 — 딱지와 자동완성 순서에 쓴다 (TODO 122) */
  people_left?: Person[];
  /** 서버 PC 를 쓰는 사람 (TODO 235, 예전 이름 "대표") — 서버 PC 에서 쓴 기록의 작성자. 고르지 않았으면 빈칸 */
  leader?: string;
  /** 역할이 **대표**인 사람들 — 이름 옆 "대표" 딱지 (가정용 TODO 38) */
  leaders?: string[];
  /** 지금까지 적어 둔 함께하는 곳과 그쪽 담당자 — 자동완성과 거르기에 쓴다 (TODO 92) */
  partner_teams: string[];
  partner_people: string[];
  audiences: string[];
  /** 가정용 TODO 109 — 로그인 계정이 있는 가족(확인 부탁을 받을 수 있는 사람) */
  accounts?: string[];
  /** 가족 구성원 — 자동완성이 먼저 쓰는 표준 이름 목록 */
  people: string[];
  /** 일 번호의 번호 앞 코드 (비면 2026-001) */
  project_code: string;
  /** 가족 주간 정리 요일 (0=월 … 6=일) */
  report_weekday: number;
  vault: string;
  /** 읽기 전용 공유로 보고 있는가 — 바깥에서 온 브라우저 (TODO 191). 서버가 쓰기를 막고, 화면은 쓰기 단추를 숨긴다 */
  readonly?: boolean;
  /** 공유를 켠 주인(서버 PC)에게만 — 구성원에게 알려 줄 주소와 오늘 접속 수 (TODO 192) */
  share?: { url: string; visitors: number; requests: number } | null;
  report_cycle_days: number;
  /** 일의 분류 넷 — 성격 · 분류 · 수행 방식 · 비용구분 (TODO 136). 목록은 설정에서 고친다 */
  classifications: ClassificationInfo[];
  /** 분류 칸을 입력 화면에 세우는 속성 (스마트과제) */
  classified_type: string;
  /** 마지막으로 vault 를 훑었을 때 읽지 못한 파일 · 값 (TODO 164) */
  problems?: { path: string; reason: string }[];
}

export type ClassificationKey = "nature" | "category" | "delivery" | "cost_kind";

export interface ClassificationInfo {
  key: ClassificationKey;
  label: string;
  items: string[];
}

/** 함께 일하는 곳 하나와 그쪽 담당자들 (TODO 92). */
export interface Partner {
  team: string;
  /** 아직 정해지지 않았으면 빈 목록 — 가족만 정해진 상태도 사실이다 */
  people: string[];
}

/** 390 — 다른 일로 옮긴 일지의 흔적 */
export interface MovedEntry { date: string; title: string; to: string; to_title: string; at: string }

export interface Project {
  /** 390 — 다른 일로 옮긴 일지의 흔적 */
  moved_entries?: MovedEntry[];
  id: string;
  title: string;
  status: string;
  type: string | null;
  group: string | null;
  owners: string[];
  /** 함께하는 곳과 그쪽 담당자 (TODO 92) */
  partners: Partner[];
  start_date: string | null;
  due_date: string | null;
  /** 완료일 (TODO 104). 상태가 완료가 되는 순간 자동으로 남고, 손으로 고칠 수 있다. */
  completed_at?: string | null;
  created_at: string | null;
  updated_at: string | null;
  last_reported_at: string | null;
  /** 일 예산 (만원). 예산은 착수 시, 쓴 돈은 끝난 뒤 채운다. */
  effect_expected: number | null;
  effect_verified: number | null;
  /** 가정용 TODO 13 — 일지 쓴 돈이 있으면 effect_verified 는 그 합. 손으로 적은 값 · 합에 든 일지 수 */
  effect_verified_file?: number | null;
  spent_entries?: number;
  /** 가정용 TODO 18 — 예산을 처음 바꿀 때 남겨 둔 처음 예산 */
  effect_expected_original?: number | null;
  /** 가정용 TODO 20 — 되풀이(1m · 3m · 6m · 1y · 2y) · 지난 번 · 다음 번 일 번호 */
  repeat?: string | null;
  repeat_from?: string | null;
  repeat_next?: string | null;
  /** 별도 정리가 필요 없는 일 — 함께 돌아볼 일 후보에서만 빠진다 (TODO 80) */
  no_report?: boolean;
  /** 금액으로 관리하지 않는 일 (TODO 125) */
  no_effect?: boolean;
  /** 일을 등록한 사람. 담당자(누가 하는가)와 다르다. */
  created_by?: string | null;
  /** 일의 분류 넷 (TODO 136) — 값은 글자 그대로다 */
  nature?: string | null;
  category?: string | null;
  delivery?: string | null;
  cost_kind?: string | null;
  /** 앞선 일 번호들 — 다년도 일의 앞 단계, 여럿일 수 있다 (TODO 172) */
  predecessors?: string[];
  /** 다년도 일의 단계 — 이어진 일이 없으면 null (TODO 175) */
  stage?: number | null;
  /** 금액을 세는 해 — 끝나는 해 (TODO 181). 우리집일에서만 온다 */
  effect_year?: string | null;
  /** 그 해의 상태 — 그 해 뒤에 끝났으면 진행중 (TODO 184). 우리집일에서만 온다. `status` 는 지금 상태 */
  year_status?: string | null;
  /** 다년도 일의 줄기 (상세 조회에서만, TODO 172) */
  lineage?: Lineage;
  tags: string[];
  entry_count: number;
  body?: string;
  dir_name?: string;
  /** 상세 조회에서만 채워지는 요약용 수치 */
  unreported_entries?: number;
  report_count?: number;
  attachment_count?: number;
  attachment_bytes?: number;
  /** 새 진행일지를 시작할 서식 (설정에서 속성별로 바꿀 수 있다) */
  entry_template?: string;
  /** 개요가 아직 서식 그대로인가 (TODO 106-B) */
  overview_blank?: boolean;
  /** 지난 정리에서 받고 아직 답하지 않은 지시 (TODO 107) */
  open_feedback?: OpenFeedback[];
  /** 최근 진행일지의 `## 계획` — 다음 할 일 (TODO 112). 없으면 null */
  next_plan?: NextPlan | null;
  /** 만들 때만 — 같은 이름 일이 있다 등 막지는 않는 알림 (TODO 205) */
  warnings?: string[];
}

/** 진행일지 서식의 계획 칸에서 뽑은 다음 할 일 (TODO 112). */
export interface NextPlan {
  entry_id: number;
  date: string;
  text: string;
}

/** 확정된 정리에 적어 둔 지시 중 아직 답하지 않은 것 (TODO 107). */
export interface OpenFeedback {
  id: number;
  report_date: string;
  audience: string | null;
  feedback: string;
}

export interface Entry {
  id: number;
  project_id: string;
  rel_path: string;
  date: string;
  title: string;
  author: string | null;
  body?: string;
  created_at: string | null;
  updated_at: string | null;
  tags: string[];
  /** 이 기록이 담긴 확정 정리의 날짜. 없으면 아직 정리 전이다. */
  reported_on?: string | null;
  /** 가정용 TODO 13 — 이 일지에 쓴 돈(만원). 들어온 돈은 음수 */
  spent?: number | null;
  /** 가정용 TODO 70 — 이 일지에 👍 를 누른 사람 */
  likes?: { name: string; at?: string }[];
  /** 가정용 TODO 70 — 메모(답)마다 👍 를 누른 사람. 열쇠 = 날짜|쓴 사람|글 */
  memo_likes?: Record<string, { name: string; at?: string }[]>;
  /** 가정용 TODO 109 — 확인 부탁: 누구에게 · 누가 · 언제 · 한 줄 · 확인한 때(없으면 아직) */
  asks?: EntryAsk[];
}

export interface SearchResults {
  /** 갈래마다 상한이 있어 잘렸는지 — 화면이 "N건" 대신 "N건 이상"이라고 말하는 근거 */
  truncated: { projects?: boolean; entries?: boolean; reports?: boolean; attachments?: boolean; contributions?: boolean };
  query: string;
  /** 읽은 질의 (TODO 254) — 낱말 · 빼기 · 칸 · 종류 */
  parsed?: { words: string[]; excludes: string[]; fields: Record<string, string[]>; kinds: string[]; synonyms?: Record<string, string[]> };
  /** 담당과 역할 · 회고 (TODO 254) */
  contributions?: { project_id: string; project_title: string; name: string; role: string; snippet: string }[];
  projects: {
    id: string;
    title: string;
    stage?: number | null;
    status: string;
    group: string | null;
    updated_at: string | null;
    snippet: string;
  }[];
  entries: {
    id: number;
    project_id: string;
    project_title: string;
    date: string;
    title: string;
    snippet: string;
    /** 일지에 붙인 태그 (가정용 TODO 53) — 옛 서버는 보내지 않는다 */
    tags?: string[];
  }[];
  /** 정리 문서 (제목·본문·받는 사람로 찾는다) */
  reports: {
    id: number;
    project_id: string;
    project_title: string;
    report_date: string;
    title: string | null;
    audience: string | null;
    frozen: boolean;
    snippet: string;
  }[];
  attachments: {
    id: number;
    project_id: string;
    project_title: string;
    orig_name: string;
    rel_path: string;
    size_bytes: number | null;
  }[];
  total: number;
}

export interface Report {
  id: number;
  project_id: string;
  report_date: string;
  title: string;
  author: string | null;
  audience: string | null;
  rel_path: string;
  doc_dir: string;
  covers_from: string | null;
  covers_to: string | null;
  frozen_at: string | null;
  frozen: boolean;
  entry_count: number;
  body?: string;
  /** 정리 뒤에 받은 지시 (TODO 107). 확정된 정리에서도 쓸 수 있다. */
  feedback?: string | null;
  /** 지시에 답한 날. 비어 있으면 아직 답하지 않은 지시다. */
  feedback_done?: string | null;
  /** 462 — 일 폴더(본문 속 그림 · 첨부 경로) */
  project_dir?: string | null;
}

export interface ReportCandidate {
  id: string;
  title: string;
  stage?: number | null;
  status: string;
  type: string | null;
  group: string | null;
  due_date: string | null;
  last_reported_at: string | null;
  /** 마지막으로 확정한 정리의 받는 사람·회의체. 날짜만으로는 정리 수준을 알 수 없다. */
  last_report_audience: string | null;
  /** 그 정리 문서. 눌러서 바로 열 수 있게 한다. */
  last_report_id: number | null;
  /** 담당자. 함께 돌아볼 일 표에서 거르기에 쓴다. */
  owners: string[];
  days_since_report: number | null;
  unreported_entries: number;
  latest_entry_date: string | null;
  never_reported: boolean;
  /** 착수일이 아직 오지 않았다 — 경과일을 숫자로 보여 주지 않는다 (TODO 70). */
  not_started: boolean;
}

export interface SpreadsheetPreview {
  orig_name: string;
  sheets: { name: string; rows: string[][]; images: string[] }[];
  truncated: boolean;
}


export interface Person {
  name: string;
  used?: number;
  /** 아직 끝나지 않은 일 중 이 사람이 담당인 수 (TODO 122) */
  unfinished?: number;
  /** 떠난 날. 비어 있으면 지금 있는 사람이다 (TODO 122) */
  left_on?: string;
  /** 전배 · 퇴사 (TODO 122) */
  left_reason?: string;
  /** 대표 (TODO 235) — 구성원 목록에 한 명 */
  leader?: boolean;
  /** 이 사람의 PC 주소 (TODO 233) — 여기서 연 화면은 이 사람으로 본다(담당 일의 진행일지 · 첨부 · 개요를 고친다) */
  ips?: string[];
  /** 일의 담당 말고 이 이름이 적힌 기록 수 — 면담 · 교육 · 경험 · 접수 리더 · 담당과 역할 (TODO 275) */
  records?: number;
  /** 화면에서 이름 칸을 고쳤으면 옛 이름 — 서버가 계정 · PC 주소를 물려준다 (TODO 275) */
  former?: string;
  /** 가정용 TODO 5 — 로그인했을 때의 역할 */
  role?: "admin" | "member" | "viewer" | "";
  /** 비밀번호를 정했나(해시는 오지 않는다) */
  has_password?: boolean;
  /** 2단계 인증을 켰는지만 (가정용 TODO 58) */
  has_second?: boolean;
}

/** 지금 누구인가 (TODO 233) — `/api/me` */
export interface Me {
  /** owner = 관리자(서버 PC) · leader = 대표(구성원 목록의 대표 IP, TODO 247) · member = 구성원 · viewer = 읽기 */
  /** 가정용 TODO 5 — leader = 로그인한 관리자 · family = 구성원 · viewer = 보기만 · guest = 로그인 전 */
  /** 가정용 TODO 41 — setup = 인터넷 서버에서 설치 열쇠로 연 처음 설정(로그인한 사람이 아니다) */
  role: "owner" | "leader" | "member" | "family" | "viewer" | "guest" | "setup";
  /** 가정용 TODO 70 — 이 사람의 쓰기가 남는 이름(서버 PC 는 대표 · 설정의 작성자). 👍 가 "내 것" 인지 */
  author?: string;
  /** 가정용 TODO 41 — 인터넷 서버 모드(서버 PC 가 없다: 모두 로그인, 대표가 가장 높다) */
  hosted?: boolean;
  /** 로그인해서 들어왔나 — 머리에 [로그아웃] */
  login?: boolean;
  name: string;
  /** 구성원이면 담당인 일 번호 — 그 일에서만 [수정] 이 선다 */
  projects: string[];
  /** 가정용 TODO 28 (기업용 454) — 이름으로 로그인한 사람의 맡은 일("내 일") · 담당은 아니지만 [담당과 역할]에 이름이 있는 일("참여") */
  mine?: string[];
  joined?: string[];
  /** 대표 · 구성원 PC 의 주소 — 머리의 "대표 · 10.x.x.x" (TODO 247) */
  ip?: string;
  /** 공유를 켰나 — 켰을 때만 서버 PC 머리에 "관리자" 를 보인다 */
  share?: boolean;
}

/** 오늘 바깥에서 접속한 주소 (TODO 233) — 설정 → 구성원 목록 */
export interface Visitor {
  ip: string;
  last_at: string;
  requests: number;
  /** 등록한 IP 면 그 사람, 아니면 빈칸 */
  name: string;
}

/** 구성원이 고친 것 한 줄 (TODO 233 ⑥) — 같은 날 같은 사람 · 일 · 무엇은 묶어 횟수로 */
export interface EditItem {
  at: string;
  name: string;
  action: string;
  project_id: string | null;
  project_title: string | null;
  entry_id: number | null;
  count: number;
  /** 대표가 노트북 IP 로 고친 것 (TODO 235 ②) */
  leader?: boolean;
  /** 305 — 이 줄의 첫 수정(시각 · 실제 시각 · 그 직전 보관본) · 본 것 표시의 열쇠 */
  first_at?: string;
  first_real?: string;
  first_base?: string;
  key?: string;
  /** 가정용 TODO 32 — 소식의 내용: 이 줄이 가리키는 일지(추가면 그때 쓴 일지들)의 제목 · 날짜 · 쓴 돈 */
  entries?: { id: number; title: string; date: string; spent: number | null; /** 가정용 TODO 37 — 본문 첫 줄 */ excerpt?: string }[];
  /** 가정용 TODO 70 — 👍 가 눌린 내 메모의 글(메모에 좋아요) */
  memo?: string | null;
  /** 가정용 TODO 76 — 가리키던 일지가 지금은 없다(지웠다). 일지로 잇지 않고 일만 연다 */
  gone?: boolean;
  /** 가정용 TODO 102 — 이 계정이 확인한 소식(서버에 적혀 있다) */
  seen?: boolean;
}

/** 구성원이 고친 곳 (TODO 305) — 고치기 전 보관본 ↔ 지금 */
export interface EditDiffLine { op: "same" | "add" | "del" | "old" | "new" | "gap"; text: string }
export interface EditDiff {
  kind: "diff" | "new" | "none" | "gone" | "files";
  lines: EditDiffLine[];
  added: number;
  changed: number;
  removed: number;
  base_at: string;
  before: string;
  others: string[];
  new_entries: { id: number; title: string; date: string; lines: string[] }[];
}

export interface AppSettings {
  /** 설정의 작성자 칸 — 구성원 목록에서 대표를 고르면 쓰지 않는다 (TODO 235) */
  author: string;
  /** 구성원 목록의 대표 (TODO 235). 있으면 서버 PC 에서 쓴 기록의 작성자는 이 이름 */
  leader?: string;
  /** 설정 파일에서 읽지 못해 기본값을 쓰는 열쇠 — "*" 는 파일 전체 (TODO 163, 읽을 때만 온다) */
  unreadable?: string[];
  /** 일의 속성별 진행일지 서식. "" 키가 공통 서식. */
  entry_templates: Record<string, string>;
  /** 정리 초안 서식. {summary} 자리에 미정리 진행일지가 들어간다. */
  report_template: string;
  /** 가족 구성원 (설정 파일에 저장되는 원본) */
  people: Person[];
  /** 일 번호의 번호 앞 코드. 비우면 2026-001. */
  project_code: string;
  /** 가족 주간 정리 요일 (0=월 … 6=일). 정리 예정일과 알림이 함께 따라간다. */
  report_weekday: number;
  /** 369 — 정리 기준 주기(일) */
  report_cycle_days?: number;
  /** 자동 백업 폴더. 비면 꺼진 것이다. */
  backup_dir: string;
  /** 가정용 TODO 35 S3 — 둘째 백업 위치 */
  backup_dir2?: string;
  /** 335 — 첨부 한 개의 최대 크기(MB), 기본 2048 */
  attach_max_mb?: number;
  /** 업데이트 폴더 (TODO 298) — 비우면 설치 폴더의 updates */
  update_dir?: string;
  backup_keep: number;
  /** 주 단위로 남길 벌 수 (TODO 119) */
  backup_keep_weekly: number;
  /** 월 단위로 남길 벌 수 (TODO 119) */
  backup_keep_monthly: number;
  backup_every_hours: number;
  /** AI 요약 프롬프트의 앞뒤에 붙일 글 (TODO 71). 도구가 AI 를 부르지는 않는다. */
  ai_prompt_prefix: string;
  ai_prompt_suffix: string;
  /** 일의 분류 넷의 목록. null 이면 기본 목록을 쓴다 (TODO 136) */
  classifications: Record<string, string[]> | null;
  /** 자동 백업에서 첨부를 빼고 문서만 (TODO 202 · 197 ③) — 서버가 아직 모르면 없다 */
  backup_skip_assets?: boolean;
  /** 이전 버전을 남기지 못한 문서 (TODO 206 ㉕) — 읽을 때만 온다 */
  version_keep_failures?: VersionKeepFailure[];
}

/** 이전 버전 보관에 실패한 문서 하나 (TODO 206 ㉕) */
export interface VersionKeepFailure {
  path: string;
  reason: string;
  at?: string;
}

/** `/api/health` — 설정 › 점검 (TODO 204 · 206). 새 칸은 서버가 아직 안 줄 수도 있어 모두 선택 */
export interface Health {
  status: string;
  vault?: string;
  /** 첨부 전체 용량 · 개수 (TODO 204 · 197 ③) */
  attachments_total_bytes?: number;
  attachments_count?: number;
  version_keep_failures?: VersionKeepFailure[];
  /** 큰 작업 파일(백업 · 되살리기) 자리 · 그 드라이브의 남은 자리 (TODO 267) */
  workspace?: { work_dir: string; free_bytes: number | null };
}

/** 전체 백업 작업 (TODO 266) */
export interface BackupJob {
  id: string;
  assets: boolean;
  state: "running" | "done" | "error" | "cancelled";
  files_done: number;
  files_total: number;
  bytes_done: number;
  bytes_total: number;
  elapsed: number;
  eta: number | null;
  error: string;
  filename: string;
  size: number;
}
/** 되살리기 작업 (TODO 268) — 단계별 진행 */
export type RestoreStage = "check" | "safety" | "extract" | "swap" | "index";
export interface RestoreJob {
  id: string;
  state: "running" | "done" | "error" | "cancelled";
  stage: RestoreStage;
  stages: RestoreStage[];
  stages_done: RestoreStage[];
  cancellable: boolean;
  files_done: number;
  files_total: number;
  bytes_done: number;
  bytes_total: number;
  elapsed: number;
  eta: number | null;
  error: string;
  result: RestoreResult | null;
}
/** 지금 도는 오래 걸리는 일 (TODO 268 — /api/running) */
export interface RunningTask {
  id: string;
  label: string;
  key: string;
  phase: string;
  state: "running" | "done" | "error";
  done: number;
  total: number;
  bytes_done: number;
  bytes_total: number;
  elapsed: number;
  eta: number | null;
}
export interface BackupEstimate {
  files: number;
  bytes: number;
  docs_bytes: number;
  assets_bytes: number;
  free_bytes: number | null;
  work_dir: string;
}

export interface TrashItem {
  trash_name: string;
  kind: string | null;
  kind_label: string | null;
  label: string;
  project_id: string | null;
  deleted_at: string | null;
  origin: string | null;
  restorable: boolean;
  is_folder: boolean;
  /** 함께 옮긴 첨부의 이름 (TODO 218) — 기록을 지울 때 그 기록에만 쓰인 첨부. 되돌리면 함께 돌아온다 */
  attachments?: string[];
}

export interface DashboardCount {
  key: string;
  label: string;
  count: number;
}

/** 메인 상단 대시보드. 지금 무엇을 봐야 하는지만 담는다. */
export interface Dashboard {
  total: number;
  statuses: DashboardCount[];
  types: DashboardCount[];
  /** 담당자별 일의 수. 한 일에 여러 명일 수 있어 합이 total 보다 클 수 있다. */
  owners: DashboardCount[];
  due_soon: number;
  due_soon_days: number;
  overdue: number;
  report_date: string;
  /** 지금 보고 있는 연도 (없으면 전체) */
  year: string | null;
  /** 그 연도 밖인데 아직 끝나지 않은 일의 수 — 걸러 두면 숨는다 */
  other_year_active: number;
  /** 오늘이 선정일·정리일일 때만 채워진다. 매일 뜨면 곧 안 보게 된다. */
  reminder: ReportReminder | null;
  /** 화면에 세우는 상위 몇 건. 개수를 말할 때 이것을 세면 안 된다 */
  candidates: ReportCandidate[];
  /** 자르기 전 **전체** 후보 수 (TODO 82). "N건 보기"는 이 수를 쓴다 */
  candidate_total: number;
}

/** 아직 확정되지 않은 정리 한 건. 배너와 함께 돌아볼 일 화면이 여기로 곧장 간다 (TODO 91). */
export interface OpenDraft {
  id: number;
  project_id: string;
  project_title: string;
  audience: string | null;
  /** 함께 돌아볼 일의 확정 대기 카드는 모든 날짜의 초안을 세우므로 날짜가 함께 온다 (TODO 103-A) */
  report_date?: string;
  overdue_days?: number;
}

/** 정리 주기 알림 (T12). */
export interface ReportReminder {
  /** select = 오늘 고르는 날, report = 오늘 정리하는 날 */
  phase: "select" | "report";
  report_date: string;
  /** 그 날짜로 만들어 둔 초안 수 */
  drafts: number;
  /** 그 초안들이 무엇인지. 개수만으로는 갈 곳을 만들 수 없다 (최대 10건) */
  draft_items: OpenDraft[];
  /** 그 날짜로 이미 확정한 정리 수 */
  done: number;
  /** 아직 정리에 담기지 않은 진행일지를 가진 일의 수 */
  pending: number;
}

/** 일을 가로질러 본 정리 한 건 (T13). 본문은 담지 않는다. */
export interface ReportHistoryItem {
  id: number;
  project_id: string;
  project_title: string;
  project_status: string;
  project_type: string | null;
  report_date: string;
  title: string | null;
  audience: string | null;
  author: string | null;
  frozen_at: string | null;
  frozen: boolean;
  covers_from: string | null;
  covers_to: string | null;
  entry_count: number;
  excerpt: string;
  /** 지시가 적혀 있고 아직 답하지 않았다 (TODO 107) */
  feedback_open?: boolean;
}

/** 지난 정리 대비 변경분 (T11). */
export interface ReportDiff {
  previous: { id: number; report_date: string; title: string | null; audience: string | null } | null;
  added: number;
  removed: number;
  lines: { kind: "add" | "del" | "same" | "gap"; text: string }[];
}

/** 일 번호 일괄 변경 미리보기. */
export interface RenumberPlan {
  code: string;
  total: number;
  changes: {
    id: string;
    title: string;
    new_id: string;
    dir_name: string;
    new_dir_name: string;
    renumbered: boolean;
  }[];
  skipped: { id: string; title: string; skip: string }[];
}

/** 오류 기록 한 줄. 일 내용은 담기지 않는다 — 동작과 오류 종류뿐이다. */
/** 깨진 첨부 링크 정리 결과 (TODO 116). applied=false 면 세기만 한 것이다. */
export interface LinkFixReport {
  applied: boolean;
  documents: {
    project_id: string;
    project_title: string;
    kind: "overview" | "entry" | "report";
    rel_path: string;
    links: number;
    frozen: boolean;
    /** 507 — 다른 일의 첨부를 가리키던 링크(이 일로 복사해 고침) */
    cross?: boolean;
  }[];
  document_count: number;
  link_count: number;
  /** 507 — 다른 일의 첨부를 가리키던 링크 수 · 그 가운데 삭제 보관함에서 찾은 수 · 어디에도 없어 못 고친 것 */
  cross_links?: number;
  cross_from_trash?: number;
  cross_missing?: { project_id: string; project_title?: string; rel_path: string; link: string }[];
  /** 확정된 정리라 건너뛴 문서 수 — 포함하겠다고 하면 0 이 된다 */
  skipped_frozen: number;
}

export interface ErrorEntry {
  at: string;
  /** 실패한 동작. 예: "PATCH /api/reports/3" */
  action: string;
  status: number | null;
  error: string | null;
  detail: string | null;
  /** 실패 직전에 한 동작 3개. "왜 그 상태가 됐는지"의 단서다. */
  trail: string[];
}

/** 한 문서의 이전 버전 한 벌 (TODO 37-1). */
export interface DocumentVersion {
  /** 파일 이름이자 시각 키 (2026-09-03_142205) */
  stamp: string;
  /** 사람이 읽는 시각 */
  saved_at: string;
  size_bytes: number;
  /** 그 다음 저장이 본문을 바꿨는가 — 아니면 정보(일 이름·상태 …)만 바뀐 저장이다 (TODO 152) */
  body_changed?: boolean;
}

/** 자동 백업 현황 (T21). */
export interface BackupStatus {
  directory: string;
  enabled: boolean;
  /** 폴더에 실제로 닿는가 (네트워크 드라이브가 끊겼을 수 있다) */
  reachable: boolean;
  /** 층을 합쳐 남기는 수 (TODO 119) */
  keep: number;
  keep_daily: number;
  keep_weekly: number;
  keep_monthly: number;
  every_hours: number;
  count: number;
  /** 폴더 전체 용량. 화면에 세우는 몇 개가 아니라 전부를 더한 값이다 */
  total_bytes: number;
  /** 가장 오래된 백업의 날짜 — 되돌릴 수 있는 범위 */
  oldest: string | null;
  recent: { name: string; size_bytes: number; at: string }[];
  /** 336 — skipped: 백업하는 동안 옮겨져 다시 써도 빠진 파일 수 */
  last: { at: string; ok: boolean; file?: string; error?: string; skipped?: number; verified?: boolean } | null;
  /** 가정용 TODO 35 S2 — 가장 새 백업을 열어 본 결과(한 달에 한 번 저절로 · [지금 점검]) */
  check?: BackupCheck | null;
  check_every_days?: number;
  /** S3 — 백업 폴더가 데이터와 같은 디스크에 있다(그 디스크가 고장 나면 함께 사라진다) */
  same_disk?: boolean;
  /** S3 — 둘째 백업 위치. 정하지 않았으면 null */
  second?: {
    directory: string; reachable: boolean; count: number; same_disk: boolean;
    last: { ok: boolean; at: string; file?: string; error?: string } | null;
  } | null;
  /** 가정용 TODO 41 — 인터넷 서버 모드: 백업 자리 · 벌 수가 고정이고, 서버 디스크의 남은 자리와 서버 밖 백업(내려받기) 현황이 온다 */
  hosted?: boolean;
  disk?: { free_bytes: number; total_bytes: number } | null;
  download?: { downloaded_at: string | null; days: number | null; due: boolean; remind_days: number };
}

/** 가정용 TODO 41 — 처음 설정(인터넷 서버 모드) */
export interface SetupState {
  hosted: boolean;
  /** 로그인할 수 있는 대표가 아직 없다 */
  needed: boolean;
  /** 서버에 설치 열쇠가 설정되어 있다 */
  available: boolean;
  /** 설치 열쇠를 넣었다(2시간) */
  unlocked: boolean;
}
export interface SetupPerson {
  name: string;
  role: "admin" | "member" | "viewer";
  has_password: boolean;
  has_second?: boolean;
}

export interface BackupCheck { at: string; ok: boolean; reason?: string; file?: string; files?: number; docs?: number; message?: string }

/** 홈(첫 화면) 집계 (TODO 56). 연도 기준이 둘이라는 점은 home.py 주석 참고. */
export interface HomeTeam {
  /** 346 — 기한 준수율: 그 해에 끝낸 일 중 마감이 있던 것 · 처음 마감일까지 끝낸 것 · 마감을 미룬 것 */
  on_time?: { done_with_due: number; on_time: number; moved: number };
  total: number;
  done: number;
  in_progress: number;
  /** 확정된 정리의 수. 연도는 **정리일** 기준이다. */
  reports: number;
  /** 만원. 기대와 실증을 절대 합치지 않는다 — 합치면 확정 여부를 알 수 없다. */
  effect_expected: number;
  effect_verified: number;
  /** 그 금액이 **몇 건에서 나왔는지**. 없으면 화살표가 달성률로 읽힌다 (TODO 86) */
  /** 금액으로 관리하는 일의 수 — total 과 같으면 비대상이 없다 (TODO 125) */
  effect_managed?: number;
  effect_expected_projects?: number;
  effect_verified_projects?: number;
  /** 쓴 돈 합계 가운데 진행 중인 일의 중간 결산 — 금액 · 건수 (TODO 217) */
  effect_verified_interim?: number;
  effect_verified_interim_projects?: number;
  /** 완료일 기준으로 센 완료 수 (TODO 104). done 은 번호의 연도 기준이라 둘이 다르다. */
  done_in_year?: number;
  /** 그 해에 새로 착수한 일 — 번호의 연도 (TODO 181) */
  new?: number;
  /** 완료했는데 쓴 돈을 안 적은 일의 수 (TODO 106-C) */
  done_unverified?: number;
}

export interface HomeMember extends HomeTeam {
  name: string;
  /** 상태 여섯 칸 (예정·검토중·진행중·보류·완료·중단). 합은 total 과 같다. */
  by_status: Record<string, number>;
  /** 연도와 무관한 실제 마지막 정리일 */
  last_reported_at: string | null;
}

/** 속성별·그룹별 표의 한 줄. 두 표는 **같은 모양**이다 (TODO 90). */
export interface HomeSlice {
  key: string;
  label: string;
  count: number;
  /** 구성원별과 **같은 모양**이다. 한 화면에서 같은 것을 다르게 세지 않는다. */
  by_status: Record<string, number>;
  done: number;
  effect_expected: number;
  effect_verified: number;
}

/** 성격별·분류별 표의 한 줄 (TODO 136). 목록으로 이어 줄 거르기 조건을 서버가 함께 준다 —
 * *미지정* 줄은 "스마트과제인데 비어 있는 것" 이라 조건이 둘이다. 세는 곳과 거르는 곳이 같아야 한다. */
export interface HomeClassSlice extends HomeSlice {
  listed: boolean;
  filter: Record<string, string>;
}

/** 일 × 월 표의 재료 (TODO 77). 열두 칸으로 나누는 일은 화면이 한다. */
export interface MonthGrid {
  /** 줄 = (그 해 번호의 일) ∪ (그 해에 정리가 있었던 일). 정리 불필요 일은 빠진다 */
  projects: { id: string; title: string; status: string }[];
  reports: { id: number; project_id: string; date: string; audience: string | null }[];
  /** 정리 불필요로 표시해 뺀 일의 수 — 몇 건이 빠졌는지 화면이 밝힌다 */
  skipped: number;
}

export interface Home {
  year: string | null;
  years: string[];
  today: string;
  /** 반기·분기 (TODO 110). 연도 전체면 null. 날짜가 있는 숫자만 이것을 따른다 */
  period: string | null;
  this_week: {
    report_date: string;
    candidates: number;
    due_soon: number;
    overdue: number;
    stale: ReportCandidate[];
    /** 오래 방치된 일의 **자르기 전** 수 — 위 목록은 앞의 몇 건이다 (TODO 103-B) */
    stale_total: number;
    /** 마무리하지 않은 정리 수 — 날짜를 가리지 않는다 (TODO 101) */
    drafts: number;
    /** 그중 **정리일이 이미 지난** 것 — 진짜 밀린 것이다 */
    drafts_overdue: number;
    /** 앞의 몇 건. 건수를 말할 때 이 길이를 세면 안 된다 */
    draft_items: UnfinishedDraft[];
    /** 일마다 다음 할 일 — 최근 진행일지의 계획 칸 (TODO 112). 앞의 몇 건 */
    plans: HomePlan[];
    plans_total: number;
    /** 떠난 담당자가 남아 있는 끝나지 않은 일 (TODO 122). 건수는 **일의 수** 다 */
    owner_gaps: OwnerGap[];
    owner_gaps_total: number;
    /** 334 — 답하지 않은 지시사항(오래된 것 먼저, 앞 몇 건) */
    feedback_open?: OpenFeedback;
    /** 365 — 답하지 않은 구성원의 완료 · 보류 요청 */
    member_requests?: MemberRequestItem[];
    /** 345 — 일지 속 남은 할 일(끝나지 않은 일) */
    open_tasks?: { total: number; projects: number; items: OpenTask[] };
    /** 347 — 재검토일이 지난 보류 일 */
    hold_review?: { total: number; items: { id: string; title: string; review_on: string; hold_reason: string }[] };
    /** 가정용 TODO 82 (기업용 513) — 시작일이 지난 예정 일([진행 중으로] · [시작일 미루기]) */
    start_due?: { total: number; items: { id: string; title: string; start_date: string; days: number; owners: string[] }[] };
    /** 가정용 TODO 13 — 예산의 80% 를 넘게 쓴 끝나지 않은 일 */
    budget_alerts?: { total: number; items: { id: string; title: string; effect_expected: number; effect_verified: number; percent: number }[] };
    /** 가정용 TODO 20 — 30일 안에 마감(kind=due) · 시작(kind=start, 예정 일)하는 일. days 는 오늘부터 남은 날 */
    upcoming?: { total: number; week: number; days: number; items: { id: string; title: string; date: string; days: number; kind: "due" | "start"; repeat: string }[] };
  };
  team: HomeTeam;
  /** 가정용 TODO 18 — 달별 쓴 돈(진행일지에 적은 쓴 돈만). by_type · by_cost 는 그 달의 순액 */
  spent_by_month?: {
    months: { month: string; spent: number; income: number; entries: number; by_type: Record<string, number>; by_cost: Record<string, number> }[];
    types: string[];
    costs: string[];
    total: number;
    income: number;
  };
  /** 최근 몇 해를 나란히. 왼쪽이 과거다. */
  /** 일이 있는 모든 해 — 지난해 · 올해 · 미래 (TODO 228). 왼쪽이 과거다 */
  compare: (HomeTeam & { year: string; when?: "past" | "current" | "future" })[];
  /** 담당 중복 포함 — 합이 team 보다 클 수 있다 */
  members: HomeMember[];
  types: HomeSlice[];
  /** 그룹(주제)별. 속성별과 같은 모양이고, 자유 입력이라 수가 늘 수 있다 (TODO 90) */
  groups: HomeSlice[];
  /** 성격별 · 분류별 (TODO 136) */
  natures: HomeClassSlice[];
  /** 스마트과제가 아닌데 성격 · 분류가 적힌 일의 수 (TODO 229) */
  classified_outside?: { nature: number; category: number };
  categories: HomeClassSlice[];
  /** 하는 방법별 (가정용 TODO 53) — 옛 서버는 보내지 않는다 */
  deliveries?: HomeClassSlice[];
  /** 예산을 비용구분으로 나눈 것 — 적힌 일만 (TODO 136) */
  effect_by_cost: { key: string; count: number; effect_expected: number; effect_verified: number }[];
}

// ── 일 접수 풀 (TODO 136) ────────────────────────────────────────────────

/** 대체 담당자를 정해야 하는 일 한 줄 (TODO 122). */
export interface OwnerGap {
  id: string;
  title: string;
  status: string;
  owner: string;
  left_reason: string;
  left_on: string;
}

/** 홈에 서는 일마다 다음 할 일 (TODO 112). */
export interface HomePlan extends NextPlan {
  project_id: string;
  project_title: string;
}

/**
 * 일 번호의 연도를 착수년도에 맞추기 (TODO 95).
 *
 * 옮길 것이 없으면 `new_id` 가 null 이고 `reason` 이 왜 그런지 말한다
 * ("이미 맞습니다." · "시작일이 비어 있습니다." · "번호 형태가 아니라 옮길 수 없습니다.").
 */
export interface YearFix {
  id: string;
  title?: string;
  new_id: string | null;
  dir_name?: string;
  new_dir_name?: string;
  start_date?: string;
  from_year?: string;
  to_year?: string;
  /** 옮겨 갈 해에 그 번호가 이미 있어서 일련번호까지 밀린 경우 */
  renumbered?: boolean;
  reason: string | null;
  done?: boolean;
}

/** 폴더 하나 (TODO 97). */
export interface FolderEntry {
  name: string;
  path: string;
}

/**
 * 그 자리에서 보이는 폴더들 (TODO 97).
 *
 * `path` 가 비면 처음 자리(드라이브·내 폴더)다. `parent` 가 빈 문자열이면 한 단계 위가
 * 처음 자리라는 뜻이고, null 이면 이미 처음 자리다.
 */
export interface FolderListing {
  path: string;
  parent: string | null;
  /** 그 폴더에 쓸 수 있나 — 백업 폴더는 쓸 수 있어야 뜻이 있다 */
  writable: boolean;
  folders: FolderEntry[];
  /** 폴더가 너무 많아 앞의 것만 실었다 */
  truncated: boolean;
}

/** 설정에서 다루는 일의 속성 한 줄 (TODO 100). */
export interface ProjectTypeRow {
  /** 일 파일에 남는 값. 새 줄은 비어 있고 저장할 때 서버가 이름에서 짓는다. */
  key: string;
  /** 화면에 보이는 이름. 고쳐도 일이 속성을 잃지 않는다. */
  label: string;
  /** 이 속성을 쓰는 일의 수 — 0건일 때만 뺄 수 있다. */
  count: number;
}

/** 쓰다 만 정리 한 건 (TODO 101). 홈이 그 편집기로 곧장 데려간다. */
export interface UnfinishedDraft {
  id: number;
  project_id: string;
  project_title: string;
  audience: string | null;
  report_date: string;
  /** 정리일이 지났으면 며칠이나 지났는지. 아직 안 지났으면 0 */
  overdue_days: number;
}


/** 다년도 일의 줄기 (TODO 172) — 앞 단계들(오래된 것부터) · 바로 다음 단계 · 이 일의 단계 번호 */
export interface LineageItem {
  id: string;
  title: string | null;
  status: string | null;
  start_date?: string | null;
  /** 기간의 끝 — 끝난 일은 끝낸 날, 아니면 마감일 (TODO 176) */
  end_date?: string | null;
  /** 보관함에 있거나 찾을 수 없는 일 */
  missing?: boolean;
  /** 지금 보고 있는 일 */
  here?: boolean;
}
export interface Lineage {
  /** 이 일의 단계 — 이어진 일이 없으면(단년도) null */
  stage: number | null;
  /** 이어진 일 전부를 단계별로 — 한 단계에 여럿일 수 있다 */
  stages: { stage: number; items: LineageItem[] }[];
  predecessors: string[];
  successors: string[];
}

/** 로드맵 (TODO 174) — 선행으로 이어진 줄기 하나의 일 한 줄 */
export interface RoadmapProject {
  id: string;
  title: string | null;
  status: string | null;
  type?: string | null;
  group?: string | null;
  owners?: string[];
  start_date?: string | null;
  due_date?: string | null;
  completed_at?: string | null;
  /** 막대의 끝 — 끝난 일은 끝낸 날, 아니면 마감일 */
  end_date?: string | null;
  effect_expected?: number | null;
  effect_verified?: number | null;
  stage: number;
  predecessors: string[];
  successors: string[];
  /** 보관함에 있거나 찾을 수 없는 선행 */
  missing: boolean;
}

export interface RoadmapWarning {
  project_id: string;
  kind: "overdue" | "pred_dropped" | "missing" | "pred_open" | "no_dates" | "next_open";
  level: "warn" | "info";
  text: string;
}

export interface RoadmapLineage {
  key: string;
  title: string;
  state: "active" | "planned" | "ended";
  stage_count: number;
  current_stage: number | null;
  start_date: string | null;
  end_date: string | null;
  effect_expected: number;
  effect_verified: number;
  projects: RoadmapProject[];
  warnings: RoadmapWarning[];
}

export interface Roadmap {
  today: string;
  lineages: RoadmapLineage[];
  summary: { lineages: number; projects: number; active: number; warn: number; next_open: number };
}

// ── TODO 214 — 서버가 새로 주는 칸 (아직 안 올 수도 있다, 인터페이스 합치기) ─────────────
export interface Meta {
  /** 금액 확인 기준선 (D4, 만원). 0 이면 묻지 않는다 · 없으면 100 */
  effect_confirm_over?: number | null;
}
export interface Entry {
  /** 저장은 했지만 알릴 것 — 이 일의 기간 밖 날짜 등 (D5) */
  warnings?: string[];
}

// ── TODO 214 · 216 사람 · 면담 · 설정 (화면 2) — 서버가 새로 주는 칸, 아직 안 올 수도 있다 ─────────────
export interface AppSettings {
  /** 금액 확인 기준선 (D4, 만원). 0 이면 묻지 않는다 · 없으면 100 */
  effect_confirm_over?: number | null;
}

/** 입력 확인으로 돌려보낸 요청 한 건 (TODO 216) — 고장이 아니라 "최근 오류" 에 세우지 않는다 */
export interface InputRejection {
  at: string;
  action: string;
  detail: string | null;
}

/** `/api/errors` — 고장(items)과 입력 확인(inputs)을 따로 (TODO 216) */
export interface ErrorListing {
  items: ErrorEntry[];
  keep_months: number;
  input_count?: number;
  input_today?: number;
  inputs?: InputRejection[];
}

// TODO 214 D2 · 217 — 목록 줄이 실어 오는 "세는 금액"(예산 관리 안 함은 0, 진행 중인 일의 중간 결산은 센다). 합계 줄이 홈과 같은 수를 더하게
export interface Project {
  effect_counted_expected?: number | null;
  effect_counted_verified?: number | null;
}

// ── TODO 237 — 담당과 역할 · 금액 아닌 성과 ─────────────────────────────────────
/** 한 사람의 역할 · 맡은 부분 · 담당 기간 · 회고(내가 한 일 · 결과). 구성원이 나중에 업무 이력 · 성과를 정리할 재료 */
export interface Contribution {
  name: string;
  /** 주관 · 참여 · 지원, 비어 있을 수 있다 */
  role: string;
  part: string;
  from: string | null;
  to: string | null;
  did: string;
  result: string;
  /** 기술 · 도구 (TODO 239) */
  skills: string[];
  /** 기록이 없어 시작일부터로 읽은 줄 */
  derived: boolean;
  /** 지금 담당인가 — 아니면 예전 담당 */
  current: boolean;
}
export interface Project {
  /** 금액 아닌 성과 한 줄 — "작업 시간 40% 단축" */
  outcome?: string | null;
  /** 상세 조회에서만 */
  contributions?: Contribution[];
  /** 가족 안에서 쓴 기술 · 도구 — 많이 쓴 것부터 (상세 조회에서만, TODO 239) */
  known_skills?: string[];
}
export interface RetroDue {
  name: string;
  items: { id: string; title: string; completed_at: string }[];
}

// ── TODO 238 — 사람별 이력 ───────────────────────────────────────────────────
export interface PersonProject {
  id: string;
  title: string;
  status: string;
  /** 맡기 시작한 해 */
  year: string;
  from: string | null;
  /** 담당 끝 · 일 완료일 — 없으면 아직(화면이 "지금") */
  to: string | null;
  current: boolean;
  derived: boolean;
  role: string;
  part: string;
  did: string;
  result: string;
  skills: string[];
  outcome: string;
  effect_expected: number | null;
  effect_verified: number | null;
  no_effect: boolean;
}
// ── TODO 242 — 구성원의 내 할 일 · 인정 한 줄 · 정리 횟수 ──────────────────────────
export interface Contribution {
  /** 대표의 인정 한 줄 — 그 사람과 대표에게만 온다(다른 사람에게는 빈 글) */
  praise?: string;
  praise_at?: string | null;
  /** 중간 성과 — 날짜 + 한 줄, 날짜 순 (TODO 243) */
  milestones?: Milestone[];
}
export interface Milestone {
  date: string;
  text: string;
}
/** 성과 후보 일지 — `★성과` 태그가 붙은 진행일지 (TODO 243) */
export interface StarEntry {
  id: number;
  date: string;
  title: string;
  author: string;
  first_line: string;
}
export interface Project {
  /** 상세 조회에서만 — 성과 후보 일지 */
  star_entries?: StarEntry[];
}
export interface PersonProject {
  milestones?: Milestone[];
  star_entries?: StarEntry[];
  praise?: string;
  praise_at?: string | null;
  /** 확정한 정리에 올라간 횟수 */
  reports?: number;
}
export interface MyWorkProject {
  id: string;
  title: string;
  status: string;
  role: string;
  due_date: string | null;
  days_left: number | null;
  last_entry: string | null;
  days_since_entry: number | null;
  /** 진행중 · 검토중인데 마지막 일지가 stale_days 를 넘었다 */
  stale: boolean;
  /** 337 — 마지막 정리 뒤 며칠 · 정리 뒤 쓴 일지 수. null 이면 "정리 불필요" 로 정한 일 */
  report?: { last_reported_at: string | null; days_since_report: number | null; unreported_entries: number; never_reported: boolean } | null;
}
export interface MyWork {
  name: string;
  projects: MyWorkProject[];
  retro_due: { id: string; title: string; completed_at: string }[];
  praises: { project_id: string; title: string; praise: string; praise_at: string | null; new: boolean }[];
  stale_days: number;
  /** 337 — 다음 정리 예정일(설정의 정리 요일) */
  next_report_date?: string;
}

export interface DoneSummary {
  start: string | null;
  end: string | null;
  months: number | null;
  entries: number;
  reports: number;
  people: number;
  milestones: number;
  outcome: string;
  effect_verified: number | null;
}
export interface Project {
  done_summary?: DoneSummary | null;
}
export interface PersonProject {
  /** 개요의 배경 · 목표 — STAR 의 상황 · 일 */
  context?: { background: string; goal: string };
}
export interface MyWork {
  recent_done?: { id: string; title: string; completed_at: string }[];
  /** 334 — 내 일에 받은 지시 중 아직 답하지 않은 것 */
  feedback_open?: OpenFeedback;
  /** 370 — 내 일의 일지에 대표가 남긴, 아직 답하지 않은 메모 */
  memos_open?: EntryMemoItem[];
  /** 가정용 TODO 109 — 내가 받은, 아직 확인하지 않은 확인 부탁 */
  asks_open?: { entry_id: number; entry_title: string; date: string; project_id: string; project_title: string; by: string; at: string; note: string }[];
}

/** 370 — 답을 기다리는 대표 메모 */
export interface EntryMemoItem {
  entry_id: number;
  project_id: string;
  project_title: string;
  entry_title: string;
  entry_date: string;
  memo: string;
  memo_date: string;
  memo_by: string;
  /** 그 메모가 일지의 메모 · 답 줄 가운데 몇 번째인가 (가정용 TODO 38 — 일지 하나에 답할 메모가 여럿일 수 있다) */
  index?: number;
}

/** 371 — 일 하나 되살리기: ZIP 안의 일 */
export interface RestoreProjectItem {
  key: string;
  id: string;
  title: string;
  status: string;
  files: number;
  exists: boolean;
  current_title: string | null;
}

/** 전체 백업 ZIP 살펴보기 (TODO 246) */
export interface RestoreCounts {
  projects: number;
  people: number;
  intakes: number;
  assets: number;
}
export interface RestoreReport extends RestoreCounts {
  token: string | null;
  filename: string;
  date: string | null;
  files: number;
  bytes: number;
  zip_bytes: number;
  settings: boolean;
  with_assets: boolean;
  wrapped: string | null;
  ok: boolean;
  problems: string[];
  current: RestoreCounts & { has_data: boolean };
}
export interface RestoreResult {
  projects: number;
  people: number;
  intakes: number;
  files: number;
  problems: { path: string; reason: string }[];
  safety_backup: string | null;
  backup_dir_missing: string | null;
  /** 가정용 TODO 42 — 인터넷 서버에서 되살린 대표. 이 사람의 비밀번호 · 로그인 · 대표 역할은 백업의 것으로 바뀌지 않았다 */
  kept_login?: string | null;
}

// ── 구성원별 경험 (TODO 257 · 253 의 2단계) ─────────────────────────────────────
export interface ExperienceQuant {
  metric: string;
  value: string;
  baseline: string;
  baseline_kind: "비교" | "집계" | "조건" | "미확인";
  when: string;
}
export interface ExperienceSkill {
  axis: "기술" | "업무" | "리더십" | "문제해결";
  name: string;
}
export interface SkillEntry {
  axis: ExperienceSkill["axis"];
  name: string;
  aliases: string[];
  /** 축 아래 중분류 (TODO 284 2단계) — 가족 역량 지도가 묶어 보인다 */
  group?: string;
}
/** 연말 회고 카드 (TODO 285) */
export interface YearCardProject {
  id: string; title: string; status: string; role: string; did: string; result: string; praise: string; done_this_year: boolean;
  /** 286 — 원본 줄(담당과 역할 · 경험)과 카드에 나갈 두 줄 */
  did_lines: string[]; result_lines: string[]; did_lines_card?: string[]; result_lines_card?: string[]; /** 311 */ title_card?: string; edited?: boolean; skills: string[];
}
export interface YearCard {
  name: string; year: string; leader: boolean;
  numbers: { projects: number; done: number; milestones: number; activities: number; hours: number; reports: number;
    /** 311 — 함께한 동료 · 부서 */ colleagues?: number; partners?: number; colleague_names?: string[]; partner_teams?: string[] };
  /** 311 — 서명 줄 날짜(카드마다, 비면 signed_default) */ signed_on?: string; signed_default?: string;
  new_skills: string[]; candidates: YearCardProject[]; picked: YearCardProject[]; chosen: string[];
  skills: string[]; tools: string[]; skill_options: string[]; tool_options: string[];
  message: string; headline: string; updated_at: string; saved: boolean; missing: string[]; signer: string;
}
/** 체험 자료 · 내 자료 (TODO 295) */
export interface ModeStatus {
  mode: "demo" | "mine"; fixed: boolean; vault: string; mine_dir: string; demo_ready: boolean; choose: boolean;
  job: { running: boolean; target: string; stage: string; done: number; total: number; error: string; finished: string };
}

/** 업데이트 (TODO 298) */
/** 업데이트 전 백업 (TODO 301) */
export interface UpdateCheck { enabled: boolean; reachable: boolean; directory: string; today: { at: string; file: string } | null; expected_bytes: number; free_bytes: number | null; enough: boolean | null }
export interface UpdateJob { state: "idle" | "backup" | "starting" | "restarting" | "scheduled" | "error"; name?: string; backup?: boolean; error?: string; data_backup?: string; restarting?: boolean; progress?: RunningTask | null }
export interface UpdateResult { ok: boolean; action?: string; from?: string; to?: string; at: string; error?: string; by?: string; data_backup?: string }
export interface UpdateStatus {
  folder: string; reachable: boolean; current: string; newest: string; configured: string; supervised: boolean; rollback: boolean;
  items: { name: string; file: string; size: number; newer: boolean; current: boolean; problem: string; has_sha: boolean }[];
  last: UpdateResult | null; history: UpdateResult[];
  /** 302 — 설치 폴더의 updates 인가(아니면 공유 폴더 — zip 을 옮기지 않음) · 쓰는 공간 */
  local?: boolean;
  /** 302 — 이번에 정리한 것 · 지우지 못한 것(까닭) */
  tidy?: { removed: string[]; errors: string[] };
  usage?: { applied: number; applied_bytes: number; rollback: number; rollback_bytes: number; keep_applied: number; keep_rollback: number };
}


export interface SuccessionPlan {
  id: string; kind: "역량" | "보유 기술"; name: string; holders: string[]; learner: string; way: string; due: string; note: string;
  state: "진행" | "됨" | "그만둠"; made: string; done_at?: string; done_by?: string; evidence?: { id: string; title: string }; overdue?: boolean;
}
/** 지금 고치는 중 (TODO 317) — 다른 창에서 같은 글을 편집기로 열어 둔 사람 */
export interface PresencePerson { name: string; minutes: number }
/** 318 — 먼저 연 사람(잠금을 쥔 창) */
export interface PresenceHolder { name: string; minutes: number; idle_minutes: number }

// ── TODO 325 — 내용 지문으로 부딪힘 보기 ─────────────────────────────────────────
export interface Project {
  /** 개요 본문의 지문 — 개요를 고칠 때 [저장] 이 보낸다(일의 수정 시각 대신) */
  body_rev?: string;
}
export interface Contribution {
  /** 이 줄의 지문 — 양식을 연 때의 것을 [저장] 이 보낸다 */
  rev?: string;
}

/** 334 — 답하지 않은 지시사항 */
export interface OpenFeedback {
  total: number;
  items: { id: number; project_id: string; project_title: string; report_date: string; audience: string; feedback: string }[];
}

// ── TODO 345 ~ 348 ───────────────────────────────────────────────────────────
export interface Project {
  /** 346 — 처음 마감일(마감을 미뤘을 때만) */
  due_date_original?: string | null;
  /** 347 — 보류 · 중단 사유, 보류의 재검토일 */
  hold_reason?: string | null;
  review_on?: string | null;
}
/** 345 — 일지 속 남은 할 일 한 줄 */
export interface EntryAsk { to: string; by?: string; at?: string; note?: string; done_at?: string }
/** 가정용 TODO 109 — 휴대폰 알림의 서버 쪽 상태 */
export interface PushState { available: boolean; reason: string; key: string; devices: number; here: boolean; prefs: { now: boolean; mine: boolean; digest: boolean }; digest_hour?: number }
export interface OpenTask {
  /** 389 — 앞 단계에서 넘어온 것이면 그 일 */
  from_project?: string;
  from_title?: string;
  project_id?: string;
  project_title?: string;
  source?: "overview" | "entry";
  entry_id: number | null;
  entry_title?: string;
  date: string | null;
  line: number;
  text: string;
  /** 가정용 TODO 107 — 홈에서 이 줄을 체크해도 되나(담당 또는 쓴 사람 · 대표는 모두). 서버가 판정한다 */
  can_check?: boolean;
  /** 가정용 TODO 108 — 내 것(내가 담당이거나 내가 쓴 일지)인가 — 홈의 "내 차례" 쪽에 세운다. 대표는 남의 것도 체크할 수 있어 can_check 와 다르다 */
  mine?: boolean;
  /** 가정용 TODO 107 — 글 속에 적어 둔 기한("(1/1)" · "(27.5월)" · "1/15 이후"). due_month: 달까지만 적음, due_days: 오늘부터 며칠(지났으면 음수) */
  due?: string;
  due_kind?: "by" | "after";
  due_month?: boolean;
  due_days?: number;
}
export interface MyWorkProject {
  /** 345 — 이 일의 남은 할 일 수 */
  open_tasks?: number;
  /** 513 — 시작일이 지났는데 아직 예정(상태는 대표가 바꾼다) */
  start_overdue?: boolean;
  start_date?: string | null;
}
export interface SuccessionPlan {
  /** 348 — 연 때의 지문 */
  rev?: string;
}

/** 365 — 답하지 않은 구성원 요청 */
export interface MemberRequestItem {
  entry_id: number;
  project_id: string;
  project_title: string;
  kind: "done" | "on_hold";
  label: string;
  author: string | null;
  date: string;
  note: string;
  status: string;
  status_label: string;
}


/** 가정용 TODO 22 — [해마다 되풀이로 정리] 계획 한 줄 */
export interface RepeatTidyItem {
  id: string;
  old_title: string;
  title: string;
  repeat: string;
  due_date: string | null;
  previous: string | null;
}

/** 가정용 TODO 35 S1 — PC 를 켜면 함께 켜기 */
export interface AutostartStatus {
  /** 이 서버에서 켜고 끌 수 있나 */
  supported: boolean;
  /** 윈도우 PC 인가 — 아니면 칸을 숨긴다 */
  windows: boolean;
  enabled: boolean;
  reason?: string;
  /** 시작프로그램 폴더에 둔 파일 */
  path?: string;
  folder?: string;
  /** 다시 켤 때 쓰는 옵션 (예: --share) */
  args?: string[];
  /** 적힌 것이 지금(폴더 · 옵션)과 다르다 — 다시 켜면 맞춰진다 */
  stale?: boolean;
}

/** 가정용 TODO 48 — 로그인 기록 한 줄. name 은 구성원 목록에 있는 이름일 때만 온다 */
export interface LoginEvent {
  at: string;
  kind: "ok" | "change" | "fail" | "locked" | "password" | "logout-all" | "setup-ok" | "setup-fail"
    | "second-fail" | "second-recovery" | "second-on" | "second-off" | "second-reset";   // 가정용 TODO 58 — 2단계 인증
  label: string;
  name?: string;
  ip: string;
  device: string;
}

/**
 * 가정용 TODO 58 — 로그인의 답. `step` 이 있으면 아직 들어온 것이 아니다:
 * "code" = 인증 앱의 6자리를 넣는다 · "setup" = (대표) 그 자리에서 2단계를 켠다. `ticket` 을 들고 다음 걸음으로 간다.
 * `change` = 비밀번호가 지금 규칙에 못 미쳐 새로 정해야 한다(`passed` — 둘째 걸음을 지났다는 표).
 * `recovery` = 방금 켰다: 복구 코드(이때 한 번만 온다).
 */
export interface LoginAnswer {
  name: string;
  role?: string;
  change?: boolean;
  min_length?: number;
  step?: "code" | "setup";
  ticket?: string;
  secret?: string;
  uri?: string;
  passed?: string;
  recovery?: string[];
  recovery_left?: number;
}

/** 가정용 TODO 58 — 내 2단계 인증의 상태. available=false 면 집 PC 판(2단계 없음) */
export interface SecondStatus {
  available: boolean;
  enabled: boolean;
  required: boolean;
  since: string;
  recovery_left: number;
  trusted: number;
}

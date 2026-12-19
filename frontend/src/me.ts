import type { Me } from "./types";

/**
 * 지금 누구인가 (TODO 233). App 이 켤 때 `/api/me` 로 받아 둔다.
 *
 * **가정용 TODO 5 · 38** — 서버 PC(owner) = 관리자(모든 기능). 다른 PC · 휴대폰은 로그인한다: leader = **대표**(서버 관리 제외 모두) ·
 * family = 구성원(본인이 쓴 것 · 담당인 일만) · viewer = 보기만 · guest = 로그인 전.
 * 아래는 기업용(IP 로 알아보던 때)의 설명이다.
 *
 * * 관리자(owner) — 서버 PC. 모든 단추 + 서버 운영(데이터 위치 · 자동 백업 폴더 · 되살리기 · 대표 지정과 대표 PC 주소).
 * * 대표(leader) — 구성원 목록의 대표 IP (TODO 247). 서버 운영만 빼고 관리자와 같다 — `isManager`.
 * * 구성원(member) — 설정 → 구성원 목록에 IP 를 등록한 PC. 화면 전체는 읽기 전용(body.readonly)이고,
 *   **담당 일의 상세에서만** 진행일지 · 첨부 · 개요 단추가 선다(`canEditProject`). 본인 면담은 보기만.
 * * 읽기(viewer) — 그 밖. 지금(191)의 읽기 전용 그대로.
 *
 * **숨기는 것은 편의다. 막는 것은 서버다**(readonly.ts 와 같은 원칙) — 단추가 보여도 허용 목록 밖의 쓰기는 403 이다.
 */
let current: Me = { role: "owner", name: "", projects: [], ip: "", share: false };

export function setMe(me: Me): void {
  current = me;
  document.body.classList.toggle("member", me.role === "member");
  // 대표 PC (TODO 247) — 서버 운영 칸([data-admin-only])을 숨긴다
  document.body.classList.toggle("leader", me.role === "leader");
  document.body.classList.toggle("family", me.role === "family");
}

export function getMe(): Me {
  return current;
}

/**
 * 모든 일 · 일지 · 정리를 고치는 쪽 — 관리자(서버 PC) · 대표(로그인, 구성원 목록의 역할 "대표").
 *
 * **가정용 TODO 38** — 구성원(family)은 여기서 빠졌다. 구성원은 **본인이 쓴 일지 · 메모와 담당인 일**만 고친다
 * (`canEditEntry` · `canEditProject`). 새 일지 · 메모 · 새 일은 어디에나 쓴다(`canWrite`).
 */
export function isManager(me: Me = current): boolean {
  return me.role === "owner" || me.role === "leader";
}

/** 로그인한 구성원 (가정용) — 본인이 쓴 것 · 담당인 일만 고친다 */
export function isFamily(me: Me = current): boolean {
  return me.role === "family";
}

/** 쓸 수 있나 — 새 일지 · 메모(댓글) · 답 · 새 일. 보기만 · 손님이 아니면 된다 */
export function canWrite(me: Me = current): boolean {
  return isManager(me) || me.role === "family" || me.role === "member";
}

/** 일 화면을 열 때 담당을 맞춰 둔다 — `/api/me` 는 켤 때 한 번 받아서, 그 뒤 만든 일 · 바뀐 담당을 모른다 (가정용 TODO 38) */
export function syncMyProject(projectId: string, owners: string[] | null | undefined): void {
  if (!current.name || current.role !== "family") return;
  const mine = (owners ?? []).includes(current.name);
  const has = current.projects.includes(projectId);
  if (mine && !has) current = { ...current, projects: [...current.projects, projectId] };
  if (!mine && has) current = { ...current, projects: current.projects.filter((id) => id !== projectId) };
}

/** 설정 · 가족 구성원을 다룰 수 있나 — 서버 PC 와 로그인한 관리자 (가정용 TODO 5) */
export function canSettings(me: Me = current): boolean {
  return me.role === "owner" || me.role === "leader";
}

/** 서버 운영 칸(데이터 위치 · 자동 백업 폴더 · 되살리기 · 대표 지정과 대표 PC 주소)을 다룰 수 있나 — 서버 PC 만 (TODO 247) */
export function isAdmin(me: Me = current): boolean {
  return me.role === "owner";
}

/** 가정용 TODO 41 — 인터넷 서버 모드인가(서버 PC 가 없다) */
export function isHosted(me: Me = current): boolean {
  return Boolean(me.hosted);
}

/** 백업에서 되살리기 · 자동 백업 현황을 다루나 — 서버 PC, 인터넷 서버에서는 대표 (가정용 TODO 41) */
export function canServerCare(me: Me = current): boolean {
  return me.role === "owner" || (Boolean(me.hosted) && me.role === "leader");
}

export function isMember(): boolean {
  return current.role === "member";
}

/** 이 일(개요 · 상태 · 정리 · 일의 첨부)을 고칠 수 있나 — 관리자 · 대표면 늘, 구성원이면 **담당일 때만** */
export function canEditProject(projectId: string): boolean {
  return isManager() || ((current.role === "member" || current.role === "family") && current.projects.includes(projectId));
}

/** 이 진행일지를 고치거나 지울 수 있나 — 구성원은 **본인이 쓴 것만**(가정용은 어느 일의 일지든, 기업용은 담당인 일에서만) */
export function canEditEntry(projectId: string, author: string | null | undefined): boolean {
  if (isManager()) return true;
  if (current.role === "family") return Boolean(current.name) && (author ?? "") === current.name;
  return canEditProject(projectId) && (author ?? "") === current.name;
}

/** 이 메모 · 답 한 줄을 고치거나 지울 수 있나 — 관리자 · 대표는 모두, 구성원은 자기가 쓴 줄만 (가정용 TODO 38) */
export function canEditMemo(by: string): boolean {
  if (isManager()) return true;
  return current.role === "family" && Boolean(current.name) && by === current.name;
}

import type { Me } from "./types";

/**
 * 지금 누구인가 (TODO 233). App 이 켤 때 `/api/me` 로 받아 둔다.
 *
 * **가정용 TODO 5** — 다른 PC · 휴대폰은 로그인한다: leader = 관리자 · family = 구성원 · viewer = 보기만 · guest = 로그인 전.
 * 아래는 기업용(IP 로 알아보던 때)의 설명이다.
 *
 * * 관리자(owner) — 서버 PC. 모든 단추 + 서버 운영(데이터 위치 · 자동 백업 폴더 · 되살리기 · 대표 지정과 대표 PC 주소).
 * * 대표(leader) — 구성원 목록의 대표 IP (TODO 247). 서버 운영만 빼고 관리자와 같다 — `isManager`.
 * * 구성원(member) — 설정 → 구성원 목록에 IP 를 등록한 PC. 화면 전체는 읽기 전용(body.readonly)이고,
 *   **담당 과제의 상세에서만** 진행일지 · 첨부 · 개요 단추가 선다(`canEditProject`). 본인 면담은 보기만.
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

/** 가족을 맡은 쪽 — 관리자(서버 PC) · 대표(대표 PC, TODO 247). 모든 과제 · 구성원 목록 · 면담 · 설정 */
export function isManager(me: Me = current): boolean {
  // 가정용 TODO 5 — 구성원(family)도 과제 · 기록 · 정리를 모두 고친다
  return me.role === "owner" || me.role === "leader" || me.role === "family";
}

/** 설정 · 가족 구성원을 다룰 수 있나 — 서버 PC 와 로그인한 관리자 (가정용 TODO 5) */
export function canSettings(me: Me = current): boolean {
  return me.role === "owner" || me.role === "leader";
}

/** 서버 운영 칸(데이터 위치 · 자동 백업 폴더 · 되살리기 · 대표 지정과 대표 PC 주소)을 다룰 수 있나 — 서버 PC 만 (TODO 247) */
export function isAdmin(me: Me = current): boolean {
  return me.role === "owner";
}

export function isMember(): boolean {
  return current.role === "member";
}

/** 이 과제를 고칠 수 있나 — 대표면 늘, 구성원이면 담당일 때만 */
export function canEditProject(projectId: string): boolean {
  return isManager() || (current.role === "member" && current.projects.includes(projectId));
}

/** 이 진행일지를 고치거나 지울 수 있나 — 구성원은 **본인이 쓴 것만** (TODO 233 ③) */
export function canEditEntry(projectId: string, author: string | null | undefined): boolean {
  if (isManager()) return true;
  return canEditProject(projectId) && (author ?? "") === current.name;
}

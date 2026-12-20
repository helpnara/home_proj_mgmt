import type { LoginAnswer } from "./types";

/**
 * 2단계 인증 — 화면이 새로 열려도 하던 자리를 잃지 않게 (가정용 TODO 60).
 *
 * 아이폰은 인증 앱(암호 앱)에 다녀오면 화면을 **새로 연다**(특히 홈 화면 앱). 6자리를 보러 갔다 오면 로그인 화면이 처음으로 돌아가,
 * 코드를 넣을 칸이 없었다(2026-12-20 사용자). 그래서 둘을 이 기기에 잠깐 적어 둔다 — 둘 다 **10분 안에만** 쓰고, 끝나면 지운다.
 *
 * * 둘째 걸음(`keepSecond`) — 서버가 준 표 · 이름 · (켜는 중이면) 등록할 열쇠. 표는 서버에서도 10분 뒤에 죽는다.
 *   표만으로는 들어오지 못한다(6자리가 있어야 한다) — 비밀번호를 적어 두는 것이 아니다.
 * * 복구 코드(`keepCodes`) — 방금 켜서 한 번만 보여 주는 코드. "적어 두었습니다"를 누르기 전에 화면이 새로 열려도 다시 보이게.
 */
const SECOND_KEY = "nn-login-second";
const CODES_KEY = "nn-recovery-codes";
const KEEP_MS = 9 * 60 * 1000;

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw) as { until?: number; value?: T };
    if (!data || typeof data.until !== "number" || data.until < Date.now() || data.value == null) {
      window.localStorage.removeItem(key);
      return null;
    }
    return data.value;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify({ until: Date.now() + KEEP_MS, value }));
  } catch {
    // 저장소를 못 쓰는 브라우저 — 화면이 새로 열리면 처음부터 다시 하게 된다
  }
}

function drop(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 위와 같다
  }
}

export interface KeptSecond {
  answer: LoginAnswer;
  remember: boolean;
}

export function keptSecond(): KeptSecond | null {
  const kept = read<KeptSecond>(SECOND_KEY);
  return kept && kept.answer?.ticket && kept.answer.step ? kept : null;
}

export function keepSecond(answer: LoginAnswer, remember: boolean): void {
  write(SECOND_KEY, { answer, remember });
}

export function dropSecond(): void {
  drop(SECOND_KEY);
}

export function keptCodes(): string[] | null {
  const kept = read<string[]>(CODES_KEY);
  return Array.isArray(kept) && kept.length > 0 ? kept : null;
}

export function keepCodes(codes: string[]): void {
  write(CODES_KEY, codes);
}

export function dropCodes(): void {
  drop(CODES_KEY);
}

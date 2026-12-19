/**
 * 가정용 TODO 45 — 비밀번호 작성 규칙(인터넷 서버). 집 PC 판은 예전 그대로 4자 이상.
 *
 * **10자 이상 · 영문 대문자 · 영문 소문자 · 숫자 · 특수문자**를 모두 넣는다. 여기는 적는 동안 무엇이 빠졌는지 보여 주려는 것이고,
 * 받을지 말지는 서버가 다시 검사한다(`backend/app/services/auth.py` 의 `rule_gaps` 와 같은 규칙).
 */
export interface RuleCheck {
  key: "length" | "upper" | "lower" | "digit" | "special";
  label: string;
  ok: boolean;
}

export const HOSTED_MIN_LENGTH = 10;
export const HOME_MIN_LENGTH = 4;

export function passwordChecks(text: string, hosted: boolean): RuleCheck[] {
  if (!hosted) return [{ key: "length", label: `${HOME_MIN_LENGTH}자 이상`, ok: text.length >= HOME_MIN_LENGTH }];
  return [
    { key: "length", label: `${HOSTED_MIN_LENGTH}자 이상`, ok: text.length >= HOSTED_MIN_LENGTH },
    { key: "upper", label: "영문 대문자", ok: /[A-Z]/.test(text) },
    { key: "lower", label: "영문 소문자", ok: /[a-z]/.test(text) },
    { key: "digit", label: "숫자", ok: /[0-9]/.test(text) },
    // 글자 · 숫자 · 빈칸이 아닌 것(! @ # - _ . 같은)
    { key: "special", label: "특수문자", ok: /[^\p{L}\p{N}\s]/u.test(text) },
  ];
}

export function passwordOk(text: string, hosted: boolean): boolean {
  return passwordChecks(text, hosted).every((item) => item.ok);
}

/** 입력 칸의 흐린 글 */
export function passwordHint(hosted: boolean): string {
  return hosted ? `${HOSTED_MIN_LENGTH}자 이상 · 대소문자 · 숫자 · 특수문자` : `${HOME_MIN_LENGTH}자 이상`;
}

/** 문장 속에 넣는 규칙 한 마디 */
export const HOSTED_RULE_TEXT = `${HOSTED_MIN_LENGTH}자 이상 · 영문 대문자와 소문자 · 숫자 · 특수문자를 모두`;

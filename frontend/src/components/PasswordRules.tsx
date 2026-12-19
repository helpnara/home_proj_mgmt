import { passwordChecks } from "../passwordRule";

/**
 * 가정용 TODO 45 — 새 비밀번호를 적는 칸 아래의 규칙 목록. 적는 동안 맞춘 것은 ✓ 로 바뀐다(색만으로 구분하지 않게 표시도 함께).
 * 집 PC 판은 규칙이 "4자 이상" 하나뿐이라 세우지 않는다(입력 칸의 흐린 글로 충분하다).
 */
export default function PasswordRules({ value, hosted }: { value: string; hosted: boolean }) {
  if (!hosted) return null;
  const checks = passwordChecks(value, hosted);
  const left = checks.filter((item) => !item.ok).length;
  return (
    <ul className="pw-rules" data-testid="pw-rules" aria-label="비밀번호 규칙">
      {checks.map((item) => (
        <li key={item.key} className={item.ok ? "ok" : value ? "no" : ""} data-rule={item.key} data-ok={item.ok ? "1" : "0"}>
          <span aria-hidden="true">{item.ok ? "✓" : "○"}</span> {item.label}
          <span className="sr-only">{item.ok ? " — 맞음" : " — 아직"}</span>
        </li>
      ))}
      {/* 읽어 주는 프로그램에는 한 번만 — 글자마다 다섯 줄을 다시 읽지 않게 */}
      <li className="sr-only" role="status">{value ? (left === 0 ? "규칙을 모두 맞췄습니다" : `규칙 ${left}개가 남았습니다`) : ""}</li>
    </ul>
  );
}

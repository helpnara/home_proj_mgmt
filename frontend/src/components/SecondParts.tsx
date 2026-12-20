import qrcode from "qrcode-generator";
import { useMemo, useState } from "react";

/**
 * 2단계 인증의 화면 조각 (가정용 TODO 58) — 로그인 화면(대표가 그 자리에서 켠다)과 [비밀번호] 창(스스로 켠다 · 다시 등록)이 함께 쓴다.
 *
 * * `SecondSetupFields` — 인증 앱에 등록하는 길 셋: ① QR(다른 기기로 찍는다) ② [인증 앱에서 열기](지금 이 휴대폰의 앱으로) ③ 글자 열쇠(직접 입력).
 *   휴대폰 하나로 로그인도 하고 등록도 하면 자기 화면의 QR 은 찍을 수 없어 ② · ③ 이 꼭 있어야 한다.
 * * `CodeField` — 6자리 칸. 숫자 자판이 뜨고(inputMode), 문자로 온 코드처럼 자동 채움이 된다(one-time-code).
 * * `RecoveryCodes` — 켤 때 한 번만 보이는 복구 코드. 적어 두었다고 눌러야 넘어간다.
 */

/** QR 그림 — 글자를 그 자리에서 그림으로(바깥 서비스에 열쇠를 보내지 않는다). 테두리 여백(조용한 자리) 넷 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    let d = "";
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) d += `M${col + 4} ${row + 4}h1v1h-1z`;
      }
    }
    return { size: count + 8, path: d };
  }, [text]);
  return (
    <svg className="second-qr" data-testid="second-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect className="second-qr-paper" width={size} height={size} />
      <path className="second-qr-ink" d={path} />
    </svg>
  );
}

/** 열쇠를 네 글자씩 띄워 — 손으로 옮겨 적기 쉽게 */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

export function SecondSetupFields({ secret, uri, name }: { secret: string; uri: string; name: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="second-setup" data-testid="second-setup">
      <ol className="second-steps">
        <li>
          휴대폰의 <b>인증 앱</b>을 엽니다 — 아이폰은 기본 <b>암호</b> 앱, 안드로이드는 Google Authenticator(구글 OTP) 등.
        </li>
        <li>
          아래 셋 중 편한 것으로 <b>{name}</b> 님의 계정을 더합니다.
          <div className="second-ways">
            <div className="second-way">
              <QrCode text={uri} label="인증 앱으로 찍을 QR" />
              <span className="hint">다른 기기에서 보고 있으면 QR 을 찍습니다</span>
            </div>
            <div className="second-way">
              <a className="button-link" href={uri} data-testid="second-open-app">인증 앱에서 열기</a>
              <span className="hint">지금 이 휴대폰에 인증 앱이 있으면</span>
              <span className="hint second-or">또는 열쇠를 직접 입력</span>
              <code className="second-secret" data-testid="second-secret">{groupSecret(secret)}</code>
              <button type="button" className="ghost small" onClick={() => void copy()}>{copied ? "복사했습니다" : "열쇠 복사"}</button>
            </div>
          </div>
        </li>
        <li>인증 앱에 뜬 <b>6자리 숫자</b>를 아래에 넣습니다.</li>
      </ol>
    </div>
  );
}

export function CodeField({ value, onChange, label = "인증 앱의 6자리", autoFocus = true, allowRecovery = false, testId = "second-code" }: {
  value: string;
  onChange: (next: string) => void;
  label?: string;
  autoFocus?: boolean;
  allowRecovery?: boolean;
  testId?: string;
}) {
  return (
    <label className="login-field second-code-field">
      {label}
      <input
        type="text"
        value={value}
        inputMode={allowRecovery ? "text" : "numeric"}
        autoComplete="one-time-code"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={allowRecovery ? 14 : 7}
        placeholder={allowRecovery ? "abcde-fghjk" : "000000"}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        data-testid={testId}
        autoFocus={autoFocus}
      />
    </label>
  );
}

/** 6자리(띄어 적어도) 또는 복구 코드(10글자)가 다 적혔나 */
export function codeReady(value: string, allowRecovery = false): boolean {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 6 && value.replace(/[\s\d]/g, "") === "") return true;
  return allowRecovery && value.replace(/[^a-z0-9]/gi, "").length === 10;
}

export function RecoveryCodes({ codes, onDone, doneLabel = "적어 두었습니다 — 계속" }: { codes: string[]; onDone: () => void; doneLabel?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="second-recovery" data-testid="second-recovery">
      <p className="hint warn-text">
        <b>복구 코드 {codes.length}개</b> — 휴대폰을 잃어버렸을 때 6자리 대신 쓰는 일회용 코드입니다. <b>지금만 보입니다.</b> 종이에 적거나
        안전한 곳에 붙여 넣어 두세요(이 서버에는 다시 볼 수 없게 저장됩니다).
      </p>
      <ul className="second-recovery-list">
        {codes.map((code) => <li key={code}><code>{code}</code></li>)}
      </ul>
      <div className="form-actions">
        <button type="button" className="ghost" onClick={() => void copy()}>{copied ? "복사했습니다" : "모두 복사"}</button>
        <button type="button" data-testid="second-recovery-done" onClick={onDone}>{doneLabel}</button>
      </div>
    </div>
  );
}

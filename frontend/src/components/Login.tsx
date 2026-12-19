import { useEffect, useState } from "react";
import { api } from "../api";
import type { SetupState } from "../types";
import Setup from "./Setup";
import PasswordRules from "./PasswordRules";
import { HOME_MIN_LENGTH, HOSTED_MIN_LENGTH, HOSTED_RULE_TEXT, passwordHint, passwordOk } from "../passwordRule";

/**
 * 로그인 (가정용 TODO 5) — 다른 PC · 휴대폰에서 들어올 때. 서버 PC 는 이 화면이 뜨지 않는다(로그인 없이 관리자).
 *
 * 집 PC 판 — 이름은 고른다(비밀번호를 정한 가족만 나온다). 가족끼리 쓰는 도구라 이름을 감출 까닭이 없다(사용자 결정).
 * 로그인하면 화면을 새로 연다 — 역할에 맞는 메뉴 · 단추가 처음부터 서게.
 *
 * **가정용 TODO 41 — 인터넷 서버 모드**에서는 셋이 다르다.
 * * 이름을 **직접 적는다**(누구나 여는 주소라 이름 목록을 내주지 않는다).
 * * 지금 규칙(가정용 TODO 45 — 10자 이상 · 대소문자 · 숫자 · 특수문자)에 맞지 않는 비밀번호는 맞아도 그대로 못 들어온다 — 그 자리에서 **새로 정한다**.
 * * 로그인할 수 있는 대표가 아직 없으면(처음) · 설치 열쇠를 넣었으면 로그인 대신 **처음 설정**(`Setup`)이 선다.
 *   대표가 비밀번호를 잃었을 때도 아래 [설치 열쇠로 대표 정하기]로 같은 화면에 간다.
 */
const NAME_KEY = "nn-login-name";

function rememberedName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

/**
 * 가정용 TODO 44 — 로그인한 뒤 어디서 시작하나. **지난번과 다른 사람**이 들어오면 홈부터(주소에 남은 앞사람의 화면을 버린다).
 * 같은 사람이 다시 들어오면(로그인이 풀렸다 · 받은 링크를 열었다) 보려던 주소 그대로.
 */
function enter(name: string): void {
  const last = rememberedName();
  rememberName(name);
  if (last && last !== name) window.location.replace("/");
  else window.location.reload();
}

function rememberName(name: string): void {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    // 저장소를 못 쓰는 브라우저(사생활 보호 창 등) — 다음에 다시 적으면 된다
  }
}

export default function Login() {
  const [setup, setSetup] = useState<SetupState | null | undefined>(undefined);
  const [wantSetup, setWantSetup] = useState(false);

  useEffect(() => {
    // 집 PC 판(옛 서버 포함)은 이 끝점이 없거나 hosted=false — 그대로 로그인 화면
    api.setupState().then(setSetup).catch(() => setSetup(null));
  }, []);

  if (setup === undefined) return <div className="login-page" aria-busy="true" />;
  if (setup?.hosted && (setup.unlocked || setup.needed || wantSetup)) {
    return <Setup state={setup} onBack={setup.needed ? undefined : () => { setWantSetup(false); setSetup({ ...setup, unlocked: false }); }} />;
  }
  return <LoginForm hosted={Boolean(setup?.hosted)} onSetup={setup?.hosted && setup.available ? () => setWantSetup(true) : undefined} />;
}

function LoginForm({ hosted, onSetup }: { hosted: boolean; onSetup?: () => void }) {
  const [names, setNames] = useState<string[] | null>(null);
  const [typed, setTyped] = useState(hosted);
  const [minLength, setMinLength] = useState(hosted ? HOSTED_MIN_LENGTH : HOME_MIN_LENGTH);
  // 가정용 TODO 42 — 이름을 직접 적는 화면(인터넷 서버)에서는 이 기기에서 마지막으로 들어온 이름을 미리 적어 둔다.
  // 이름 목록을 보여 주지 않으니 "아빠" 같은 호칭을 적어 틀리기 쉽다(2026-12-19 사용자). 이 기기에만 두고 서버로 보내지 않는다.
  const [name, setName] = useState(() => (hosted ? rememberedName() : ""));
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // 맞지만 너무 짧은 비밀번호 — 새로 정하는 칸을 편다(지금 비밀번호는 위 칸에 그대로 둔다)
  const [mustChange, setMustChange] = useState(false);
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");

  useEffect(() => {
    api
      .loginNames()
      .then((data) => {
        setNames(data.names);
        setTyped(Boolean(data.typed));
        if (data.min_length) setMinLength(data.min_length);
        if (data.names.length === 1) setName(data.names[0]);
      })
      .catch((err: Error) => { setNames([]); setProblem(err.message); });
  }, []);

  const mismatch = mustChange && again.length > 0 && next !== again;
  const ready = Boolean(name.trim() && password) && (!mustChange || (next.length >= minLength && passwordOk(next, hosted) && next === again));

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    try {
      if (mustChange) {
        const changed = await api.changePassword(password, next, name.trim());
        enter(changed.name ?? name.trim());
        return;
      }
      const answer = await api.login(name.trim(), password);
      if (answer.change) {
        if (answer.min_length) setMinLength(answer.min_length);
        setMustChange(true);
        setBusy(false);
        return;
      }
      enter(answer.name ?? name.trim());
    } catch (err) {
      setProblem((err as Error).message);
      if (!mustChange) setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form
        className="card login-card"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1 className="login-title">
          <img src="/favicon.svg" alt="" width="28" height="28" />
          느린 가족
        </h1>
        <p className="hint">가족 구성원 이름과 비밀번호로 들어옵니다.</p>
        {!typed && names !== null && names.length === 0 && !problem && (
          <p className="hint warn-text" data-testid="login-no-names">
            아직 비밀번호를 정한 가족이 없습니다 — 서버 PC 에서 설정 › 가족 구성원의 [비밀번호 정하기] 로 먼저 정해 주세요.
          </p>
        )}
        <label className="login-field">
          이름
          {typed ? (
            <input
              type="text"
              value={name}
              autoComplete="username"
              autoCapitalize="off"
              disabled={mustChange}
              onChange={(event) => setName(event.target.value)}
              aria-label="이름"
              data-testid="login-name"
              autoFocus={!name}
            />
          ) : (
            <select value={name} onChange={(event) => setName(event.target.value)} disabled={!names?.length} aria-label="이름">
              <option value="">고르기</option>
              {(names ?? []).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          )}
          {typed && !mustChange && (
            <span className="hint" data-testid="login-name-hint">
              설정 › 가족 구성원에 적힌 <b>이름 그대로</b> 적습니다(호칭 · 별명이 아니라 목록의 이름).
            </span>
          )}
        </label>
        <label className="login-field">
          {mustChange ? "지금 비밀번호" : "비밀번호"}
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            disabled={mustChange}
            onChange={(event) => setPassword(event.target.value)}
            aria-label="비밀번호"
            autoFocus={!typed || Boolean(name)}
          />
        </label>
        {mustChange && (
          <div className="login-change" data-testid="login-change">
            <p className="hint warn-text">
              비밀번호는 맞습니다. 다만 지금 비밀번호 규칙에 맞지 않아 <b>새로 정해야</b> 들어올 수 있습니다 — {HOSTED_RULE_TEXT} 넣습니다.
            </p>
            <label className="login-field">
              새 비밀번호
              <input type="password" value={next} autoComplete="new-password" placeholder={passwordHint(hosted)}
                onChange={(event) => setNext(event.target.value)} aria-label="새 비밀번호" autoFocus />
            </label>
            <PasswordRules value={next} hosted={hosted} />
            <label className="login-field">
              새 비밀번호 한 번 더
              <input type="password" value={again} autoComplete="new-password"
                onChange={(event) => setAgain(event.target.value)} aria-label="새 비밀번호 한 번 더" />
            </label>
            {mismatch && <p className="field-error">두 칸이 서로 다릅니다.</p>}
          </div>
        )}
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" disabled={busy || !ready}>
          {busy ? "들어가는 중…" : mustChange ? "새 비밀번호로 들어가기" : "로그인"}
        </button>
        <p className="hint login-foot">
          {hosted
            ? "비밀번호를 잊었으면 대표에게 새로 정해 달라고 하세요. 30일 동안 로그인이 유지됩니다."
            : "비밀번호를 잊었으면 대표나 관리자에게 새로 정해 달라고 하세요. 30일 동안 로그인이 유지됩니다."}
        </p>
        {onSetup && (
          <p className="hint login-foot">
            대표가 비밀번호를 잊었나요?{" "}
            <button type="button" className="link-button" data-testid="login-to-setup" onClick={onSetup}>
              설치 열쇠로 대표 정하기
            </button>
          </p>
        )}
      </form>
    </div>
  );
}

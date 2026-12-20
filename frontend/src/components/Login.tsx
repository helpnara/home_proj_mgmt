import { useEffect, useState } from "react";
import { api } from "../api";
import type { LoginAnswer, SetupState } from "../types";
import Setup from "./Setup";
import PasswordRules from "./PasswordRules";
import { CodeField, RecoveryCodes, SecondSetupFields, codeReady } from "./SecondParts";
import { dropCodes, dropSecond, keepCodes, keepSecond, keptSecond } from "../secondKeep";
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
 *
 * **가정용 TODO 58 — 2단계 인증**(인터넷 서버). 비밀번호가 맞으면 서버가 `step` 으로 다음 걸음을 알려 준다(아직 로그인된 것이 아니다):
 * * `code` — 인증 앱의 6자리(또는 복구 코드)를 넣는다. "이 기기에서는 30일 동안 묻지 않기"를 고를 수 있다.
 * * `setup` — 대표인데 아직 켜지 않았다: 그 자리에서 인증 앱에 등록하고 6자리를 넣으면 켜진다. 이어서 복구 코드를 한 번 보여 준다.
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
  // 가정용 TODO 60 — 인증 앱에 다녀오느라 화면이 새로 열렸으면 하던 걸음(코드 넣기 · 켜기)에서 잇는다
  const [kept] = useState(() => (hosted ? keptSecond() : null));
  const [name, setName] = useState(() => (kept?.answer.name ?? (hosted ? rememberedName() : "")));
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // 맞지만 너무 짧은 비밀번호 — 새로 정하는 칸을 편다(지금 비밀번호는 위 칸에 그대로 둔다)
  const [mustChange, setMustChange] = useState(false);
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  // 가정용 TODO 58 — 둘째 걸음. second = 서버가 알려 준 다음 걸음, codes = 방금 켜서 받은 복구 코드(적어 둘 때까지 붙든다)
  const [second, setSecond] = useState<LoginAnswer | null>(kept?.answer ?? null);
  const [code, setCode] = useState("");
  const [remember, setRememberState] = useState(kept?.remember ?? true);
  const [useRecovery, setUseRecovery] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [held, setHeld] = useState<LoginAnswer | null>(null);
  const [passed, setPassed] = useState("");
  // 새로 열린 화면에서 이어 왔으면 위 칸의 비밀번호가 비어 있다 — "새로 정하기"로 넘어가면 지금 비밀번호를 다시 적게 한다
  const [askCurrent, setAskCurrent] = useState(false);
  const setRemember = (on: boolean) => {
    setRememberState(on);
    if (second) keepSecond(second, on);
  };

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
  const ready = second
    ? codeReady(code, second.step === "code" && useRecovery)
    : Boolean(name.trim() && password) && (!mustChange || (next.length >= minLength && passwordOk(next, hosted) && next === again));

  /** 두 걸음을 모두 지났다 — 들어가거나, 비밀번호를 새로 정하는 칸을 편다 */
  const finish = (answer: LoginAnswer) => {
    dropSecond();
    dropCodes();
    if (answer.change) {
      if (answer.min_length) setMinLength(answer.min_length);
      setPassed(answer.passed ?? "");
      setSecond(null);
      setAskCurrent(!password);
      setMustChange(true);
      setBusy(false);
      return;
    }
    if (typeof answer.recovery_left === "number") {
      window.alert(`복구 코드로 들어왔습니다 — 남은 복구 코드 ${answer.recovery_left}개. 휴대폰을 바꿨으면 [비밀번호] 창에서 2단계 인증을 다시 등록해 주세요.`);
    }
    enter(answer.name ?? name.trim());
  };

  /** 서버의 답 — 다음 걸음이 있으면 그 화면으로, 방금 켰으면 복구 코드부터 보여 주고, 아니면 끝 */
  const take = (answer: LoginAnswer) => {
    if (answer.step) {
      keepSecond(answer, remember);   // 인증 앱에 다녀와도(화면이 새로 열려도) 이 걸음에서 잇게
      setSecond(answer);
      setCode("");
      setUseRecovery(false);
      setBusy(false);
      return;
    }
    if (answer.recovery?.length) {
      dropSecond();
      // 이미 로그인됐다면(쿠키) 화면이 새로 열릴 때 앱이 뜬다 — 그때도 복구 코드를 다시 보여 주게 적어 둔다(`App` 이 읽는다)
      if (!answer.change) keepCodes(answer.recovery);
      setCodes(answer.recovery);
      setHeld(answer);
      setBusy(false);
      return;
    }
    finish(answer);
  };

  const startOver = () => {
    dropSecond();
    setSecond(null);
    setCode("");
    setPassword("");
    setProblem(null);
  };

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    try {
      if (second) {
        const send = second.step === "setup" ? api.loginSetup : api.loginCode;
        take(await send(second.ticket ?? "", code.trim(), remember));
        return;
      }
      if (mustChange) {
        const changed = await api.changePassword(password, next, name.trim(), passed);
        enter(changed.name ?? name.trim());
        return;
      }
      take(await api.login(name.trim(), password));
    } catch (err) {
      const message = (err as Error).message;
      setProblem(message);
      if (second && message.startsWith("시간이 지났습니다")) {
        // 표가 낡았다(10분) — 적어 둔 것을 버리고 이름 · 비밀번호부터
        dropSecond();
        setSecond(null);
        setCode("");
      } else if (second) setCode("");
      else if (!mustChange) setPassword("");
      setBusy(false);
    }
  };

  // 방금 2단계를 켰다 — 복구 코드를 적어 둘 때까지 이 화면에 머문다
  if (codes && held) {
    return (
      <div className="login-page">
        <div className="card login-card" data-testid="login-recovery">
          <h1 className="login-title">
            <img src="/favicon.svg" alt="" width="28" height="28" />
            2단계 인증을 켰습니다
          </h1>
          <RecoveryCodes codes={codes} onDone={() => { setCodes(null); finish(held); }} doneLabel={held.change ? "적어 두었습니다 — 계속" : "적어 두었습니다 — 들어가기"} />
        </div>
      </div>
    );
  }

  if (second) {
    const setting = second.step === "setup";
    return (
      <div className="login-page">
        <form className={setting ? "card login-card login-second login-second-setup" : "card login-card login-second"} data-testid={setting ? "login-second-setup" : "login-second"}
          onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <h1 className="login-title">
            <img src="/favicon.svg" alt="" width="28" height="28" />
            {setting ? "2단계 인증 켜기" : "2단계 인증"}
          </h1>
          {setting ? (
            <>
              <p className="hint">
                <b>{second.name}</b> 님, 비밀번호는 맞습니다. <b>대표는 2단계 인증을 켜야</b> 들어올 수 있습니다 — 비밀번호가 새어도 내 휴대폰이 없으면 못 들어오게 합니다. 한 번만 하면 됩니다.
              </p>
              <SecondSetupFields secret={second.secret ?? ""} uri={second.uri ?? ""} name={second.name} />
            </>
          ) : (
            <p className="hint">
              <b>{second.name}</b> 님, 비밀번호는 맞습니다. 휴대폰의 인증 앱에 떠 있는 6자리를 넣어 주세요.
              인증 앱을 보고 돌아와도 <b>이 화면이 그대로 기다립니다</b>(10분 동안).
            </p>
          )}
          <CodeField value={code} onChange={setCode} allowRecovery={!setting && useRecovery}
            label={!setting && useRecovery ? "복구 코드" : "인증 앱의 6자리"} />
          <label className="check-line second-remember">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} data-testid="second-remember" />
            이 기기에서는 30일 동안 묻지 않기
          </label>
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <button type="submit" disabled={busy || !ready}>{busy ? "확인하는 중…" : setting ? "켜고 들어가기" : "확인"}</button>
          <p className="hint login-foot">
            {!setting && (
              <>
                <button type="button" className="link-button" data-testid="second-use-recovery" onClick={() => { setUseRecovery((on) => !on); setCode(""); setProblem(null); }}>
                  {useRecovery ? "인증 앱의 6자리로 들어가기" : "휴대폰이 없나요? 복구 코드로 들어가기"}
                </button>
                {" · "}
              </>
            )}
            <button type="button" className="link-button" data-testid="second-back" onClick={startOver}>처음으로</button>
          </p>
          {!setting && (
            <p className="hint login-foot">
              휴대폰도 복구 코드도 없으면 — 구성원은 대표에게 2단계 인증을 꺼 달라고 하고, 대표는 [처음으로] › 설치 열쇠로 대표를 다시 정합니다.
            </p>
          )}
        </form>
      </div>
    );
  }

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
            disabled={mustChange && !askCurrent}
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

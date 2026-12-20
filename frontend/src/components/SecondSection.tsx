import { useEffect, useState } from "react";
import { api } from "../api";
import { getMe } from "../me";
import type { SecondStatus } from "../types";
import { CodeField, RecoveryCodes, SecondSetupFields, codeReady } from "./SecondParts";
import { dropCodes, keepCodes } from "../secondKeep";

/**
 * [비밀번호] 창의 **2단계 인증** 칸 (가정용 TODO 58, 인터넷 서버에서만 선다).
 *
 * 켜기 · 다시 등록(휴대폰을 바꿨을 때) · 복구 코드 새로 만들기 · 기억한 기기 모두 잊기 · 끄기(대표는 끌 수 없다).
 * 켜기와 끄기는 비밀번호를 한 번 더 묻는다 — 로그인된 채 자리를 비운 기기에서 남이 바꾸지 못하게.
 */
type Mode = null | "password" | "enroll" | "codes" | "off" | "recovery";

export default function SecondSection({ onBusy }: { onBusy?: (busy: boolean) => void }) {
  const me = getMe();
  const [status, setStatus] = useState<SecondStatus | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [enroll, setEnroll] = useState<{ secret: string; uri: string; ticket: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusyState] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const setBusy = (on: boolean) => { setBusyState(on); onBusy?.(on); };

  useEffect(() => {
    api.secondStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  if (!status?.available) return null;

  const reset = () => { setMode(null); setPassword(""); setCode(""); setEnroll(null); setProblem(null); };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setProblem((err as Error).message);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => {
    const made = await api.secondStart(password);
    setEnroll(made);
    setPassword("");
    setCode("");
    setMode("enroll");
  });

  const turnOn = () => run(async () => {
    const done = await api.secondEnable(enroll?.ticket ?? "", code.trim());
    keepCodes(done.recovery);   // 가정용 TODO 60 — 적어 두기 전에 화면이 새로 열려도 다시 보이게
    setCodes(done.recovery);
    setStatus({ ...status, ...done });
    setEnroll(null);
    setCode("");
    setMode("codes");
  });

  const turnOff = () => run(async () => {
    const done = await api.secondDisable(password, code.trim());
    setStatus({ ...status, ...done });
    reset();
    setNote("2단계 인증을 껐습니다.");
  });

  const freshCodes = () => run(async () => {
    const done = await api.secondRecovery(code.trim());
    keepCodes(done.recovery);
    setCodes(done.recovery);
    setStatus({ ...status, ...done });
    setCode("");
    setMode("codes");
  });

  const forget = () => run(async () => {
    if (!window.confirm("기억해 둔 기기를 모두 잊습니다. 다음 로그인부터는 어느 기기에서든 6자리를 묻습니다. 계속할까요?")) return;
    const done = await api.secondForgetDevices();
    setStatus({ ...status, ...done });
    setNote("기억해 둔 기기를 모두 잊었습니다.");
  });

  return (
    <section className="second-section" data-testid="second-section" aria-label="2단계 인증">
      <hr className="my-password-sep" />
      <h3 className="second-title">
        2단계 인증
        <span className={status.enabled ? "tag second-on" : "tag second-off"} data-testid="second-state">{status.enabled ? "켜짐" : "꺼짐"}</span>
      </h3>
      <p className="hint">
        로그인할 때 비밀번호에 더해 <b>휴대폰 인증 앱의 6자리</b>를 한 번 더 확인합니다 — 비밀번호가 새어도 내 휴대폰이 없으면 못 들어옵니다.
        {status.required ? <> <b>대표는 반드시 켭니다.</b></> : <> 켤지는 스스로 정합니다.</>}
      </p>
      {status.enabled && mode === null && (
        <p className="hint" data-testid="second-facts">
          남은 복구 코드 <b>{status.recovery_left}개</b> · 6자리를 묻지 않게 기억해 둔 기기 <b>{status.trusted}대</b>
        </p>
      )}
      {/* 가정용 TODO 61 — 대표에게는 [끄기]가 없다. 왜 없는지 · 누가 끌 수 있는지 한 줄로 */}
      {status.required && status.enabled && mode === null && (
        <p className="hint" data-testid="second-required-note">대표는 2단계 인증이 <b>필수</b>라 [끄기]가 없습니다 — 구성원 · 보기만은 이 칸에서 스스로 켜고 끕니다.</p>
      )}
      {note && <p className="hint notice" role="status" data-testid="second-note">{note}</p>}

      {mode === null && (
        <div className="form-actions second-actions">
          {!status.enabled && <button type="button" data-testid="second-turn-on" onClick={() => { reset(); setMode("password"); }} disabled={busy}>2단계 인증 켜기</button>}
          {status.enabled && (
            <>
              <button type="button" className="ghost" data-testid="second-again" onClick={() => { reset(); setMode("password"); }} disabled={busy}>다시 등록(휴대폰을 바꿨을 때)</button>
              <button type="button" className="ghost" data-testid="second-new-codes" onClick={() => { reset(); setMode("recovery"); }} disabled={busy}>복구 코드 새로 만들기</button>
              {status.trusted > 0 && <button type="button" className="ghost" data-testid="second-forget" onClick={() => void forget()} disabled={busy}>기억한 기기 모두 잊기</button>}
              {!status.required && <button type="button" className="ghost danger" data-testid="second-turn-off" onClick={() => { reset(); setMode("off"); }} disabled={busy}>끄기</button>}
            </>
          )}
        </div>
      )}

      {mode === "password" && (
        <form className="second-form" onSubmit={(event) => { event.preventDefault(); if (password) void start(); }}>
          <label className="login-field">
            비밀번호를 한 번 더
            <input type="password" value={password} autoComplete="current-password" onChange={(event) => setPassword(event.target.value)}
              aria-label="2단계 인증을 위한 비밀번호 확인" data-testid="second-password" autoFocus />
          </label>
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <div className="form-actions">
            <button type="submit" disabled={busy || !password}>{busy ? "확인하는 중…" : "다음"}</button>
            <button type="button" className="ghost" onClick={reset} disabled={busy}>그만두기</button>
          </div>
        </form>
      )}

      {mode === "enroll" && enroll && (
        <form className="second-form" onSubmit={(event) => { event.preventDefault(); if (codeReady(code)) void turnOn(); }}>
          <SecondSetupFields secret={enroll.secret} uri={enroll.uri} name={me.name ?? ""} />
          <CodeField value={code} onChange={setCode} />
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <div className="form-actions">
            <button type="submit" disabled={busy || !codeReady(code)}>{busy ? "확인하는 중…" : "켜기"}</button>
            <button type="button" className="ghost" onClick={reset} disabled={busy}>그만두기</button>
          </div>
          {status.enabled && <p className="hint">새 휴대폰이 등록되면 <b>옛 휴대폰의 코드와 옛 복구 코드는 못 씁니다.</b></p>}
        </form>
      )}

      {mode === "codes" && (
        <RecoveryCodes codes={codes} doneLabel="적어 두었습니다" onDone={() => { dropCodes(); setCodes([]); reset(); setNote("2단계 인증이 켜져 있습니다."); }} />
      )}

      {mode === "recovery" && (
        <form className="second-form" onSubmit={(event) => { event.preventDefault(); if (codeReady(code)) void freshCodes(); }}>
          <p className="hint">새로 만들면 <b>옛 복구 코드는 모두 못 씁니다.</b> 인증 앱의 6자리로 확인합니다.</p>
          <CodeField value={code} onChange={setCode} />
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <div className="form-actions">
            <button type="submit" disabled={busy || !codeReady(code)}>{busy ? "만드는 중…" : "새로 만들기"}</button>
            <button type="button" className="ghost" onClick={reset} disabled={busy}>그만두기</button>
          </div>
        </form>
      )}

      {mode === "off" && (
        <form className="second-form" onSubmit={(event) => { event.preventDefault(); if (password && codeReady(code, true)) void turnOff(); }}>
          <p className="hint">끄면 비밀번호만으로 로그인됩니다. 비밀번호와 인증 앱의 6자리(또는 복구 코드)로 확인합니다.</p>
          <label className="login-field">
            비밀번호
            <input type="password" value={password} autoComplete="current-password" onChange={(event) => setPassword(event.target.value)}
              aria-label="2단계 인증을 끄기 위한 비밀번호 확인" data-testid="second-password" autoFocus />
          </label>
          <CodeField value={code} onChange={setCode} allowRecovery autoFocus={false} label="인증 앱의 6자리(또는 복구 코드)" />
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <div className="form-actions">
            <button type="submit" className="danger" disabled={busy || !password || !codeReady(code, true)}>{busy ? "끄는 중…" : "2단계 인증 끄기"}</button>
            <button type="button" className="ghost" onClick={reset} disabled={busy}>그만두기</button>
          </div>
        </form>
      )}
    </section>
  );
}

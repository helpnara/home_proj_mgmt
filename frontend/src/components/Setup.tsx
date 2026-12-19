import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { SetupPerson, SetupState } from "../types";
import RestoreCard from "./RestoreCard";
import PasswordRules from "./PasswordRules";
import { passwordHint, passwordOk } from "../passwordRule";

const ROLE_WORD: Record<string, string> = { admin: "대표", member: "구성원", viewer: "보기만" };

/**
 * 처음 설정 (가정용 TODO 41 — 인터넷 서버 모드에서만).
 *
 * 집 PC 판은 서버 PC 앞에 앉은 사람이 처음 비밀번호를 정한다. 인터넷 서버에는 그 자리가 없어 **설치 열쇠**가 대신한다 —
 * 서버를 만든 사람만 서버 운영 화면(Render 대시보드 › Environment › `MD_MGMT_SETUP_KEY`)에서 볼 수 있는 값이다.
 *
 * 순서: ① 설치 열쇠 → ② (처음 옮길 때만) 집 PC 에서 받은 전체 백업 zip 올리기 → ③ 대표 정하기(이름 + 비밀번호).
 * ③이 끝나면 그 대표로 로그인된다. 대표가 비밀번호를 잃었을 때도 ① → ③ 으로 다시 정한다.
 * 설치 열쇠로는 자료를 볼 수 없다 — 이 화면의 일만 한다(서버가 막는다).
 */
export default function Setup({ state, onBack }: { state: SetupState; onBack?: () => void }) {
  const [unlocked, setUnlocked] = useState(state.unlocked);
  const [needed, setNeeded] = useState(state.needed);
  // 옮기기 단계는 한 번 서면 그대로 둔다 — 백업을 되살리면 대표가 생겨 `needed` 가 꺼지는데, 그때 카드가 사라지면 "되살렸습니다"를 못 본다
  const [restoreStep, setRestoreStep] = useState(state.needed);
  const [restored, setRestored] = useState(false);
  const [key, setKey] = useState("");
  const [people, setPeople] = useState<SetupPerson[] | null>(null);
  const [pick, setPick] = useState("");        // 목록에서 고른 이름("" = 새 이름을 적는다)
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const loadPeople = useCallback(() => {
    api.setupPeople()
      .then((data) => {
        setPeople(data.people);
        setNeeded(data.needed);
        // 대표가 한 사람이면 그 사람을 미리 고른다(비밀번호를 잃은 대표)
        const leaders = data.people.filter((person) => person.role === "admin");
        setPick((now) => now || (leaders.length === 1 ? leaders[0].name : ""));
      })
      .catch((err: Error) => setProblem(err.message));
  }, []);

  useEffect(() => { if (unlocked) loadPeople(); }, [unlocked, loadPeople]);

  const unlock = async () => {
    if (!key.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.setupUnlock(key.trim());
      setNeeded(answer.needed);
      if (answer.needed) setRestoreStep(true);
      setUnlocked(true);
      setKey("");
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chosen = pick || name.trim();
  const mismatch = again.length > 0 && password !== again;
  const ready = Boolean(chosen) && passwordOk(password, true) && password === again;

  const finish = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.setupLeader(chosen, password);
      window.location.replace("/");
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  };

  const quit = () => { void api.setupLock().finally(() => (onBack ? onBack() : window.location.reload())); };

  if (!state.available) {
    return (
      <div className="login-page">
        <div className="card login-card" data-testid="setup-no-key">
          <Title />
          <p className="hint warn-text">
            이 서버에는 <b>설치 열쇠</b>가 설정되어 있지 않아 처음 설정을 열 수 없습니다. 서버 운영 화면(Render 대시보드 › Environment)에
            <code>MD_MGMT_SETUP_KEY</code> 가 16자 이상으로 들어 있는지 확인해 주세요.
          </p>
          {onBack && <button type="button" className="ghost" onClick={onBack}>로그인으로 돌아가기</button>}
        </div>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className="login-page">
        <form className="card login-card" data-testid="setup-key" onSubmit={(event) => { event.preventDefault(); void unlock(); }}>
          <Title />
          <p className="hint">
            {needed
              ? <>처음 오셨습니다. 아직 로그인할 수 있는 대표가 없어 <b>처음 설정</b>부터 합니다.</>
              : <>대표를 다시 정합니다(대표가 비밀번호를 잃었을 때).</>}
            {" "}서버를 만든 사람만 볼 수 있는 <b>설치 열쇠</b>를 넣어 주세요.
          </p>
          <label className="login-field">
            설치 열쇠
            <input type="password" value={key} autoComplete="off" onChange={(event) => setKey(event.target.value)}
              aria-label="설치 열쇠" autoFocus />
          </label>
          <p className="hint login-foot">
            Render 대시보드 › 이 서비스 › <b>Environment</b> › <code>MD_MGMT_SETUP_KEY</code> 의 값을 그대로 붙여 넣습니다.
          </p>
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <button type="submit" disabled={busy || !key.trim()}>{busy ? "확인하는 중…" : "열기"}</button>
          {onBack && <button type="button" className="ghost" onClick={onBack}>로그인으로 돌아가기</button>}
        </form>
      </div>
    );
  }

  return (
    <div className="login-page setup-page">
      <div className="setup-steps" data-testid="setup-steps">
        <div className="card login-card">
          <Title />
          <p className="hint">
            {needed || restoreStep
              ? <>설치 열쇠가 맞습니다. 아래 두 가지를 차례로 합니다 — 2시간 안에 마쳐 주세요.</>
              : <>설치 열쇠가 맞습니다. 대표를 다시 정해 주세요.</>}
          </p>
        </div>

        {(needed || restoreStep) && (
          <div className="setup-step" data-testid="setup-restore">
            <h2 className="setup-head"><span className="setup-no">1</span> 집 PC 의 자료 옮기기 <span className="muted">(새로 시작하면 건너뜁니다)</span></h2>
            <p className="hint">
              집 서버 PC 화면 › 설정 › 보관과 백업 › <b>[전체 백업 내려받기]</b> 로 받은 zip 을 올립니다. 일 · 진행일지 · 첨부 · 구성원 목록 ·
              비밀번호가 그대로 옵니다.
            </p>
            <RestoreCard onDone={() => { setRestored(true); loadPeople(); }} />
          </div>
        )}

        <form className="card login-card setup-step" data-testid="setup-leader" onSubmit={(event) => { event.preventDefault(); void finish(); }}>
          <h2 className="setup-head">{(needed || restoreStep) && <span className="setup-no">2</span>} 대표 정하기</h2>
          {restored && (
            <p className="hint notice" data-testid="setup-restored-note">
              자료를 옮겼습니다. 이제 대표의 <b>새 비밀번호</b>를 정하면 끝납니다 — 다른 가족의 비밀번호는 집 PC 에서 쓰던 그대로 왔습니다
(비밀번호 규칙에 맞지 않으면 처음 로그인할 때 새로 정하게 됩니다).
            </p>
          )}
          <p className="hint">
            대표는 설정 · 가족 구성원 · 백업까지 모두 다룹니다. 나머지 가족의 역할과 비밀번호는 대표로 들어온 뒤 설정 › 가족 구성원에서 정합니다.
          </p>
          {people !== null && people.length > 0 && (
            <label className="login-field">
              누구를 대표로
              <select value={pick} onChange={(event) => setPick(event.target.value)} aria-label="대표로 정할 사람">
                <option value="">새 이름을 적기</option>
                {people.map((person) => (
                  <option key={person.name} value={person.name}>
                    {person.name} (지금 {ROLE_WORD[person.role] ?? person.role}{person.has_password ? "" : " · 비밀번호 없음"})
                  </option>
                ))}
              </select>
            </label>
          )}
          {!pick && (
            <label className="login-field">
              대표 이름
              <input type="text" value={name} autoComplete="username" onChange={(event) => setName(event.target.value)}
                aria-label="대표 이름" placeholder="예: 아빠" />
            </label>
          )}
          <label className="login-field">
            비밀번호
            <input type="password" value={password} autoComplete="new-password" placeholder={passwordHint(true)}
              onChange={(event) => setPassword(event.target.value)} aria-label="대표 비밀번호" />
          </label>
          <PasswordRules value={password} hosted />
          <label className="login-field">
            비밀번호 한 번 더
            <input type="password" value={again} autoComplete="new-password"
              onChange={(event) => setAgain(event.target.value)} aria-label="대표 비밀번호 한 번 더" />
          </label>
          {mismatch && <p className="field-error">두 칸이 서로 다릅니다.</p>}
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <button type="submit" disabled={busy || !ready}>{busy ? "정하는 중…" : "대표로 정하고 들어가기"}</button>
          <button type="button" className="ghost" onClick={quit}>그만두기</button>
        </form>
      </div>
    </div>
  );
}

function Title() {
  return (
    <h1 className="login-title">
      <img src="/favicon.svg" alt="" width="28" height="28" />
      느린 가족 <span className="setup-tag">처음 설정</span>
    </h1>
  );
}

import { useState } from "react";
import { api } from "../api";
import { getMe } from "../me";
import Modal from "./Modal";
import PasswordRules from "./PasswordRules";
import { passwordHint, passwordOk } from "../passwordRule";
import SecondSection from "./SecondSection";

/**
 * 내 비밀번호 (가정용 TODO 41) — 로그인한 사람이 **스스로** 비밀번호를 바꾸고, 내 모든 기기에서 로그아웃한다.
 *
 * 예전에는 대표(또는 서버 PC)가 정해 줘야 했다. 인터넷 서버에서는 서버 PC 가 없고 주소가 공개라, 본인이 바로 바꿀 수 있어야 한다
 * (잃어버린 휴대폰 · 남의 PC 에 남긴 로그인). 바꾸면 다른 기기는 모두 로그아웃되고 이 기기는 이어진다.
 */
export default function MyPassword({ onClose }: { onClose: () => void }) {
  const me = getMe();
  const hosted = Boolean(me.hosted);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const mismatch = again.length > 0 && next !== again;
  const ready = Boolean(current) && passwordOk(next, hosted) && next === again;

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.changePassword(current, next);
      setDone(true);
      setCurrent("");
      setNext("");
      setAgain("");
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const logoutAll = async () => {
    if (!window.confirm("이 기기를 포함해 내 모든 기기에서 로그아웃합니다. 비밀번호는 그대로입니다. 계속할까요?")) return;
    setBusy(true);
    try {
      await api.logoutAll();
      window.location.replace("/");   // 가정용 TODO 44 — 로그아웃 뒤에는 홈 주소로(다음 사람이 앞사람의 화면에서 시작하지 않게)
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal label="내 비밀번호" onClose={onClose} busy={busy} testId="my-password" className="own-account">
      {/* 가정용 TODO 61 — [닫기]가 창 가운데(비밀번호 바꾸기 옆)에 있어 그 아래 칸들이 창 밖의 것처럼 보였다:
          맨 위 오른쪽에 ✕, 맨 아래에 [닫기]. 가운데에는 그 칸의 단추만 둔다 */}
      <div className="my-password-head">
        <h2>내 비밀번호</h2>
        <button type="button" className="ghost small my-password-x" aria-label="닫기" title="닫기" data-testid="my-password-x" onClick={onClose} disabled={busy}>✕</button>
      </div>
      <form className="my-password" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <p className="hint"><b>{me.name}</b> 님의 비밀번호를 바꿉니다. 바꾸면 다른 기기는 모두 로그아웃되고, 이 기기는 그대로 이어집니다.</p>
        <label className="login-field">
          지금 비밀번호
          <input type="password" value={current} autoComplete="current-password" onChange={(event) => setCurrent(event.target.value)}
            aria-label="지금 비밀번호" autoFocus />
        </label>
        <label className="login-field">
          새 비밀번호
          <input type="password" value={next} autoComplete="new-password" placeholder={passwordHint(hosted)}
            onChange={(event) => setNext(event.target.value)} aria-label="새 비밀번호" />
        </label>
        <PasswordRules value={next} hosted={hosted} />
        <label className="login-field">
          새 비밀번호 한 번 더
          <input type="password" value={again} autoComplete="new-password" onChange={(event) => setAgain(event.target.value)}
            aria-label="새 비밀번호 한 번 더" />
        </label>
        {mismatch && <p className="field-error">두 칸이 서로 다릅니다.</p>}
        {problem && <p className="field-error" role="alert">{problem}</p>}
        {done && <p className="hint notice" role="status" data-testid="my-password-done">비밀번호를 바꿨습니다. 다른 기기는 로그아웃됐습니다.</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy || !ready}>{busy ? "바꾸는 중…" : "비밀번호 바꾸기"}</button>
        </div>
        <hr className="my-password-sep" />
        <p className="hint">휴대폰을 잃어버렸거나 남의 PC 에 로그인을 남겼으면 —</p>
        <div className="form-actions">
          <button type="button" className="ghost danger" data-testid="logout-all" onClick={() => void logoutAll()} disabled={busy}>
            내 모든 기기에서 로그아웃
          </button>
        </div>
      </form>
      {/* 가정용 TODO 58 — 2단계 인증(인터넷 서버에서만 선다). 칸마다 제 폼이 있어 위의 폼 밖에 둔다 */}
      {hosted && <SecondSection onBusy={setBusy} />}
      <div className="form-actions my-password-foot">
        <button type="button" className="ghost" data-testid="my-password-close" onClick={onClose} disabled={busy}>닫기</button>
      </div>
    </Modal>
  );
}

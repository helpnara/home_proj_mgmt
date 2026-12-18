import { useEffect, useState } from "react";
import { api } from "../api";

/**
 * 로그인 (가정용 TODO 5) — 다른 PC · 휴대폰에서 들어올 때. 서버 PC 는 이 화면이 뜨지 않는다(로그인 없이 관리자).
 *
 * 이름은 고른다(비밀번호를 정한 가족만 나온다) — 가족끼리 쓰는 도구라 이름을 감출 까닭이 없다(사용자 결정).
 * 로그인하면 화면을 새로 연다 — 역할에 맞는 메뉴 · 단추가 처음부터 서게.
 */
export default function Login() {
  const [names, setNames] = useState<string[] | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    api
      .loginNames()
      .then((data) => {
        setNames(data.names);
        if (data.names.length === 1) setName(data.names[0]);
      })
      .catch((err: Error) => { setNames([]); setProblem(err.message); });
  }, []);

  const submit = async () => {
    if (!name || !password) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.login(name, password);
      window.location.reload();
    } catch (err) {
      setProblem((err as Error).message);
      setPassword("");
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
        {names !== null && names.length === 0 && !problem && (
          <p className="hint warn-text" data-testid="login-no-names">
            아직 비밀번호를 정한 가족이 없습니다 — 서버 PC 에서 설정 › 가족 구성원의 [비밀번호 정하기] 로 먼저 정해 주세요.
          </p>
        )}
        <label className="login-field">
          이름
          <select value={name} onChange={(event) => setName(event.target.value)} disabled={!names?.length} aria-label="이름">
            <option value="">고르기</option>
            {(names ?? []).map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="login-field">
          비밀번호
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
            aria-label="비밀번호"
            autoFocus
          />
        </label>
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" disabled={busy || !name || !password}>
          {busy ? "들어가는 중…" : "로그인"}
        </button>
        <p className="hint login-foot">비밀번호를 잊었으면 대표나 관리자에게 새로 정해 달라고 하세요. 30일 동안 로그인이 유지됩니다.</p>
      </form>
    </div>
  );
}

import { formatDateTime } from "../util";
import { useCallback, useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { api } from "../api";
import type { LoginEvent } from "../types";
import IconTitle from "./IconTitle";

/** 처음에 세우는 줄 수 — 나머지는 그 자리에서 편다 */
const LINES = 8;
/** 살펴볼 일(틀림 · 잠김 · 설치 열쇠) — 눈에 띄게 */
const WATCH = new Set(["fail", "locked", "setup-fail", "setup-ok", "second-fail", "second-recovery", "second-off", "second-reset"]);

/**
 * 최근 로그인 (가정용 TODO 48) — 언제 · 누가 · 어디서(주소 · 기기) 들어왔거나 틀렸는지. 대표만 본다.
 *
 * 인터넷에 올린 뒤로는 낯선 접속을 알아챌 길이 있어야 한다: 모르는 기기 · 모르는 주소 · 틀린 시도가 이어지면 비밀번호를 바꾸고
 * [내 모든 기기에서 로그아웃]을 누른다. 비밀번호와 "목록에 없는 이름"은 서버가 적지 않는다.
 */
export default function LoginsCard() {
  const [items, setItems] = useState<LoginEvent[] | null>(null);
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);

  const load = useCallback(() => {
    api.recentLogins().then((data) => { setItems(data.items); setError(""); }).catch((err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  const shown = items ? (all ? items : items.slice(0, LINES)) : [];
  const fails = (items ?? []).filter((item) => item.kind === "fail" || item.kind === "locked" || item.kind === "setup-fail" || item.kind === "second-fail").length;

  return (
    <div className="card logins-card" data-testid="logins-card">
      <IconTitle icon={KeyRound}>최근 로그인</IconTitle>
      <p className="hint">
        누가 · 언제 · 어디서 들어왔는지, 틀린 시도가 있었는지 봅니다. <b>모르는 기기나 주소</b>가 보이면 그 사람의 비밀번호를 바꾸고
        머리의 [비밀번호] › <b>[내 모든 기기에서 로그아웃]</b>을 눌러 주세요. 비밀번호는 기록하지 않습니다.
      </p>
      {error ? (
        <p className="field-error" role="alert">{error}</p>
      ) : items === null ? (
        <p className="muted loading-line" role="status">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="muted">아직 기록이 없습니다 — 이 판부터 적기 시작합니다.</p>
      ) : (
        <>
          {fails > 0 && (
            <p className="hint" data-testid="logins-fails">최근 {items.length}건 가운데 <b className="warn-text">틀린 시도 {fails}건</b>.</p>
          )}
          <ul className="logins-list" data-testid="logins-list">
            {shown.map((item, index) => (
              <li key={`${item.at}-${index}`} className={WATCH.has(item.kind) ? "watch" : undefined} data-kind={item.kind}>
                <span className="logins-when" title={item.at}>{formatDateTime(item.at)}</span>
                <span className="logins-what">
                  <b>{item.name || (item.kind.startsWith("setup") ? "설치 열쇠" : "목록에 없는 이름")}</b>
                  <span className={WATCH.has(item.kind) ? "tag logins-tag watch" : "tag logins-tag"}>{item.label}</span>
                </span>
                <span className="logins-where muted">{[item.device, item.ip].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
          <p className="logins-foot">
            {items.length > LINES && (
              <button type="button" className="linkish home-more" aria-expanded={all} onClick={() => setAll((on) => !on)}>
                {all ? "접기 ▴" : `나머지 ${items.length - LINES}건 ▾`}
              </button>
            )}
            <button type="button" className="linkish home-more" onClick={load}>다시 읽기</button>
          </p>
        </>
      )}
    </div>
  );
}

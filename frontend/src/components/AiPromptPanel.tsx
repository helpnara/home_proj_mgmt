import { useEffect, useState } from "react";
import { api } from "../api";
import { copyAsPlainText } from "../plaintext";
import { COPY_FAILED } from "../clipboard";
import { isReadonly } from "../readonly";
import { storageGet, storageSet } from "../storage";

const PAST_KEY = "md-mgmt:ai-prompt-past";     // 가정용 TODO 30 (기업용 462) — 지난 정리 몇 건(이 PC)
const PAST_CHOICES = [0, 1, 3, 5];

/**
 * AI 에게 넘길 글을 **먼저 보여 주고** 복사하게 한다 (TODO 71).
 *
 * 곧바로 클립보드에 넣지 않는 이유는 하나다 — 무엇이 담기는지 모르고 누르게 하면 안 된다.
 * 사내 자료를 다른 도구에 붙여넣는 일이므로, 무엇을 옮기는지는 눈으로 확인하고 결정해야 한다.
 */
export default function AiPromptPanel({ reportId }: { reportId: number }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null); // 불러오기 실패는 그 자리에(351 — 실행 오류가 아니다)
  const [copied, setCopied] = useState(false);

  // 462 — 이 과제의 지난 확정 보고를 최근 것부터 함께(흐름을 잇고 같은 말을 되풀이하지 않게 · 받은 지시에 답하게)
  const [past, setPast] = useState<number>(() => { const kept = Number(storageGet(PAST_KEY)); return PAST_CHOICES.includes(kept) && storageGet(PAST_KEY) !== null ? kept : 3; });

  useEffect(() => {
    setText(null);
    setError(null);
    api
      .aiPrompt(reportId, past)
      .then((data) => setText(data.text))
      .catch((err: Error) => setError(err.message));
  }, [reportId, past]);

  async function copy() {
    if (!text) return;
    // 공유 주소(비보안 컨텍스트)에서는 폴백으로 넣고, 그래도 안 되면 한국어로 안내한다 (TODO 208)
    if (!(await copyAsPlainText(text))) {
      setError(COPY_FAILED);
      return;
    }
    setError(null);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 3000);
  }

  return (
    <div className="ai-prompt">
      <div className="ai-prompt-head">
        <strong>AI 요약 프롬프트</strong>
        {/* 가정용 TODO 30 (기업용 462) — 이 과제의 지난 확정 정리를 최근 것부터 함께(이 PC 가 기억) */}
        <label className="inline-label ai-prompt-level" title="이 과제의 지난 확정 정리를 최근 것부터 함께 넣습니다 — 흐름을 잇고 같은 말을 되풀이하지 않게, 받은 부탁에 답하게">
          지난 정리
          <select value={past} data-testid="ai-prompt-past"
            onChange={(event) => { const next = Number(event.target.value); setPast(next); storageSet(PAST_KEY, String(next)); }}>
            {PAST_CHOICES.map((n) => <option key={n} value={n}>{n === 0 ? "넣지 않음" : `최근 ${n}건`}</option>)}
          </select>
        </label>
        <span className="hint">
          아래 글을 복사해 <b>쓰고 있는 AI 도구</b>에 붙여넣으세요. 이 도구는 AI 를 부르지 않습니다.
        </span>
        <button className="ghost small" disabled={!text} onClick={() => void copy()}>
          {copied ? "복사했습니다" : "복사"}
        </button>
      </div>
      {text === null && !error ? (
        <p className="hint">만드는 중…</p>
      ) : (
        <textarea className="ai-prompt-box" value={text ?? ""} readOnly spellCheck={false} />
      )}
      {error && <p className="form-error">{error}</p>}
      <p className="hint">
        {/* 읽기 전용 공유에서 설정 주소는 막다른 안내 페이지다 — 글자로만 (TODO 208) */}
        앞뒤에 붙는 글은 {isReadonly() ? <b>설정 → 서식 → AI 요약 프롬프트</b> : <a href="#/settings?tab=forms">설정 → 서식 → AI 요약 프롬프트</a>}에서
        바꿉니다{isReadonly() && " (서버 PC 에서)"}.
      </p>
    </div>
  );
}

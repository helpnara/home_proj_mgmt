import { useState } from "react";
import { api } from "../api";
import { notifyError } from "../notify";
import { formatDate } from "../util";
import type { Entry } from "../types";

/**
 * 확인 부탁 (가정용 TODO 109) — 이 일지를 누가 봐 달라고 짚는다.
 *
 * 사용자 — "내가 아내에게 여행 후보지 목록을 주면 아내가 보고 검토해서 피드백을 줄 수 있게 … 들어와서 확인하지 않으면 전혀 모르고 있게 되는 상황."
 * 받은 사람의 홈 "내 차례" 에 서고, 알림을 켠 기기로 휴대폰 알림이 간다. 받은 사람이 👍 를 누르거나 메모를 남기면(또는 [확인했어요]) 내려간다.
 *
 * - 부탁하기 · 거두기: 그 일의 담당이나 그 일지를 쓴 사람(`canAsk`)
 * - 받을 수 있는 사람: 로그인 계정이 있는 가족(`accounts`) 가운데 나 말고
 */
export default function EntryAsk({ entry, me, accounts, canAsk, onChanged }: {
  entry: Entry; me: string; accounts: string[]; canAsk: boolean; onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const asks = entry.asks ?? [];
  const mine = asks.find((item) => item.to === me && !item.done_at);
  const others = accounts.filter((name) => name !== me);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onChanged();
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!mine && asks.length === 0 && !(canAsk && others.length > 0)) return null;
  return (
    <div className="entry-ask" data-testid="entry-ask">
      {mine && (
        <p className="ask-banner" data-testid="ask-banner">
          <span><b>{mine.by || "가족"}</b> 님이 확인을 부탁했어요{mine.note ? <> — “{mine.note}”</> : null}</span>
          <button type="button" className="small" data-testid="ask-done" disabled={busy} onClick={() => void run(() => api.askDone(entry.id))}>확인했어요</button>
        </p>
      )}
      {(asks.length > 0 || (canAsk && others.length > 0)) && (
        <p className="ask-line">
          {/* 가정용 TODO 114 — "확인 부탁" 글자 대신 🙏 아이콘(👍 · 💬 와 한 줄, 같은 모양). 부탁할 수 있으면 단추(누르면 받을 사람 고르기),
              아니면 이름표 앞의 표시만. 부탁이 있어도 같은 단추로 더 부탁한다("더 부탁하기" 글자는 뺐다) */}
          {canAsk && others.length > 0 ? (
            <button type="button" className="ask-open" data-testid="ask-open" aria-expanded={open}
              aria-label={asks.length > 0 ? "확인 더 부탁하기" : "확인 부탁하기"} title={asks.length > 0 ? "확인 부탁 — 다른 사람에게 더 부탁하기" : "확인 부탁 — 이 일지를 봐 달라고 부탁하기"}
              onClick={() => { if (open) { setOpen(false); return; } setPicked([]); setNote(""); setOpen(true); }}>🙏</button>
          ) : asks.length > 0 ? <span className="ask-label" role="img" aria-label="확인 부탁" title="확인 부탁">🙏</span> : null}
          {asks.map((item) => (
            <span key={item.to} className={item.done_at ? "tag ask-chip done" : "tag ask-chip"} data-testid="ask-chip"
              title={item.done_at ? `${formatDate(item.done_at)} 확인` : `${item.by ?? ""} 님이 ${item.at ? formatDate(item.at) : ""} 부탁 — 아직 확인 전`}>
              {item.to} {item.done_at ? "✓ 확인" : "· 아직"}
              {canAsk && !item.done_at && (
                <button type="button" className="ask-withdraw" aria-label={`${item.to} 님에게 한 부탁 거두기`} title="부탁 거두기" disabled={busy}
                  onClick={() => void run(() => api.withdrawAsk(entry.id, item.to))}>×</button>
              )}
            </span>
          ))}
        </p>
      )}
      {open && (
        <div className="ask-form" data-testid="ask-form">
          <p className="hint">이 일지를 봐 달라고 부탁합니다. 받은 사람의 홈 “내 차례” 에 서고, 알림을 켠 휴대폰으로 알림이 갑니다.</p>
          <div className="ask-people">
            {others.map((name) => (
              <label key={name} className="inline-label ask-person">
                <input type="checkbox" checked={picked.includes(name)}
                  onChange={(event) => setPicked((now) => (event.target.checked ? [...now, name] : now.filter((item) => item !== name)))} />
                {name}
              </label>
            ))}
          </div>
          <input type="text" value={note} maxLength={200} placeholder="한 줄 덧붙이기(선택) — 예: 주말까지 골라 줘" aria-label="부탁에 덧붙이는 한 줄"
            onChange={(event) => setNote(event.target.value)} />
          <div className="ask-actions">
            {/* 가정용 TODO 118 — 양식의 단추는 오른쪽 끝에 [취소] → [주 단추](docs/DESIGN.md 8) */}
            <button type="button" className="ghost small" disabled={busy} onClick={() => setOpen(false)}>취소</button>
            <button type="button" className="primary small" data-testid="ask-send" disabled={busy || picked.length === 0}
              onClick={() => void run(() => api.askEntry(entry.id, picked, note)).then(() => setOpen(false))}>부탁하기</button>
          </div>
        </div>
      )}
    </div>
  );
}

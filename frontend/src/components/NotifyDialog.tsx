import { useEffect, useState } from "react";
import { api } from "../api";
import { getMe } from "../me";
import { currentEndpoint, disablePush, enablePush, isIos, pushSupport } from "../push";
import type { PushState } from "../types";
import Modal from "./Modal";

/**
 * 휴대폰 알림 (가정용 TODO 109) — 이 기기에서 켜고 끄기 · 받을 종류 · 시험 알림 · 켜는 방법.
 *
 * 사용자 — "앱 알림을 켜는 방법에 대해서도 자세하게 알려줘". 기기마다 사정이 달라(아이폰은 홈 화면에 추가한 앱에서만) 이 창이
 * **지금 이 기기에서 되는지**를 먼저 말해 주고, 안 되면 무엇을 하면 되는지 차례로 적는다.
 */
export default function NotifyDialog({ onClose }: { onClose: () => void }) {
  const me = getMe();
  const support = pushSupport();
  const [state, setState] = useState<PushState | null>(null);
  const [endpoint, setEndpoint] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [denied, setDenied] = useState(support === "ok" && Notification.permission === "denied");

  const load = async () => {
    const here = await currentEndpoint();
    setEndpoint(here);
    setState(await api.pushState(here).catch(() => null));
  };
  useEffect(() => { void load(); }, []);

  const on = Boolean(state?.here && endpoint);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      const text = (err as Error).message;
      if (text === "DENIED") setDenied(true);
      else setNote({ tone: "warn", text: text || "알림을 켜지 못했습니다 — 잠시 뒤 다시 해 주세요." });
    } finally {
      setBusy(false);
    }
  };
  const turnOn = () => run(async () => {
    await enablePush(state?.key ?? "");   // 권한부터 묻는다 — 단추를 누른 그 자리에서만 물을 수 있다
    await load();
    setNote({ tone: "ok", text: "이 기기에서 알림을 켰습니다. [시험 알림 보내기] 로 실제로 오는지 확인해 보세요." });
  });
  const turnOff = () => run(async () => {
    await disablePush();
    await load();
    setNote({ tone: "ok", text: "이 기기의 알림을 껐습니다." });
  });
  const test = () => run(async () => {
    const result = await api.pushTest();
    setNote(result.sent > 0
      ? { tone: "ok", text: `시험 알림을 ${result.sent}대에 보냈습니다. 몇 초 안에 오지 않으면 아래 “알림이 오지 않을 때” 를 봐 주세요.` }
      : result.gone > 0 ? { tone: "warn", text: "이 기기의 알림 등록이 사라져 있었습니다 — [이 기기에서 알림 켜기] 를 다시 눌러 주세요." }
      : result.failed > 0 ? { tone: "warn", text: `알림을 보내지 못했습니다${result.why ? ` (${result.why})` : ""} — 잠시 뒤 다시 해 보고, 계속 안 되면 이 문구를 알려 주세요.` }
      : { tone: "warn", text: "보낼 기기가 없습니다 — [이 기기에서 알림 켜기] 를 눌러 주세요." });
    await load();
  });
  const setPref = async (key: "now" | "mine" | "digest", value: boolean) => {
    // 누르자마자 표시한다(서버 답을 기다리면 누른 것이 안 먹은 듯 보인다) — 실패하면 되돌리고 알린다
    setState((now) => (now ? { ...now, prefs: { ...now.prefs, [key]: value } } : now));
    setNote(null);
    try {
      const result = await api.pushPrefs({ [key]: value });
      setState((now) => (now ? { ...now, prefs: result.prefs } : now));
    } catch (err) {
      setState((now) => (now ? { ...now, prefs: { ...now.prefs, [key]: !value } } : now));
      setNote({ tone: "warn", text: (err as Error).message });
    }
  };
  const hour = state?.digest_hour ?? 20;

  return (
    <Modal label="알림" onClose={onClose} busy={busy} testId="notify-dialog" className="own-account notify-dialog">
      <div className="my-password-head">
        <h2>알림</h2>
        <button type="button" className="ghost small" onClick={onClose} aria-label="닫기">✕</button>
      </div>
      <p className="hint">앱을 열지 않아도 휴대폰으로 알려 줍니다 — 누가 확인을 부탁했을 때, 내 글에 메모나 답이 달렸을 때, 내가 담당하거나 참여하는 일에 새 글이 올라왔을 때.</p>

      {!me.name ? (
        <p className="notify-state warn" data-testid="notify-state">이름으로 로그인한 뒤에 알림을 켤 수 있습니다.</p>
      ) : support === "insecure" ? (
        <p className="notify-state warn" data-testid="notify-state">이 주소에서는 휴대폰 알림을 쓸 수 없습니다 — 인터넷 서버(https 주소)로 들어왔을 때만 됩니다.</p>
      ) : support === "need-install" ? (
        <div className="notify-state warn" data-testid="notify-state">
          <p><b>이 화면에서는 알림을 켤 수 없습니다.</b> 아이폰 · 아이패드는 <b>홈 화면에 추가한 앱</b>에서만 알림이 됩니다.</p>
          <ol className="notify-steps">
            <li>사파리로 이 주소를 엽니다.</li>
            <li>아래(아이패드는 위)의 <b>공유</b> 단추(네모에서 화살표가 나가는 그림)를 누릅니다.</li>
            <li><b>홈 화면에 추가</b>를 고르고 [추가].</li>
            <li>홈 화면에 생긴 <b>느린 가족</b> 아이콘으로 열어 로그인한 뒤, 이 창을 다시 엽니다.</li>
          </ol>
        </div>
      ) : support === "unsupported" ? (
        <p className="notify-state warn" data-testid="notify-state">
          이 브라우저는 휴대폰 알림을 지원하지 않습니다.{isIos() ? " 아이폰 · 아이패드는 iOS 16.4 이상이어야 합니다(설정 › 일반 › 소프트웨어 업데이트). 홈 화면의 앱을 지우고 사파리로 다시 추가해 보세요." : " 크롬 · 엣지 · 사파리 최신 판으로 열어 주세요."}
        </p>
      ) : state === null ? (
        <p className="muted loading-line" role="status">불러오는 중…</p>
      ) : !state.available ? (
        <p className="notify-state warn" data-testid="notify-state">이 서버에서는 알림을 보낼 수 없습니다{state.reason === "server" ? " — 알림 부품이 없습니다(대표에게 알려 주세요)." : "."}</p>
      ) : (
        <>
          <p className={on ? "notify-state on" : "notify-state"} data-testid="notify-state">
            <b>이 기기: {on ? "알림 켜짐" : "알림 꺼짐"}</b>
            <span className="muted"> · {me.name} 님의 알림 받는 기기 {state.devices}대</span>
          </p>
          {denied && !on && (
            <div className="notify-state warn" data-testid="notify-denied">
              <p><b>이 기기에서 알림이 막혀 있습니다.</b> 한 번 [허용 안 함] 을 고르면 앱이 다시 물어볼 수 없어, 기기 설정에서 풀어야 합니다.</p>
              <ul className="notify-steps">
                <li><b>아이폰 · 아이패드</b> — 설정 › 알림 › 느린 가족 › [알림 허용] 켜기</li>
                <li><b>안드로이드(크롬)</b> — 주소 줄의 자물쇠 › 권한 › 알림 › 허용</li>
                <li><b>PC(크롬 · 엣지)</b> — 주소 줄의 자물쇠 › 알림 › 허용</li>
              </ul>
            </div>
          )}
          <div className="notify-actions">
            {on
              ? <button type="button" className="ghost" data-testid="notify-off" disabled={busy} onClick={() => void turnOff()}>이 기기 알림 끄기</button>
              : <button type="button" className="primary" data-testid="notify-on" disabled={busy} onClick={() => void turnOn()}>이 기기에서 알림 켜기</button>}
            {state.devices > 0 && <button type="button" data-testid="notify-test" disabled={busy} onClick={() => void test()}>시험 알림 보내기</button>}
          </div>
          {note && <p className={note.tone === "ok" ? "notify-note ok" : "notify-note warn"} role="status" data-testid="notify-note">{note.text}</p>}
          <fieldset className="notify-prefs">
            <legend>받을 알림 <span className="muted">(내 모든 기기에 같이 적용)</span></legend>
            <label className="inline-label">
              <input type="checkbox" data-testid="notify-pref-now" checked={state.prefs.now} disabled={busy} onChange={(event) => void setPref("now", event.target.checked)} />
              바로 알림 — 확인 부탁을 받았을 때 · 내 글에 메모나 답이 달렸을 때 · 내 부탁을 확인했을 때
            </label>
            <label className="inline-label">
              <input type="checkbox" data-testid="notify-pref-mine" checked={state.prefs.mine} disabled={busy} onChange={(event) => void setPref("mine", event.target.checked)} />
              내 일의 새 글 — 내가 담당하거나 참여하는(함께하는 사람에 이름이 있는) 일에 새 일지가 올라왔을 때
            </label>
            <label className="inline-label">
              <input type="checkbox" data-testid="notify-pref-digest" checked={state.prefs.digest} disabled={busy} onChange={(event) => void setPref("digest", event.target.checked)} />
              하루 한 번 — 그 밖에 아직 확인하지 않은 가족 소식이 있으면 저녁 {hour > 12 ? hour - 12 : hour}시에 한 줄
            </label>
          </fieldset>
        </>
      )}

      <details className="notify-guide" data-testid="notify-guide">
        <summary>알림 켜는 방법 — 기기마다</summary>
        <h3>아이폰 · 아이패드</h3>
        <ol className="notify-steps">
          <li>iOS 16.4 이상이어야 합니다(설정 › 일반 › 정보에서 확인).</li>
          <li><b>홈 화면에 추가한 느린 가족 앱</b>으로 엽니다 — 사파리 탭으로 연 화면에서는 켤 수 없습니다.</li>
          <li>로그인한 뒤 위쪽 종 모양 단추(휴대폰은 더보기 › 알림 설정)로 이 창을 엽니다.</li>
          <li>[이 기기에서 알림 켜기] 를 누르고, 아이폰이 묻는 창에서 <b>[허용]</b>.</li>
          <li>[시험 알림 보내기] 로 실제로 오는지 봅니다(앱을 닫은 채로도 와야 합니다).</li>
        </ol>
        <h3>안드로이드</h3>
        <ol className="notify-steps">
          <li>크롬으로 열어 로그인합니다(홈 화면에 추가한 앱이어도 됩니다).</li>
          <li>이 창에서 [이 기기에서 알림 켜기] › 크롬이 묻는 창에서 <b>[허용]</b>.</li>
          <li>[시험 알림 보내기] 로 확인합니다.</li>
        </ol>
        <h3>PC</h3>
        <ol className="notify-steps">
          <li>크롬 · 엣지로 열어 [이 기기에서 알림 켜기] › 주소 줄 아래 묻는 창에서 <b>[허용]</b>.</li>
          <li>브라우저가 켜져 있을 때 화면 구석에 알림이 뜹니다.</li>
        </ol>
        <h3>알림이 오지 않을 때</h3>
        <ul className="notify-steps">
          <li>기기의 <b>방해금지 · 집중 모드</b>가 켜져 있으면 알림이 조용히 쌓입니다.</li>
          <li>아이폰: 설정 › 알림 › 느린 가족에서 [알림 허용] · 잠금 화면 · 배너가 켜져 있는지 봅니다.</li>
          <li>홈 화면의 앱을 지웠다 다시 추가했으면 알림도 <b>다시 켜야</b> 합니다.</li>
          <li>휴대폰과 PC 를 모두 쓰면 <b>기기마다</b> 한 번씩 켭니다.</li>
        </ul>
      </details>
      <div className="form-actions">
        <button type="button" onClick={onClose}>닫기</button>
      </div>
    </Modal>
  );
}

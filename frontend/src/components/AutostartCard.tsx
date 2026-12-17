import { useEffect, useState } from "react";
import { Power } from "lucide-react";
import { api } from "../api";
import type { AutostartStatus } from "../types";
import { useNotifyError } from "../notify";
import CardIntro from "./CardIntro";
import IconTitle from "./IconTitle";

/**
 * PC 를 켜면 함께 켜기 (가정용 TODO 35 S1).
 *
 * 서버 PC 를 켠 뒤 `run.bat` 을 손으로 켜야 했다 — 잊으면 가족이 다른 기기에서 열 수 없다.
 * 켜면 윈도우 시작프로그램 폴더에 실행 파일 하나를 두고, 끄면 그 파일을 지운다(레지스트리는 건드리지 않는다).
 * 윈도우가 아니면 칸을 숨긴다.
 */
export default function AutostartCard() {
  const [status, setStatus] = useState<AutostartStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError();

  useEffect(() => {
    api.autostart().then(setStatus).catch(() => undefined);
  }, []);

  if (!status || !status.windows) return null;

  async function change(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.setAutostart(enabled));
      setNotice(enabled ? "켰습니다. 다음에 PC 를 켜고 로그인하면 함께 켜집니다." : "껐습니다. 이제 run.bat 을 눌러 켭니다.");
      window.setTimeout(() => setNotice(null), 5000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const options = (status.args ?? []).join(" ");
  return (
    <div className="card" data-testid="autostart-card">
      <IconTitle icon={Power}>PC 를 켜면 함께 켜기</IconTitle>
      <CardIntro id="autostart">
        서버 PC 를 켜고 윈도우에 로그인하면 느린 가족이 <b>저절로 켜집니다</b> — <code>run.bat</code> 을 누르지 않아도
        가족이 다른 기기에서 바로 열 수 있습니다. 창은 작업 표시줄에 작게 뜨고, 브라우저는 열지 않습니다.
      </CardIntro>
      {status.supported ? (
        <>
          <label className="check-label autostart-toggle">
            <input
              type="checkbox"
              data-testid="autostart-toggle"
              checked={status.enabled}
              disabled={busy}
              onChange={(event) => void change(event.target.checked)}
            />
            <span>
              <b>PC 를 켜면 함께 켜기</b>
              <span className="hint">
                {status.enabled
                  ? `켜져 있습니다${options ? ` — 지금 켠 옵션(${options}) 그대로 켭니다` : ""}.`
                  : "꺼져 있습니다 — PC 를 켠 뒤 run.bat 을 눌러 켭니다."}
              </span>
            </span>
          </label>
          {status.enabled && status.stale && (
            <p className="hint warn-text" data-testid="autostart-stale">
              등록해 둔 내용이 지금과 다릅니다(프로그램 폴더를 옮겼거나 다른 옵션으로 켰습니다).{" "}
              <button type="button" className="ghost small" disabled={busy} onClick={() => void change(true)}>
                지금 것으로 다시 등록
              </button>
            </p>
          )}
          {notice && <p className="hint notice">{notice}</p>}
          <p className="hint">
            시작프로그램 폴더에 파일 하나(<code>{status.path?.split(/[\\/]/).pop()}</code>)를 두는 방식입니다. 끄면 그 파일을
            지웁니다. 작업 관리자 › 시작 앱에서 꺼도 됩니다.
          </p>
        </>
      ) : (
        <p className="hint" data-testid="autostart-reason">지금은 쓸 수 없습니다 — {status.reason}</p>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import { api } from "../api";
import { useNotifyError } from "../notify";
import CardIntro from "./CardIntro";
import IconTitle from "./IconTitle";

/**
 * 정리 기준 주기 (TODO 369) — 예전에는 7일로 굳은 글자였고, 실제로는 어디에도 쓰이지 않았다.
 * 이제 설정에서 고치고, 두 곳이 따른다: 홈 "한동안 돌아보지 못한 일"(주기를 넘긴 것만) ·
 * 정리 화면의 마지막 정리 D+ 색(주기를 넘기면 노랑, 두 배를 넘기면 빨강).
 */
export default function ReportCycleCard({ current, onSaved }: { current: number; onSaved: () => void }) {
  const [value, setValue] = useState(String(current));
  const [saved, setSaved] = useState(current);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError();
  useEffect(() => {
    setValue(String(current));
    setSaved(current);
  }, [current]);

  const number = Number(value);
  const problem = !/^\d+$/.test(value.trim()) || number < 1 || number > 365 ? "1 ~ 365 사이의 날수를 적어 주세요." : null;

  async function save() {
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveSettings({ report_cycle_days: number });
      setSaved(number);
      setNotice("저장했습니다. 홈과 정리 화면이 이 주기를 따릅니다.");
      window.setTimeout(() => setNotice(null), 4000);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" data-testid="report-cycle-card">
      <IconTitle icon={Gauge}>정리 기준 주기</IconTitle>
      <CardIntro id="report-cycle">
        마지막 정리에서 <b>이 날수가 지나면 "정리가 밀렸다"</b>고 봅니다. 가족 기본은 <b>한 달(30일)</b>입니다 — 매주 정리하면 7일, 격주면 14일로 바꾸세요.
        <br />
        홈의 <b>한동안 돌아보지 못한 일</b>에는 이 날수를 넘긴 일만 서고, 정리 화면의 <b>마지막 정리</b> 칸은 이 날수를 넘기면 노랗게,
        두 배를 넘기면 빨갛게 보입니다.
      </CardIntro>
      <div className="form-row">
        <label>
          기준 주기(일)
          <input type="number" min={1} max={365} value={value} onChange={(event) => setValue(event.target.value)}
            aria-invalid={problem ? true : undefined} />
        </label>
        <p className="hint effect-hint">
          {problem ? <span className="field-error">{problem}</span> : <>D+{number} 를 넘으면 노랑 · D+{number * 2} 를 넘으면 빨강</>}
        </p>
      </div>
      {notice && <p className="hint notice">{notice}</p>}
      <div className="form-actions">
        <button disabled={busy || Boolean(problem) || number === saved} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}

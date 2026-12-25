import { NO_CHANGE } from "../unsaved";
import { useEffect, useState } from "react";
import { api } from "../api";
import { useEditedUnsaved } from "../util";
import CardIntro from "./CardIntro";
import { FileText } from "lucide-react";
import IconTitle from "./IconTitle";
import { useNotifyError } from "../notify";

/**
 * 정리 초안 서식.
 *
 * 지금까지 `정리 요약 / 특이사항 및 이슈 / 다음 계획` 이 코드에 박혀 있어,
 * 회의체마다 양식이 다르면 매번 손으로 고쳐야 했다.
 */
export default function ReportTemplateCard() {
  const [template, setTemplate] = useState("");
  const [fallback, setFallback] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로
  // 마지막으로 불러온 서식 — 고치다 메뉴를 누르면 묻는다 (TODO 211 ②)
  const [saved, setSaved] = useState<string | null>(null);
  const edited = useEditedUnsaved("settings:report-template", template, saved, busy);

  useEffect(() => {
    api
      .settings()
      .then((s) => {
        setTemplate(s.report_template ?? "");
        setSaved(s.report_template ?? "");
      })
      .catch(() => undefined);
    api.settingsDefaults().then((d) => setFallback(d.report_template)).catch(() => undefined);
  }, []);

  // {summary} 가 없으면 미정리 진행 내용이 통째로 사라진다. 저장 전에 막는다.
  const missingSummary = template.trim() !== "" && !template.includes("{summary}");

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveSettings({ report_template: template });
      setTemplate(saved.report_template ?? "");
      setSaved(saved.report_template ?? "");
      setNotice("저장했습니다.");
      window.setTimeout(() => setNotice(null), 3000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card wide">
      <IconTitle icon={FileText}>정리 초안 서식</IconTitle>
      <CardIntro id="report-template">
        [정리 초안 만들기]로 만드는 문서의 뼈대입니다. <code>{"{summary}"}</code> 자리에{" "}
        <b>마지막 정리 이후의 진행일지</b>가 들어갑니다. 비워 두면 기본 서식을 씁니다.
      </CardIntro>
      <textarea
        className="template-box"
        value={template}
        onChange={(event) => setTemplate(event.target.value)}
        placeholder={fallback}
        spellCheck={false}
      />
      {missingSummary && (
        <p className="hint warn-text">
          <code>{"{summary}"}</code> 가 없습니다. 이대로 두면 진행 내용이 초안에 들어가지 않아
          기본 서식이 대신 쓰입니다.
        </p>
      )}
      {notice && <p className="hint notice">{notice}</p>}
      <div className="form-actions">
        <button className="ghost" disabled={!template} onClick={() => setTemplate("")}>
          기본 서식으로
        </button>
        <button disabled={busy || !edited} title={edited ? undefined : NO_CHANGE} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}

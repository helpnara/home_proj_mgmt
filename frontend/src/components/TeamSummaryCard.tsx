import { useState } from "react";
import { FileText } from "lucide-react";
import { api } from "../api";
import { copyText } from "../clipboard";
import { renderMarkdown } from "../markdown";
import { notifyError, notifyInfo } from "../notify";
import CardIntro from "./CardIntro";
import IconTitle from "./IconTitle";
import { printReport } from "./ReportEditor";

const THIS_YEAR = String(new Date().getFullYear());

/**
 * 연말 팀 성과 정리 (TODO 366 · 전수 검토 D10) — AI 없이 그 해의 숫자와 표만 한 장 md 로.
 * 숫자는 홈과 같은 곳에서 센다. [복사] · [md 내려받기] · [인쇄].
 */
export default function TeamSummaryCard() {
  const [year, setYear] = useState(THIS_YEAR);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const years = Array.from({ length: 6 }, (_, i) => String(Number(THIS_YEAR) - i));

  async function make() {
    setBusy(true);
    try {
      setText((await api.teamSummary(year)).markdown);
    } catch (err) {
      notifyError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!text) return;
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${year}-팀성과정리.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="card team-summary-card" data-testid="team-summary-card">
      <IconTitle icon={FileText}>팀 성과 정리</IconTitle>
      <CardIntro id="team-summary">
        그 해의 과제 수 · 마친 과제 · 기대 · 실증 효과 · 보고 · 접수 · 담당자별 표를 한 장으로 만듭니다(AI 없이 숫자만, 홈과 같은 기준).
        연말 보고 자료의 바탕으로 복사하거나 인쇄하세요.
      </CardIntro>
      <div className="form-row team-summary-row">
        <label>
          연도
          <select value={year} onChange={(event) => { setYear(event.target.value); setText(null); }}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <button disabled={busy} onClick={() => void make()}>{busy ? "만드는 중…" : "만들기"}</button>
        {text && (
          <>
            <button className="ghost" onClick={async () => {
              if (await copyText(text)) notifyInfo("팀 성과 정리를 복사했습니다(마크다운).");
              else notifyError("복사하지 못했습니다 — 이 PC 의 브라우저가 복사를 막았습니다.");
            }}>복사</button>
            <button className="ghost" onClick={download}>md 내려받기</button>
            <button className="ghost" onClick={() => printReport(`${year}년 팀 성과 정리`, renderMarkdown(text.replace(/^# .*\n/, "")))}>인쇄</button>
          </>
        )}
      </div>
      {text && <div className="markdown team-summary-preview" data-testid="team-summary-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />}
    </div>
  );
}

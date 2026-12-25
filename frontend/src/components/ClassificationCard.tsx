import { NO_CHANGE } from "../unsaved";
import { useEffect, useState } from "react";
import { usePhone } from "../phone";
import { api } from "../api";
import type { ClassificationKey, Meta } from "../types";
import { RHYTHMS, useEditedUnsaved } from "../util";
import { listProblem } from "../inputRules";
import { enterToSave } from "./enterSave";
import CardIntro from "./CardIntro";
import { Inbox } from "lucide-react";
import ClassValuesPanel from "./ClassValuesPanel";
import IconTitle from "./IconTitle";
import { useNotifyError } from "../notify";

/** 서버와 같은 상한 (TODO 214 U6) — 분류 30자 20개 */
const CLASS_MAX_ITEMS = 20;
const CLASS_MAX_LEN = 30;

/**
 * 일의 분류 넷의 목록 (TODO 136 · 275).
 * 가정용 TODO 2 — 원래 *일의 분류 · 접수* 카드(IntakeSettingsCard)였다. 접수 서식 · 묵힘 기준 · 사전점검을 빼고 분류만 남겼다.
 */
export default function ClassificationCard({ meta, onSaved }: { meta: Meta; onSaved: () => void }) {
  const [lists, setLists] = useState<Record<ClassificationKey, string>>(() => ({
    nature: "",
    category: "",
    delivery: "",
    cost_kind: "",
  }));
  const [busy, setBusy] = useState(false);
  const phone = usePhone();   // 가정용 TODO 46 — 휴대폰에서는 줄을 줄인다
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로
  // 마지막으로 불러온 값 — 이것과 다르면 "저장 안 함" (TODO 211 ②)
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    // 가정용 TODO 26 — 성격 칸에는 사용자 값만(고정 넷은 위에 딱지로 — 고치거나 지울 수 없다)
    const next = Object.fromEntries(meta.classifications.map((info) => [info.key,
      (info.key === "nature" ? info.items.filter((item) => !RHYTHMS.includes(item)) : info.items).join("\n")])) as Record<
      ClassificationKey,
      string
    >;
    setSaved({ lists: next });
    setLists(next);
  }, [meta.classifications]);

  const edited = useEditedUnsaved("settings:intake", { lists }, saved, busy);

  const listProblems = Object.fromEntries(
    meta.classifications.map((info) => [info.key, info.key === "nature" && !(lists[info.key] ?? "").trim() ? null   // 성격은 더할 값이 없어도 된다(고정 넷)
      : listProblem(lists[info.key] ?? "", info.key === "nature" ? CLASS_MAX_ITEMS - RHYTHMS.length : CLASS_MAX_ITEMS, CLASS_MAX_LEN)]),
  ) as Record<string, string | null>;
  const problemCount = Object.values(listProblems).filter(Boolean).length;
  const canSave = !busy && problemCount === 0 && edited;   // 가정용 TODO 82 (기업용 525) — 고친 것이 있을 때만


  // 가정용 TODO 12 — 가족용 기본 목록(체험 자료와 같은 값)으로 채운다. [저장] 을 눌러야 바뀌고, 저장할 때 쓰는 값이 빠지면 묻는다
  async function fillDefaults() {
    try {
      const { classifications: family } = await api.settingsDefaults();
      setLists((prev) => ({
        ...prev,
        ...Object.fromEntries(Object.entries(family).map(([key, items]) => [key,
          (key === "nature" ? items.filter((item) => !RHYTHMS.includes(item)) : items).join("\n")])),
      }));
      setNotice("기본 목록으로 채웠습니다. [저장] 을 눌러야 바뀝니다.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function save() {
    if (!canSave) return;
    // 275 — 쓰는 값을 목록에서 빼면(이름만 고친 경우 포함) 기존 일에는 옛 값이 남는다 — 먼저 묻는다
    try {
      const { usage } = await api.classificationUsage();
      const dropped = meta.classifications.flatMap((info) => {
        const now = [...(lists[info.key] ?? "").split("\n").map((line) => line.trim()).filter(Boolean),
          ...(info.key === "nature" ? RHYTHMS : [])];   // 가정용 TODO 26 — 고정 넷은 늘 목록에
        return (usage[info.key] ?? []).filter((row) => row.listed && !now.includes(row.value) && row.projects > 0)
          .map((row) => `${info.label} ‘${row.value}’ (일 ${row.projects})`);
      });
      if (dropped.length && !window.confirm(`쓰는 값을 목록에서 뺍니다:\n${dropped.join("\n")}\n\n기존 일에는 옛 값이 그대로 남습니다(목록에 없음). `
        + "이름을 바꾸려는 것이면 [취소]하고 아래 [값 정리]의 [이름 바꾸기]를 쓰세요. 그대로 저장할까요?")) return;
    } catch {
      /* 쓰는 수를 못 읽어도 저장은 막지 않는다 */
    }
    setBusy(true);
    setError(null);
    try {
      await api.saveSettings({ classifications: lists as unknown as Record<string, string[]> });
      setSaved({ lists });
      onSaved();
      setNotice("저장했습니다.");
      window.setTimeout(() => setNotice(null), 3000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card wide intake-settings" onKeyDown={enterToSave(() => void save(), canSave)}>
      <IconTitle icon={Inbox}>일의 분류</IconTitle>
      <CardIntro id="intake">
        일의 <b>성격 · 분류 · 하는 방법 · 돈 구분</b> 목록입니다. <b>한 줄에 하나</b>씩, 목록마다{" "}
        <b>
          {CLASS_MAX_LEN}자 {CLASS_MAX_ITEMS}개까지
        </b>{" "}
        적습니다. 목록에서 뺀 값도 이미 적힌 일에서는 지워지지 않습니다.
      </CardIntro>
      <div className="class-lists">
        {meta.classifications.map((info) => (
          <label key={info.key}>
            {info.label}
            {info.key === "nature" && (
              <span className="rhythm-fixed" data-testid="nature-fixed">
                {RHYTHMS.map((item) => <span key={item} className="tag" title="고정 값 — 고치거나 지울 수 없습니다">🔒 {item}</span>)}
              </span>
            )}
            <textarea
              value={lists[info.key] ?? ""}
              onChange={(e) => setLists((prev) => ({ ...prev, [info.key]: e.target.value }))}
              rows={phone ? Math.min(8, Math.max(2, (lists[info.key] ?? "").split("\n").length + 1)) : 6}
              spellCheck={false}
              aria-invalid={listProblems[info.key] ? true : undefined}
            />
            {listProblems[info.key] && <span className="field-error">{listProblems[info.key]}</span>}
            {/* 가정용 TODO 26 — 성격 = 반복 주기: 고정 넷 + 더한 값 */}
            {info.key === "nature" && (
              <span className="hint" data-testid="nature-rhythm-hint">위 칸에는 <b>더할 값</b>만 적습니다(반복하지 않는 이름표 — 예: 기타).</span>
            )}
          </label>
        ))}
      </div>
      {/* 275 — 값마다 쓰는 수 · 이름 바꾸기(쓰는 일도 함께) */}
      <ClassValuesPanel meta={meta} onChanged={onSaved} />
      {notice && <p className="hint notice">{notice}</p>}
      <div className="form-actions">
        <button data-write className="ghost" disabled={busy} onClick={() => void fillDefaults()}
                title="체험 자료와 같은 가족용 목록으로 채웁니다">
          기본값으로
        </button>
        {problemCount > 0 && <span className="form-warn">고칠 칸 {problemCount}곳 — 칸 옆의 안내를 보세요.</span>}
        <button disabled={!canSave} title={edited ? undefined : NO_CHANGE} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}

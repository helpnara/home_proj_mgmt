import { useEffect, useRef, useState } from "react";
import { Tags } from "lucide-react";
import { api } from "../api";
import { notifyError } from "../notify";
import type { ExperienceSkill, SkillDictionary, SkillEntry } from "../types";
import { axisLabel, useEditedUnsaved } from "../util";
import CardIntro from "./CardIntro";
import IconTitle from "./IconTitle";
import DictionaryEditor, { type DictRow } from "./DictionaryEditor";

const AXES: ExperienceSkill["axis"][] = ["기술", "업무", "리더십", "문제해결"];

type Row = DictRow;

/** 280 — 정리함 · 다른 길로 사전이 바뀌었다는 알림. 이 카드가 옛 사전을 들고 [저장]으로 덮지 않게 다시 읽는다 */
export const SKILL_DICTIONARY_CHANGED = "skill-dictionary-changed";

const keyOf = (text: string) => text.replace(/[\s·・‧•_\-,]+/g, "").toLowerCase();
const bigrams = (text: string) => { const k = keyOf(text); const out = new Set<string>(); for (let i = 0; i < k.length - 1; i += 1) out.add(k.slice(i, i + 2)); return out; };
const likeness = (a: string, b: string) => {
  const x = bigrams(a), y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  x.forEach((g) => { if (y.has(g)) both += 1; });
  return (2 * both) / (x.size + y.size);
};

/**
 * 407 — 중분류가 빈 역량에 권할 중분류(많아야 3개): ① 기본 사전에 같은 이름 · 다른 이름이 있으면 그 중분류
 * ② 같은 축에서 이름이 가까운 역량의 중분류 ③ 그래도 없으면 같은 축에서 가장 많이 쓴 중분류.
 */
export function suggestGroupsFor(row: Row, rows: Row[], defaults: Record<string, string>): string[] {
  const out: string[] = [];
  const add = (g: string) => { if (g && !out.includes(g)) out.push(g); };
  for (const label of [row.name, ...row.aliases]) add(defaults[keyOf(label)] ?? "");
  const peers = rows.filter((r) => r !== row && r.axis === row.axis && (r.group ?? "").trim());
  peers.map((r) => ({ g: (r.group ?? "").trim(), s: Math.max(...[r.name, ...r.aliases].map((l) => likeness(row.name, l))) }))
    .filter((p) => p.s >= 0.25).sort((a, b) => b.s - a.s).forEach((p) => add(p.g));
  if (!out.length) {
    const count = new Map<string, number>();
    peers.forEach((r) => count.set((r.group ?? "").trim(), (count.get((r.group ?? "").trim()) ?? 0) + 1));
    [...count.entries()].sort((a, b) => b[1] - a[1]).forEach(([g]) => add(g));
  }
  return out.slice(0, 3);
}

const toRows = (entries: SkillEntry[]): Row[] =>
  entries.map((e) => ({ axis: e.axis, group: e.group ?? "", name: e.name, aliases: [...e.aliases], origin: `${e.axis}|${e.name}` }));

/**
 * 역량 사전 (TODO 260 · 253 의 4단계 — 4단계.md 2절 · 정할 것 ①). 설정 → [분류 · 접수] 탭.
 *
 * 경험의 역량 태그를 맞추는 표 — 대표 이름 + 다른 이름(동의어). 비우면 기본(설계 원본 9절의 46개).
 * 쓰는 경험이 있는 항목은 지우지 않고 **다른 역량으로 합치기**(경험의 태그를 함께 바꾸고 옛 이름은 동의어로 남긴다).
 */
export default function SkillDictionaryCard() {
  const [data, setData] = useState<SkillDictionary | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  // 408 — 정리함이 이 카드 아래로 갔다: 정리할 태그가 있으면 머리에 한 줄(눌러 내려감)
  const [unknownCount, setUnknownCount] = useState(0);
  useEffect(() => { api.unknownTags().then((res) => setUnknownCount(res.items.length)).catch(() => setUnknownCount(0)); }, [data]);

  const load = () =>
    api.experienceSkills().then((next) => {
      setData(next);
      setRows(toRows(next.dictionary));
    }).catch((error: Error) => notifyError(error.message));
  useEffect(() => { void load(); }, []);
  const dirtyRef = useRef(false);
  const [staleWarn, setStaleWarn] = useState(false);
  useEffect(() => {
    const changed = () => {
      // 고치던 것이 없으면 조용히 다시 읽고, 있으면 덮지 않게 알린다
      if (dirtyRef.current) setStaleWarn(true);
      else void load();
    };
    window.addEventListener(SKILL_DICTIONARY_CHANGED, changed);
    return () => window.removeEventListener(SKILL_DICTIONARY_CHANGED, changed);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const savedRows = data ? toRows(data.dictionary) : [];
  const dirty = JSON.stringify(rows) !== JSON.stringify(savedRows);
  dirtyRef.current = dirty;
  useEditedUnsaved("settings:skills", dirty ? "1" : "0", "0", busy);

  const usage = (row: Row) => data?.usage[row.origin] ?? 0;
  const names = rows.map((row) => row.name.trim()).filter(Boolean);
  const duplicate = names.find((name, i) => names.indexOf(name) !== i);

  async function save(next: SkillEntry[] | null, message: string) {
    setBusy(true);
    try {
      await api.saveSettings({ skill_dictionary: next ?? [] });
      await load();
      setNotice(message);
      window.setTimeout(() => setNotice(""), 3000);
    } catch (error) {
      notifyError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** 275 — 쓰는 역량의 이름 · 축을 고쳐 저장하면 경험의 태그도 함께(옛 이름은 다른 이름으로 남겨 AI 응답 · 손 입력도 맞춘다) */
  async function saveWithRenames() {
    const renamed = rows.filter((row) => row.origin && usage(row) > 0 && row.name.trim() && row.origin !== `${row.axis}|${row.name.trim()}`);
    if (renamed.length && !window.confirm(`쓰는 역량 ${renamed.length}개의 이름 · 축을 바꿉니다:\n`
      + renamed.map((row) => `${row.origin.replace("|", " · ")} → ${axisLabel(row.axis ?? "")} · ${row.name.trim()} (경험 ${usage(row)}건)`).join("\n")
      + "\n\n그 역량을 쓰는 경험의 태그도 함께 바뀌고, 옛 이름은 다른 이름으로 남습니다. 진행할까요?")) return;
    const entries = rows.filter((row) => row.name.trim()).map((row) => {
      const oldName = row.origin ? row.origin.split("|")[1] : "";
      const aliases = renamed.includes(row) && oldName && oldName !== row.name.trim() && !row.aliases.includes(oldName) ? [...row.aliases, oldName] : row.aliases;
      return { axis: row.axis as ExperienceSkill["axis"], name: row.name.trim(), aliases, group: (row.group ?? "").trim() };
    });
    setBusy(true);
    try {
      await api.saveSettings({ skill_dictionary: entries });
      let changed = 0;
      for (const row of renamed) {
        const [axis, name] = row.origin.split("|");
        changed += (await api.renameSkillTags({ axis, name }, { axis: row.axis ?? "기술", name: row.name.trim() })).changed.length;
      }
      await load();
      setNotice(renamed.length ? `저장했습니다 — 경험 ${changed}건의 태그를 새 이름으로 바꿨습니다.` : "저장했습니다.");
      window.setTimeout(() => setNotice(""), 4000);
    } catch (error) {
      notifyError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function merge(row: Row, target: string) {
    const [toAxis, toName] = target.split("|");
    if (!toName || !window.confirm(`‘${row.name}’ 을(를) ‘${toName}’ 으로 합칠까요? 쓰는 경험 ${usage(row)}건의 태그가 함께 바뀌고, 옛 이름은 동의어로 남습니다.`)) return;
    setBusy(true);
    try {
      const [fromAxis, fromName] = row.origin.split("|");
      const result = await api.mergeSkill({ axis: fromAxis, name: fromName }, { axis: toAxis, name: toName });
      await load();
      setNotice(`합쳤습니다 — 경험 ${result.changed.length}건의 태그를 바꿨습니다.`);
    } catch (error) {
      notifyError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card skill-dictionary" data-testid="skill-dictionary">
      <div className="card-head">
        <IconTitle icon={Tags}>역량 사전 {rows.length}개{data && !data.custom ? " (기본)" : ""}</IconTitle>
      </div>
      {unknownCount > 0 && (
        <p className="dict-cleanup-line" data-testid="dict-cleanup-line">
          경험에 사전에 없는 태그 <b>{unknownCount}</b>개 —{" "}
          <button type="button" className="link-button" onClick={() => document.getElementById("skill-cleanup")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            아래 역량 태그 정리함에서 정리 ↓
          </button>
        </p>
      )}
      <CardIntro id="skill-dictionary">
        경험의 <b>역량 태그</b>(무엇을 할 줄 아는가 — 분석 기법 · 방법 포함)를 맞추는 사전입니다 — 저장하거나 AI 응답을 되받을 때 다른 이름을 대표 이름 · 축으로 바꿉니다.
        쓰는 역량은 지우지 않고 <b>다른 역량으로 합치기</b>로 정리합니다. [기본으로]는 처음 46개로 돌아갑니다.
      </CardIntro>
      <DictionaryEditor rows={rows} saved={savedRows} setRows={setRows} axes={AXES} usage={usage} itemLabel="역량"
        groups={[...new Set(rows.map((r) => r.group ?? "").filter(Boolean))]}
        suggestGroups={(row) => suggestGroupsFor(row, rows, data?.default_groups ?? {})}
        removable={(row) => !usage(row)}
        extraActions={(row) => usage(row) > 0 && row.origin ? (
          <select aria-label="다른 역량으로 합치기" value="" disabled={busy || dirty} title={dirty ? "고친 것을 먼저 저장하세요" : ""}
            onChange={(event) => void merge(row, event.target.value)}>
            <option value="">다른 역량으로 합치기 ▾ (쓰는 경험 {usage(row)}건)</option>
            {rows.filter((other) => other.origin && other.origin !== row.origin).map((other) => (
              <option key={other.origin} value={other.origin}>{axisLabel(other.axis ?? "")} · {other.name}</option>
            ))}
          </select>
        ) : null} />
      {staleWarn && (
        <p className="form-warn" data-testid="dictionary-stale">
          역량 태그 정리함이 사전을 바꿨습니다 — 지금 고친 것을 저장하면 그 변경(더한 다른 이름 · 새 역량)을 덮습니다.{" "}
          <button type="button" className="link-button" onClick={() => { setStaleWarn(false); void load(); }}>고친 것 버리고 다시 읽기</button>
        </p>
      )}
      {duplicate && <p className="form-warn">같은 대표 이름이 둘 있습니다: {duplicate}</p>}
      {notice && <p className="hint notice">{notice}</p>}
      <div className="form-actions">
                <button type="button" className="ghost" disabled={busy || dirty} title="실제 팀원 태그에서 본 다른 이름(운영 최적화 → 최적화·시뮬레이션 등)을 한 번에 더합니다(TODO 261)"
          onClick={() => void (async () => {
            setBusy(true);
            try {
              const { added } = await api.addSuggestedAliases();
              await load();
              setNotice(added ? `추천 동의어 ${added}개를 더했습니다.` : "더할 추천 동의어가 없습니다 — 이미 있습니다.");
            } catch (error) {
              notifyError((error as Error).message);
            } finally {
              setBusy(false);
            }
          })()}>추천 동의어 더하기</button>
        <button type="button" className="ghost" disabled={busy || !data?.custom}
          onClick={() => window.confirm("역량 사전을 처음 46개로 되돌릴까요? 경험의 태그는 그대로라, 고친 · 더한 역량을 쓰던 태그는 \"사전에 없음\" 이 됩니다(역량 태그 정리함에서 정리).") && void save(null, "기본 사전으로 되돌렸습니다.")}>
          기본으로
        </button>
        <button disabled={busy || !dirty || Boolean(duplicate)}
          onClick={() => void saveWithRenames()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}

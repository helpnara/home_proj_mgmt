import { useCallback, useEffect, useState } from "react";
import { usePhone } from "../phone";
import { api } from "../api";
import type { ProjectTypeRow } from "../types";
import { typeClass } from "./StatusBadge";
import { useEditedUnsaved } from "../util";
import { enterToSave } from "./enterSave";
import CardIntro from "./CardIntro";
import { Tags } from "lucide-react";
import IconTitle from "./IconTitle";
import { useNotifyError } from "../notify";

/**
 * 일의 속성 더하고 빼고 고치기 (TODO 100).
 *
 * 속성은 오래 **코드에 박힌 목록**이었다. 가족마다 쓰는 말이 다르고, 하나 더하려면
 * 개발자를 불러야 했다.
 *
 * 화면이 지켜야 할 것 둘.
 *
 * 1. **이름을 고쳐도 일은 속성을 잃지 않는다.** 일 파일에 남는 것은 *열쇠*이고
 *    여기서 고치는 것은 *이름*이다. 그래서 줄마다 열쇠를 그대로 들고 다닌다.
 * 2. **쓰고 있는 속성은 뺄 수 없다.** 몇 건이 쓰는지 줄마다 적어 두고, 0건일 때만
 *    [빼기]가 켜진다. 서버도 같은 것을 한 번 더 막는다.
 */
export default function ProjectTypeCard({ onSaved }: { onSaved: () => void }) {
  const [rows, setRows] = useState<ProjectTypeRow[] | null>(null);
  const [saved, setSaved] = useState<ProjectTypeRow[]>([]);
  const phone = usePhone();   // 가정용 TODO 46 — 휴대폰에서는 줄을 줄인다
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로

  const load = useCallback(() => {
    api
      .projectTypes()
      .then((data) => {
        setRows(data.types);
        setSaved(data.types);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);
  // 고치다 메뉴를 누르면 묻는다 (TODO 211 ②)
  useEditedUnsaved("settings:types", rows, rows ? saved : null, busy);

  if (!rows) return null;

  const changed = JSON.stringify(rows) !== JSON.stringify(saved);

  const update = (index: number, label: string) =>
    setRows(rows.map((row, at) => (at === index ? { ...row, label } : row)));

  const move = (index: number, step: number) => {
    const next = [...rows];
    const target = index + step;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setRows(next);
  };

  // 가정용 TODO 12 — 가족용 기본 속성(체험 자료와 같은 것)으로 채운다. 쓰는 속성은 남긴다. [저장] 을 눌러야 바뀐다
  async function fillDefaults() {
    try {
      const { project_types: family } = await api.settingsDefaults();
      const current = rows ?? [];
      const count = (key: string) => current.find((row) => row.key === key)?.count ?? 0;
      const familyKeys = new Set(family.map((item) => item.key));
      const kept = current.filter((row) => row.count > 0 && !familyKeys.has(row.key));
      setRows([...family.map((item) => ({ key: item.key, label: item.label, count: count(item.key) })), ...kept]);
      setNotice(
        kept.length
          ? `기본 속성으로 채웠습니다 — 쓰는 일이 있는 ${kept.map((row) => row.label).join(" · ")} 은(는) 남겼습니다. [저장] 을 눌러야 바뀝니다.`
          : "기본 속성으로 채웠습니다. [저장] 을 눌러야 바뀝니다.",
      );
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.saveProjectTypes(
        (rows ?? []).map((row) => ({ key: row.key, label: row.label })),
      );
      setRows(data.types);
      setSaved(data.types);
      setNotice("저장했습니다.");
      window.setTimeout(() => setNotice(null), 3000);
      // 거르기 상자·대시보드·서식 갈래가 모두 이 목록을 본다. 함께 다시 읽는다.
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    // 이름 칸에서 Enter = [저장] (TODO 214 U9)
    <div className="card project-type-card" onKeyDown={enterToSave(() => void save(), !busy && changed)}>
      <IconTitle icon={Tags}>일의 속성</IconTitle>
      <CardIntro id="project-type">
        일을 만들 때 고르는 <b>성격</b>입니다. 우리 집에서 쓰는 말로 더하고 빼고 고칠 수 있습니다.
        <br />
        <b>이름을 고쳐도 이미 만든 일은 속성을 잃지 않습니다</b> — 일 파일에 남는 것은
        이름이 아니라 속성 자체이기 때문입니다. <b>쓰고 있는 속성은 뺄 수 없습니다.</b>
      </CardIntro>

      <ul className="type-rows">
        {rows.map((row, index) => (
          <li key={row.key || `new-${index}`}>
            <span className={`type-badge ${typeClass(row.key)}`}>{row.label || "이름 없음"}</span>
            <input
              value={row.label}
              onChange={(event) => update(index, event.target.value)}
              placeholder="예: 집수리"
              maxLength={20}
            />
            <span className={row.count > 0 ? "type-used" : "muted type-used"}>
              {row.count > 0 ? `${row.count}건` : phone ? "0건" : "쓰는 일 없음"}
            </span>
            <span className="type-move">
              <button
                className="ghost small"
                disabled={index === 0}
                title="위로"
                onClick={() => move(index, -1)}
              >
                ↑
              </button>
              <button
                className="ghost small"
                disabled={index === rows.length - 1}
                title="아래로"
                onClick={() => move(index, 1)}
              >
                ↓
              </button>
            </span>
            <button data-write
              className="ghost small danger"
              disabled={row.count > 0}
              title={
                row.count > 0
                  ? `${row.count}건이 쓰고 있어 뺄 수 없습니다. 그 일들의 속성을 먼저 바꿔 주세요.`
                  : "이 속성을 뺍니다"
              }
              onClick={() => setRows(rows.filter((_, at) => at !== index))}
              aria-label={phone ? `${row.label || "이름 없는 속성"} 빼기` : undefined}
            >
              {phone ? "✕" : "빼기"}
            </button>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="type-empty">
            속성이 하나도 없습니다. 일을 만들 때 속성 칸이 서지 않습니다.
          </li>
        )}
      </ul>

      <div className="form-actions left">
        <button
          className="ghost small"
          // 새 줄은 열쇠가 비어 있다 — 저장할 때 서버가 이름에서 지어 붙인다.
          onClick={() => setRows([...rows, { key: "", label: "", count: 0 }])}
        >
          + 속성 추가
        </button>
        <button data-write className="ghost small" onClick={() => void fillDefaults()}
                title="집안일 · 수리 · 서류 · 재정 · 학교 · 여행 — 체험 자료와 같은 목록. 쓰는 일이 있는 속성은 남깁니다">
          기본값으로
        </button>
      </div>

      {notice && <p className="hint notice">{notice}</p>}

      <div className="form-actions">
        {changed && (
          <button data-write className="ghost" disabled={busy} onClick={() => setRows(saved)}>
            되돌리기
          </button>
        )}
        <button disabled={busy || !changed} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </div>
  );
}

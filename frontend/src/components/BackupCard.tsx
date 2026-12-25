import { NO_CHANGE } from "../unsaved";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { BackupStatus } from "../types";
import { formatBytes } from "../upload";
import FolderPicker from "./FolderPicker";
import { formatDateTime, useEditedUnsaved } from "../util";
import { numberProblem } from "../inputRules";
import { enterToSave } from "./enterSave";
import CardIntro from "./CardIntro";
import { CalendarClock } from "lucide-react";
import RunningLine from "./RunningLine";
import IconTitle from "./IconTitle";
import { useNotifyError } from "../notify";

/** 서버와 같은 범위 (TODO 214 F12 · F14) — 일 · 주기는 1~999, 주 · 월은 0~999(0 = 그 층은 안 씀) */
const RANGES = {
  keep: { min: 1, max: 999, integer: true },
  weekly: { min: 0, max: 999, integer: true },
  monthly: { min: 0, max: 999, integer: true },
  hours: { min: 1, max: 999, integer: true },
} as const;

/**
 * 자동 백업 — 바깥쪽 안전망.
 *
 * 이전 버전 보관(`.versions`)은 잘못 고쳤을 때를 막아 주지만 **데이터 폴더 안에 있다.**
 * PC가 고장 나면 함께 없어진다. 여기서 정한 폴더로 한 벌을 내보낸다 —
 * 그 폴더를 네트워크 드라이브나 외장 디스크로 잡으면 곧바로 "다른 곳에 한 벌"이 된다.
 */
export default function BackupCard() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [dir, setDir] = useState("");
  // 가정용 TODO 35 S3 — 둘째 백업 위치(외장 디스크 · 동기화 폴더)
  const [dir2, setDir2] = useState("");
  const [checking, setChecking] = useState(false);
  // 층을 나눠 남긴다 — 일 · 주 · 월 (TODO 119)
  // 칸의 글 그대로 들고 있는다 — 숫자로 바로 바꾸면 빈 칸이 0 이 되어 400 이었다 (TODO 214 F12)
  const [keep, setKeep] = useState("7");
  const [weekly, setWeekly] = useState("4");
  const [monthly, setMonthly] = useState("6");
  const [hours, setHours] = useState("24");
  // 자동 백업에서 첨부를 빼고 문서만 (TODO 202 · 197 ③) — 첨부가 GB 면 한 벌이 너무 크다
  const [skipAssets, setSkipAssets] = useState(false);
  // 마지막으로 불러온 값 — 이것과 다르면 "저장 안 함" (TODO 211 ②)
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);
  // 목록은 최근 세 줄만. 나머지는 눌러서 편다.
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  /** 폴더 고르기를 펼쳤나 (TODO 97). 경로를 손으로 치지 않아도 되게 한다. */
  const [picking, setPicking] = useState<false | "first" | "second">(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로

  const load = useCallback(() => {
    Promise.all([api.backupStatus(), api.settings().catch(() => null)])
      .then(([data, settings]) => {
        const skip = Boolean(settings?.backup_skip_assets);
        const second = data.second?.directory ?? settings?.backup_dir2 ?? "";
        setDir2(second);
        setStatus(data);
        setDir(data.directory);
        const loaded = {
          keep: String(data.keep_daily ?? data.keep),
          weekly: String(data.keep_weekly ?? 0),
          monthly: String(data.keep_monthly ?? 0),
          hours: String(data.every_hours),
        };
        setKeep(loaded.keep);
        setWeekly(loaded.weekly);
        setMonthly(loaded.monthly);
        setHours(loaded.hours);
        setSkipAssets(skip);
        setSaved({ dir: data.directory, dir2: second, ...loaded, skipAssets: skip });
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);
  // 고치다 메뉴를 누르면 묻는다 (TODO 211 ②)
  const edited = useEditedUnsaved("settings:backup", { dir, dir2, keep, weekly, monthly, hours, skipAssets }, saved, busy);

  // 칸 옆에서 먼저 (TODO 214 U4 · U5)
  const problems = {
    keep: numberProblem(keep, RANGES.keep),
    weekly: numberProblem(weekly, RANGES.weekly),
    monthly: numberProblem(monthly, RANGES.monthly),
    hours: numberProblem(hours, RANGES.hours),
  };
  const hasProblem = Object.values(problems).some(Boolean);

  async function save() {
    if (hasProblem) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.saveSettings({
        backup_dir: dir.trim(),
        backup_dir2: dir2.trim(),
        backup_keep: Number(keep),
        backup_keep_weekly: Number(weekly),
        backup_keep_monthly: Number(monthly),
        backup_every_hours: Number(hours),
        backup_skip_assets: skipAssets,
      });
      setNotice(dir.trim() ? "저장했습니다. [지금 백업]으로 한 번 확인해 보세요." : "자동 백업을 껐습니다.");
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card wide backup-card" onKeyDown={enterToSave(() => void save(), !busy && !hasProblem && edited)}>
      <IconTitle icon={CalendarClock}>자동 백업</IconTitle>
      <CardIntro id="backup">
        정한 폴더로 <b>전체 자료를 zip 한 벌</b>씩 내보냅니다. 폴더를 <b>네트워크 드라이브나
        외장 디스크</b>로 잡으면 PC가 고장 나도 자료가 남습니다.
        <br />
        프로그램이 <b>켜져 있는 동안</b> 주기마다 확인해서, 때가 되면 저절로 한 벌 남깁니다.
        폴더를 비우면 자동 백업이 꺼집니다.
      </CardIntro>

      <div className="form-row">
        <label className="grow">
          백업 폴더
          <span className="input-with-button">
            {/* placeholder 를 중괄호로 감싼 이유 — JSX 의 따옴표 문자열은 이스케이프를
                풀지 않아 "\\" 가 화면에 두 글자로 그대로 보였다. */}
            <input
              value={dir}
              onChange={(event) => setDir(event.target.value)}
              placeholder={"예: D:\\백업\\과제이력  또는  \\\\NAS\\백업"}
              spellCheck={false}
            />
            {/* 경로를 손으로 치면 오타 한 글자에 막힌다. 눌러서 고르는 길을 연다 (TODO 97). */}
            <button className="ghost small" onClick={() => setPicking((open) => (open === "first" ? false : "first"))}>
              {picking === "first" ? "닫기" : "폴더 고르기"}
            </button>
          </span>
        </label>
        {/* 층을 나눠 남긴다 (TODO 119). 하루 한 벌씩 열흘치만 남기면 되돌릴 수 있는
            범위가 열흘이다 — 같은 개수로 훨씬 긴 기간을 덮으려고 층을 나눈다. */}
        {/* 최대값 표시는 서버와 같게 999 (TODO 214 F12 — 예전 표시 99 · 52 · 36 은 서버와 달랐다) */}
        <label>
          일
          <input
            type="number" min={1} max={999} step={1} value={keep}
            title="최근 며칠치를 그대로 남길지 (1~999)"
            onChange={(event) => setKeep(event.target.value)}
            aria-invalid={problems.keep ? true : undefined}
          />
          {problems.keep && <span className="field-error">{problems.keep}</span>}
        </label>
        <label>
          주
          <input
            type="number" min={0} max={999} step={1} value={weekly}
            title="그 앞은 주마다 한 벌씩 몇 주 (0 = 안 씀)"
            onChange={(event) => setWeekly(event.target.value)}
            aria-invalid={problems.weekly ? true : undefined}
          />
          {problems.weekly && <span className="field-error">{problems.weekly}</span>}
        </label>
        <label>
          월
          <input
            type="number" min={0} max={999} step={1} value={monthly}
            title="그 앞은 달마다 한 벌씩 몇 달 (0 = 안 씀)"
            onChange={(event) => setMonthly(event.target.value)}
            aria-invalid={problems.monthly ? true : undefined}
          />
          {problems.monthly && <span className="field-error">{problems.monthly}</span>}
        </label>
        <label>
          주기 (시간)
          <input
            type="number"
            min={1}
            max={999}
            step={1}
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            aria-invalid={problems.hours ? true : undefined}
          />
          {problems.hours && <span className="field-error">{problems.hours}</span>}
        </label>
      </div>
      <p className="hint backup-range-hint">일 · 주기는 1~999, 주 · 월은 0~999 (0 이면 그 층은 쓰지 않습니다).</p>

      <label className="check-label backup-skip-assets">
        <input type="checkbox" checked={skipAssets} onChange={(event) => setSkipAssets(event.target.checked)} />
        <span>
          <b>자동 백업에서 첨부 빼기 (문서만)</b>
          <span className="hint">
            첨부(사진 · 영상 · 문서)가 많아 한 벌이 너무 크거나 오래 걸리면 켭니다. 진행일지 · 정리 · 개요 같은 문서만 남습니다 —
            첨부는 따로 복사해 두세요.
          </span>
        </span>
      </label>

      {/* 가정용 TODO 35 S3 — 둘째 위치. 백업을 만든 뒤 같은 파일을 여기에도 한 벌 둔다(보관 규칙은 위와 같다) */}
      <div className="form-row backup-second-row">
        <label className="grow">
          둘째 백업 위치 <span className="muted">(선택 — 외장 디스크 · 클라우드 동기화 폴더)</span>
          <span className="input-with-button">
            <input
              value={dir2}
              onChange={(event) => setDir2(event.target.value)}
              placeholder={"예: E:\\백업  또는  C:\\Users\\이름\\OneDrive\\느린가족백업"}
              spellCheck={false}
              aria-label="둘째 백업 위치"
              data-testid="backup-dir2"
            />
            <button className="ghost small" onClick={() => setPicking((open) => (open === "second" ? false : "second"))}>
              {picking === "second" ? "닫기" : "폴더 고르기"}
            </button>
          </span>
        </label>
      </div>

      {picking && (
        <FolderPicker
          value={picking === "second" ? dir2 : dir}
          onClose={() => setPicking(false)}
          onPick={(path) => {
            if (picking === "second") setDir2(path); else setDir(path);
            setPicking(false);
            // 고른 것만으로는 아직 아무 일도 일어나지 않는다. 다음 걸음을 말해 준다.
            setNotice("폴더를 골랐습니다. [저장]을 눌러야 적용됩니다.");
          }}
        />
      )}

      {notice && <p className="hint notice">{notice}</p>}

      {status && status.enabled && !status.reachable && (
        <p className="form-error">
          백업 폴더에 닿지 못합니다. 네트워크 드라이브가 끊겼거나 폴더가 사라졌을 수 있습니다.
        </p>
      )}

      {status && status.last && (
        <p className="hint">
          마지막 시도 {formatDateTime(status.last.at)}{" "}
          {status.last.ok ? (
            <span className="backup-ok">
              성공 · {status.last.file}
              {status.last.verified && <span title="만든 zip 을 파일마다 끝까지 다시 읽어 확인했습니다"> · 끝까지 읽어 확인함</span>}
              {(status.last.skipped ?? 0) > 0 && (
                <span className="form-warn"> · 백업하는 동안 옮겨진 파일 {status.last.skipped}개가 빠졌습니다 — 다음 백업이 다시 담습니다</span>
              )}
            </span>
          ) : (
            <span className="backup-fail">실패 · {status.last.error}</span>
          )}
        </p>
      )}

      {/* 가정용 TODO 35 S3 — 같은 디스크 경고. 둘째 위치가 다른 디스크에 있으면 하지 않는다 */}
      {status && status.enabled && status.same_disk && !(status.second && status.second.reachable && !status.second.same_disk) && (
        <p className="form-warn" data-testid="backup-same-disk">
          백업 폴더가 <b>데이터와 같은 디스크</b>에 있습니다 — 그 디스크가 고장 나면 원본과 백업이 함께 사라집니다.
          외장 디스크나 클라우드 동기화 폴더를 <b>둘째 백업 위치</b>로 정해 두세요.
        </p>
      )}
      {status?.second && (
        <p className="hint" data-testid="backup-second">
          둘째 위치 <code>{status.second.directory}</code>{" "}
          {!status.second.reachable ? (
            <span className="backup-fail">닿지 못합니다 — 디스크가 빠졌거나 폴더가 사라졌을 수 있습니다</span>
          ) : status.second.last ? (
            status.second.last.ok
              ? <span className="backup-ok">{status.second.count}벌 · 마지막 복사 성공 {formatDateTime(status.second.last.at)}</span>
              : <span className="backup-fail">마지막 복사 실패 · {status.second.last.error}</span>
          ) : (
            <span className="muted">{status.second.count}벌 · 다음 백업부터 복사합니다</span>
          )}
          {status.second.reachable && status.second.same_disk && <span className="form-warn"> · 데이터와 같은 디스크입니다</span>}
        </p>
      )}
      {/* 가정용 TODO 35 S2 — 되살릴 수 있는지 점검한 결과 */}
      {status && status.enabled && (
        <p className="hint" data-testid="backup-check">
          되살리기 점검{" "}
          {status.check ? (
            status.check.ok ? (
              <span className="backup-ok">
                {formatDateTime(status.check.at)} 이상 없음 · {status.check.file} (파일 {status.check.files}개 · 문서 {status.check.docs}개)
              </span>
            ) : (
              <span className="backup-fail">{formatDateTime(status.check.at)} 문제 있음 · {status.check.message}</span>
            )
          ) : (
            <span className="muted">아직 안 했습니다</span>
          )}
          <span className="muted"> — 가장 새 백업을 실제로 열어 봅니다({status.check_every_days ?? 30}일마다 저절로).</span>
        </p>
      )}

      {status && status.count > 0 && (
        <>
          {/* 개수보다 **덮는 범위**가 백업의 뜻이다 (TODO 119) */}
          <p className="hint" data-testid="backup-coverage">
            보관 중인 백업 <b>{status.count}</b>개 · {formatBytes(status.total_bytes)}
            {status.oldest && (
              <>
                {" "}· <b>{status.oldest}</b> 까지 되돌릴 수 있습니다
              </>
            )}
          </p>
          <ul className="backup-list">
            {(showAll ? status.recent : status.recent.slice(0, 3)).map((item) => (
              <li key={item.name}>
                <span className="backup-when" title={item.at}>{formatDateTime(item.at)}</span>
                <code>{item.name}</code>
                <span className="muted">{formatBytes(item.size_bytes)}</span>
              </li>
            ))}
          </ul>
          {status.count > status.recent.length && !showAll && (
            <p className="hint">
              최근 것만 세웠습니다. 나머지 {status.count - 3}개는 백업 폴더에 있습니다.
            </p>
          )}
          {status.recent.length > 3 && (
            <button className="ghost small" onClick={() => setShowAll((on) => !on)}>
              {showAll ? "접기" : `최근 ${status.recent.length}개 모두 보기`}
            </button>
          )}
        </>
      )}

      <p className="hint">
        <b>백업 폴더를 데이터 폴더 안에 둘 수 없습니다</b> — 백업이 다음 백업에 담겨 계속 커집니다.
      </p>

      <div className="form-actions">
        <button className="ghost" disabled={busy || !status?.enabled} onClick={async () => {
          setBusy(true);
          setBackingUp(true);
          setError(null);
          setNotice(null);
          try {
            const result = await api.backupNow();
            setNotice(`${result.file} 를 남겼습니다 (${formatBytes(result.bytes)})${result.second ? (result.second.ok ? " · 둘째 위치에도 복사했습니다" : ` · 둘째 위치 복사는 실패했습니다: ${result.second.error}`) : ""}.`);
            load();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
            setBackingUp(false);
          }
        }}>
          {backingUp ? "백업 중…" : "지금 백업"}
        </button>
        <button className="ghost" disabled={busy || !status?.enabled || !status?.count} data-testid="backup-check-now"
          title="가장 새 백업 파일을 실제로 열어 파일마다 끝까지 읽어 봅니다"
          onClick={async () => {
            setBusy(true);
            setChecking(true);
            setError(null);
            setNotice(null);
            try {
              const result = await api.backupCheck();
              setNotice(result.ok ? `${result.file} — 이상 없습니다(파일 ${result.files}개).` : `점검에서 문제가 나왔습니다: ${result.message}`);
              load();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
              setChecking(false);
            }
          }}>
          {checking ? "점검 중…" : "지금 점검"}
        </button>
        <button disabled={busy || hasProblem || !edited} title={edited ? undefined : NO_CHANGE} onClick={() => void save()}>
          {busy && !backingUp && !checking ? "저장 중…" : "저장"}
        </button>
      </div>
      {/* 데이터 전체를 zip 으로 — 파일 n / N · 크기 · 남은 시간 (TODO 268) */}
      <RunningLine active={backingUp} runKey="backup-run" label="지금 백업" />
      <RunningLine active={checking} runKey="backup-check" label="백업 점검" />
    </div>
  );
}

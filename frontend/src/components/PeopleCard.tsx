import { NO_CHANGE } from "../unsaved";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Person } from "../types";
import { splitPeople } from "../people";
import { confirmDiscard, formatDate, useEditedUnsaved } from "../util";
import { DATE_MAX, DATE_MIN, LEFT_REASONS, LEGACY_LEFT_REASONS, dateProblem, isDeparted, isFuture, personNameProblem } from "../inputRules";
import NameDialog, { changeCounts } from "./NameDialog";
import HandoverDialog from "./HandoverDialog";
import Modal from "./Modal";
import { enterToSave } from "./enterSave";
import { getMe, isAdmin, isHosted } from "../me";
import PasswordRules from "./PasswordRules";
import { passwordHint, passwordOk } from "../passwordRule";
import CardIntro from "./CardIntro";
import { Users } from "lucide-react";
import IconTitle from "./IconTitle";
import { useNotifyError } from "../notify";


/** 이름 창 — [넘기기] 또는 [다른 이름으로 통일] (TODO 214 D9 · F6) */
type Asking = { kind: "handover"; from: string; unfinished: number } | { kind: "rename"; from: string };

/**
 * 가족 구성원.
 *
 * 담당자가 그냥 문자열이라 `권경락` / `권 경락` / `권경락 책임` 이 따로 쌓인다.
 * **지금도 문제이고**, 나중에 계정을 붙일 때는 더 큰 문제가 된다.
 *
 * 사번 칸은 지금 비워 두는 것이 정상이다 — 로그인이 생길 때 채운다.
 * 계정 칸은 TODO 126 에서 뺐다 — 로그인을 *이름 + 사번* 으로 가기로 했기 때문이다.
 * 그때 칸을 새로 만들면 그 전 데이터가 비므로, 자리만 미리 잡아 둔다.
 */
/** 가정용 TODO 5 — 역할(로그인했을 때) */
// 가정용 TODO 38 — 서버 PC 가 관리자다. 로그인 역할의 "관리자" 는 **대표**로 부른다(값은 그대로 admin — 파일을 고치지 않는다)
const ROLES: [string, string][] = [["admin", "대표"], ["member", "구성원"], ["viewer", "보기만"]];

/** 비밀번호 칸 — [비밀번호 정하기] 를 누르면 그 자리에서 적는다. 저장은 바로(구성원 목록 저장과 따로) */
function PasswordCell({ name, has, savedName, onDone }: { name: string; has: boolean; savedName: boolean; onDone: (message: string, has: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (password: string | null) => {
    setBusy(true);
    setProblem(null);
    try {
      await api.setPassword(name, password);
      setOpen(false);
      setValue("");
      onDone(password ? `${name} 의 비밀번호를 정했습니다.` : `${name} 의 비밀번호를 지웠습니다 — 이제 로그인할 수 없습니다.`, Boolean(password));
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!savedName) return <span className="muted">먼저 [저장]한 뒤에 정할 수 있습니다</span>;
  if (!open)
    return (
      <div className="cell-row">
        <span className={has ? "password-set" : "muted"}>{has ? "있음" : "없음"}</span>
        <button type="button" className="ghost small" data-testid="password-open" onClick={() => setOpen(true)}>
          {has ? "바꾸기" : "비밀번호 정하기"}
        </button>
      </div>
    );
  return (
    <div className="password-edit">
      <div className="cell-row">
        <input
          type="password"
          value={value}
          autoFocus
          autoComplete="new-password"
          placeholder={passwordHint(isHosted())}
          aria-label={`${name} 의 새 비밀번호`}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (passwordOk(value, isHosted())) void submit(value); }
            if (e.key === "Escape") setOpen(false);
          }}
        />
        <button type="button" className="small" disabled={busy || !passwordOk(value, isHosted())} onClick={() => void submit(value)}>
          정하기
        </button>
        {has && (
          <button type="button" className="ghost small danger" disabled={busy}
            onClick={() => { if (window.confirm(`${name} 의 비밀번호를 지울까요? 지우면 다른 PC · 휴대폰에서 로그인할 수 없습니다.`)) void submit(null); }}>
            지우기
          </button>
        )}
        <button type="button" className="ghost small" disabled={busy} onClick={() => { setOpen(false); setValue(""); setProblem(null); }}>
          그만
        </button>
      </div>
      <PasswordRules value={value} hosted={isHosted()} />
      {problem && <span className="field-error">{problem}</span>}
    </div>
  );
}

const LEADER_LOCKED = "서버 PC 를 쓰는 사람 줄의 이름 · 떠난 날은 서버 PC(관리자)에서만 바꿉니다 (TODO 247)";

const roleLabel = (person: Person) => ROLES.find(([value]) => value === (person.role || (person.leader ? "admin" : "member")))?.[1] ?? "구성원";

/**
 * 사람 한 명을 고치는 창 (가정용 TODO 35 U6).
 *
 * 전에는 이름 · 역할 · 비밀번호 · 떠난 날 · 사유 · 빼기가 표의 한 줄에 모두 서 있었다 — 가족 서너 명을 적는 화면이
 * 표 계산 프로그램 같았다. 목록은 사람마다 카드로 읽기만 하고, 고치는 칸은 이 창에 모은다. [저장]하면 바로 적용된다.
 */
function PersonDialog({
  initial, isNew, admin, others, busy, onSave, onRemove, onPassword, onClose,
}: {
  initial: Person;
  isNew: boolean;
  admin: boolean;
  /** 다른 사람들의 이름 — 같은 이름 검사 */
  others: string[];
  busy: boolean;
  onSave: (draft: Person) => void;
  onRemove: () => void;
  onPassword: (message: string, has: boolean) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Person>(initial);
  const [hasPassword, setHasPassword] = useState(Boolean(initial.has_password));
  // 가정용 TODO 58 — 이 사람이 2단계 인증을 켰나. 휴대폰을 잃었으면 대표가 꺼 준다(그 사람이 다시 켠다)
  const [hasSecond, setHasSecond] = useState(Boolean(initial.has_second));
  const [secondBusy, setSecondBusy] = useState(false);
  const mine = initial.name.trim() === (getMe().name ?? "");
  const resetSecond = async () => {
    if (!window.confirm(`${initial.name} 님의 2단계 인증을 끕니다 — 휴대폰을 잃었을 때 쓰는 길입니다. 그 뒤에는 비밀번호만으로 로그인되고, 본인이 [비밀번호] 창에서 다시 켤 수 있습니다. 계속할까요?`)) return;
    setSecondBusy(true);
    try {
      await api.secondReset(initial.name.trim());
      setHasSecond(false);
      onPassword(`${initial.name} 님의 2단계 인증을 껐습니다.`, hasPassword);
    } catch {
      // 알림은 공통 오류 알림이 띄운다
    } finally {
      setSecondBusy(false);
    }
  };
  const dirty = useEditedUnsaved("settings:people", draft, initial, busy);
  const locked = !admin && Boolean(initial.leader);
  const set = (key: keyof Person, value: string | boolean) =>
    setDraft((prev) =>
      // 떠난 날을 지우면 사유도 지운다 — 꺼진 칸에 사유가 남아 저장되지 않게 (TODO 214 D8)
      key === "left_on" && !value ? { ...prev, left_on: "", left_reason: "" } : { ...prev, [key]: value },
    );
  const name = draft.name.trim();
  const nameProblem = personNameProblem(draft.name) ?? (name && others.includes(name) ? "같은 이름이 구성원 목록에 이미 있습니다." : null);
  const leftProblem =
    dateProblem(draft.left_on, "떠난 날") ??
    (draft.leader && draft.left_on && isDeparted(draft) ? "서버 PC 를 쓰는 사람은 떠난 사람이 될 수 없습니다 — 먼저 다른 사람으로 옮기세요." : null);
  const ok = Boolean(name) && !nameProblem && !leftProblem;
  const close = () => { if (confirmDiscard(dirty)) onClose(); };
  const title = isNew ? "사람 추가" : `${initial.name} 고치기`;
  return (
    <Modal label={title} onClose={close} busy={busy} className="name-dialog person-dialog" testId="person-dialog"
      onKeyDown={enterToSave(() => onSave(draft), ok && !busy)}>
      <h2>{title}</h2>
      <label className="stack-label">
        이름
        <input
          value={draft.name}
          autoFocus={isNew}
          data-testid="person-name"
          onChange={(e) => set("name", e.target.value)}
          aria-invalid={nameProblem && name ? true : undefined}
          disabled={locked}
          title={locked ? LEADER_LOCKED : undefined}
        />
        {nameProblem && name && <span className="field-error">{nameProblem}</span>}
      </label>
      <label className="stack-label">
        역할 <span className="hint">다른 PC · 휴대폰에서 로그인했을 때 할 수 있는 것</span>
        <select value={draft.role || (draft.leader ? "admin" : "member")} data-testid="person-role" onChange={(e) => set("role", e.target.value)}>
          {ROLES.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      {/* 가정용 TODO 41 — 인터넷 서버에는 서버 PC 가 없다: 이 칸을 세우지 않는다(값은 그대로 둔다) */}
      {!isHosted() && (
      <label className="check-label person-leader-pick">
        <input
          type="checkbox"
          data-testid="person-leader"
          checked={Boolean(draft.leader)}
          // 늘 한 명 — 풀려면 다른 사람을 고른다
          disabled={!admin || Boolean(initial.leader)}
          onChange={(e) => set("leader", e.target.checked)}
        />
        <span>
          <b>서버 PC 를 쓰는 사람</b>
          <span className="hint">
            {initial.leader
              ? "지금 이 사람입니다 — 바꾸려면 다른 사람의 창에서 고릅니다."
              : admin ? "서버 PC(관리자)에서 쓴 기록의 작성자가 이 이름이 됩니다. 한 명이라 고르면 지금 사람은 풀립니다." : "서버 PC(관리자)에서만 바꿉니다."}
          </span>
        </span>
      </label>
      )}
      <div className="stack-label person-login">
        <span className="field-name">로그인 비밀번호 <span className="hint">정한 사람만 다른 기기에서 로그인합니다 · 바로 적용</span></span>
        <PasswordCell
          name={initial.name.trim()}
          has={hasPassword}
          savedName={!isNew && name === initial.name.trim()}
          onDone={(message, has) => { setHasPassword(has); if (!has) setHasSecond(false); onPassword(message, has); }}
        />
      </div>
      {/* 가정용 TODO 58 — 2단계 인증(인터넷 서버). 켜는 것은 본인이 한다. 대표는 꺼 줄 수만 있다(휴대폰을 잃었을 때) */}
      {isHosted() && !isNew && hasPassword && (
        <div className="stack-label person-second" data-testid="person-second">
          <span className="field-name">2단계 인증 <span className="hint">로그인할 때 휴대폰 인증 앱의 6자리를 한 번 더 — 켜는 것은 본인이 [비밀번호] 창에서</span></span>
          <div className="cell-row">
            <span className={hasSecond ? "password-set" : "muted"} data-testid="person-second-state">{hasSecond ? "켜짐" : "꺼짐"}</span>
            {hasSecond && !mine && (
              <button type="button" data-write className="ghost small danger" data-testid="person-second-reset" disabled={secondBusy} onClick={() => void resetSecond()}>
                {secondBusy ? "끄는 중…" : "꺼 주기(휴대폰을 잃었을 때)"}
              </button>
            )}
            {hasSecond && mine && <span className="hint">내 것은 위쪽 [비밀번호] 창에서 다시 등록합니다</span>}
          </div>
        </div>
      )}
      <div className="stack-label person-left">
        <span className="field-name">떠난 날 <span className="hint">독립 · 이사로 집을 떠났을 때만. 비워 두면 지금 있는 사람입니다</span></span>
        <div className="cell-row">
          <input
            type="date"
            value={draft.left_on ?? ""}
            min={DATE_MIN}
            max={DATE_MAX}
            aria-label="떠난 날"
            onChange={(e) => set("left_on", e.target.value)}
            disabled={locked}
            aria-invalid={leftProblem ? true : undefined}
          />
          {/* 떠난 날이 없으면 사유도 없다 (D8) */}
          <select value={draft.left_on ? draft.left_reason ?? "" : ""} disabled={!draft.left_on} aria-label="떠난 사유"
            onChange={(e) => set("left_reason", e.target.value)}>
            <option value="">사유</option>
            {[...LEFT_REASONS, ...LEGACY_LEFT_REASONS.filter((old) => old === draft.left_reason)].map((reason) => (
              <option key={reason} value={reason}>{reason}</option>
            ))}
          </select>
        </div>
        {leftProblem && <span className="field-error">{leftProblem}</span>}
        {draft.left_on && isFuture(draft.left_on) && !leftProblem && <span className="hint">그날부터 떠난 사람으로 봅니다</span>}
      </div>
      <div className="form-actions person-dialog-actions">
        {!isNew && (
          <button type="button" data-write className="ghost danger person-remove" disabled={busy || locked}
            title={locked ? LEADER_LOCKED : "구성원 목록에서 뺍니다 — 집을 떠난 사람은 빼지 말고 떠난 날을 적어 주세요"}
            onClick={onRemove}>
            빼기
          </button>
        )}
        <button type="button" className="ghost" disabled={busy} onClick={close}>취소</button>
        <button type="button" data-testid="person-save" disabled={busy || !ok || (!isNew && !dirty)} title={!isNew && !dirty ? NO_CHANGE : undefined} onClick={() => onSave(draft)}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </Modal>
  );
}

export default function PeopleCard({ onChanged, note }: { onChanged: () => void; note?: ReactNode }) {
  // 대표 PC 에서는 대표 지정 · 대표 줄을 잠근다 — 서버가 403 으로 지키고, 화면은 미리 잠가 헛걸음을 막는다 (TODO 247)
  const admin = isAdmin();
  const [people, setPeople] = useState<Person[]>([]);
  // 가정용 TODO 81 — 목록을 받기 전에는 "0명" 이라 하지 않는다(잠깐 0명으로 보였다가 진짜 수로 바뀌었다)
  const [arrived, setArrived] = useState(false);
  const [unregistered, setUnregistered] = useState<{ name: string; used: number; records?: number }[]>([]);
  const [busy, setBusy] = useState(false);
  // 스무 명이 넘으면 스크롤보다 이름 한 글자가 빠르다 (TODO 121)
  const [find, setFind] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로
  const [asking, setAsking] = useState<Asking | null>(null);
  // 가정용 TODO 35 U6 — 고치는 창: 누구를(불러온 이름) · 새 사람이면 null
  const [editing, setEditing] = useState<{ former: string | null } | null>(null);

  const load = useCallback(() => {
    api
      .people()
      .then((data) => {
        // 275 — 줄마다 불러온 이름을 former 로 — 이름 칸을 고치면 [저장] 때 "기록도 함께 바꿀까요?"
        const rows = data.people.map((person) => ({ ...person, former: person.name }));
        setPeople(rows);
        setArrived(true);
        setUnregistered(data.unregistered);
      })
      .catch((err: Error) => setError(err.message));
    // 가정용 TODO 5 — 로그인으로 알아보므로 오늘 접속한 주소를 사람에게 붙이지 않는다
  }, []);

  useEffect(load, [load]);

  const say = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 4000);
  };

  async function run(work: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      say(await work());
      load();
      onChanged();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** 구성원 목록을 저장한다. 이름을 바꾼 사람의 기록이 있으면 함께 바꿀지 묻는다 (275) */
  const save = (list: Person[], done = "구성원 목록을 저장했습니다.") => {
    const renamed = list.filter((p) => p.former && p.name.trim() && p.former !== p.name.trim());
    const withRecords = renamed.filter((p) => (p.used ?? 0) + (p.records ?? 0) > 0);
    let follow = false;
    if (withRecords.length) {
      const rows = withRecords.map((p) => `${p.former} → ${p.name.trim()} (일 ${p.used ?? 0} · 다른 기록 ${p.records ?? 0})`).join("\n");
      follow = window.confirm(`이름을 바꾼 사람이 있습니다:\n${rows}\n\n[확인] 일의 이름도 함께 바꿉니다(권장).\n[취소] 구성원 목록의 이름만 바꿉니다 — 기록은 옛 이름으로 남습니다.`);
    }
    return run(async () => {
      if (follow) {
        for (const p of withRecords) await api.renameOwner(p.former!, p.name.trim());
      }
      await api.savePeople(list);
      return follow ? `${done} 기록의 이름도 함께 바꿨습니다(${withRecords.length}명).` : done;
    });
  };

  /** 창의 [저장] — 그 사람만 바꿔 넣어 바로 저장한다. 대표로 고르면 다른 사람의 대표는 풀린다 */
  const saveOne = async (draft: Person) => {
    if (!editing) return;
    const row = { ...draft, name: draft.name.trim() };
    const rest = row.leader ? people.map((p) => ({ ...p, leader: false })) : people;
    const list = editing.former === null ? [...rest, row] : rest.map((p) => (p.former === editing.former ? row : p));
    if (await save(list, editing.former === null ? `${row.name} 을(를) 구성원 목록에 넣었습니다.` : `${row.name} 을(를) 저장했습니다.`)) setEditing(null);
  };

  /** 창의 [빼기] — 기록이 있는 사람은 빼도 기록은 남는다(구성원 목록에 없는 이름으로). 먼저 알린다 (275) */
  const removeOne = async (person: Person) => {
    const records = (person.used ?? 0) + (person.records ?? 0);
    const message = records > 0
      ? `${person.name} 의 기록(일 ${person.used ?? 0} · 다른 기록 ${person.records ?? 0})은 그대로 남고 "구성원 목록에 없는 이름" 으로 보입니다.\n집을 떠난 사람이면 빼지 말고 [떠난 날]을 적는 편이 좋습니다.\n\n그래도 뺄까요?`
      : `${person.name} 을(를) 구성원 목록에서 뺄까요?`;
    if (!window.confirm(message)) return;
    if (await save(people.filter((p) => p.former !== person.former), `${person.name} 을(를) 구성원 목록에서 뺐습니다.`)) setEditing(null);
  };

  const add = (name: string) =>
    run(async () => {
      await api.addPerson(name);
      return `${name} 을(를) 구성원 목록에 넣었습니다.`;
    });

  // 브라우저 prompt() 대신 이름 창 (TODO 214 F6) — 새 이름을 검사하고, 결과를 종류별로 보인다
  const unify = (from: string) => setAsking({ kind: "rename", from });

  /** 이름 창이 서버에 보내고, 끝나면 구성원 목록을 다시 읽는다 */
  async function changeName(work: () => Promise<unknown>, head: string): Promise<string[]> {
    const result = await work();
    load();
    onChanged();
    return [head, `바꾼 것 — ${changeCounts(result)}`];
  }

  /** `"권경락,김현우"` 처럼 한 칸에 여러 명이 들어간 줄을 사람마다 한 줄로 푼다.
   *
   *  역량 이력에서 이름을 쉼표로 적었다가 그대로 구성원 목록에 들어간 적이 있다 (TODO 74).
   *  지금은 서버가 나눠 주지만, 그 전에 들어간 이름은 여기서 풀어야 한다. */
  const splitRow = (index: number) => {
    const target = people[index];
    const names = splitPeople(target.name);
    const rest = people.filter((_, i) => i !== index);
    const added = names
      .filter((name) => !rest.some((person) => person.name === name))
      .map((name) => ({ name, left_on: "", left_reason: "" }));
    void save([...rest, ...added].sort((a, b) => a.name.localeCompare(b.name, "ko")), `${target.name} 을(를) 사람별로 나눴습니다.`);
  };

  /** 담당자를 넘긴다 (TODO 122). 표기 통일과 달리 **구성원 목록은 그대로** 둔다. */
  const handover = (from: string, unfinished: number) => {
    if (unfinished === 0) return;
    setAsking({ kind: "handover", from, unfinished });
  };

  const glued = people.filter((person) => splitPeople(person.name).length > 1);
  const needle = find.trim();
  // 찾기는 **보여 주는 것만** 거른다 — 저장은 늘 구성원 목록 전체를 보낸다.
  const shown = needle
    ? people.filter((person) => person.name.includes(needle))
    : people;
  // 떠난 날이 오늘 이후면 아직 있는 사람 — 그날부터 떠난 사람으로 본다 (TODO 214 D8)
  const leftCount = people.filter((person) => isDeparted(person)).length;
  const leavingCount = people.filter((person) => person.left_on && !isDeparted(person)).length;
  const activeNames = people.filter((person) => person.name.trim() && !isDeparted(person)).map((person) => person.name.trim());
  const departedSet = new Set(people.filter((person) => isDeparted(person)).map((person) => person.name.trim()));

  const leaderRow = people.find((person) => person.leader);

  return (
    <div className="card people-card">
      <div className="card-head">
        <IconTitle icon={Users}>
          가족 구성원{arrived && ` ${people.length}명`}
          {leftCount > 0 && <span className="muted"> · 떠난 사람 {leftCount}명</span>}
          {leavingCount > 0 && <span className="muted"> · 떠날 예정 {leavingCount}명</span>}
        </IconTitle>
        <button className="ghost" data-write onClick={() => setEditing({ former: null })}>
          + 사람 추가
        </button>
      </div>
      <CardIntro id="people">
        집안일 · 계획의 <b>담당</b> 자동완성이 이 목록을 씁니다. 사람마다 <b>[고치기]</b>를 누르면 이름 · 역할 · 로그인 비밀번호 · 떠난 날을 고치는 창이 열립니다.
        <br />
        <b>역할</b> — {isHosted() ? <><b>로그인</b>했을 때 할 수 있는 것입니다.</> : <>다른 PC · 휴대폰에서 <b>로그인</b>했을 때 할 수 있는 것입니다(서버 PC 는 로그인 없이 관리자).</>}{" "}
        <b>대표</b>: 설정 · 가족 구성원{isHosted() ? " · 백업과 되살리기까지 모두" : "까지 모두(서버 관리만 서버 PC 에서)"} · <b>구성원</b>: 어느 일에나 일지 · 메모를 쓰고, <b>본인이 쓴 것과 담당인 일만</b> 고침 ·{" "}
        <b>보기만</b>: 읽기만.
        <br />
        <b>로그인</b> — 비밀번호를 정한 사람만 로그인할 수 있습니다. 비밀번호를 바꾸거나 지우면 그 사람의 다른 기기는 로그아웃됩니다.
        <br />
        집을 떠난 사람(독립 · 이사)은 <b>빼지 말고 [떠난 날]을 적어 주세요.</b> 그 사람이 했던 일이 &ldquo;구성원 목록에 없는 이름&rdquo;이 되지 않고,
        떠난 날부터는 로그인할 수 없습니다.
        <br />
        {!isHosted() && <><b>서버 PC 를 쓰는 사람</b> — <b>한 명</b>입니다. 서버 PC(관리자)에서 쓴 기록의 작성자가 그 이름이 됩니다. </>}목록에 없는 이름도 담당으로 <b>쓸 수는 있고</b>,
        오른쪽 <b>구성원 목록에 없는 이름</b>에 모여 보입니다(좁은 화면에서는 아래).
      </CardIntro>


      {/* 가정용 TODO 14 (기업용 419) — 대표를 고른 뒤에는 작성자 카드 대신 여기 한 줄 */}
      {note}
      {people.length > 0 && !leaderRow && !isHosted() && (
        <p className="hint warn-text leader-missing">아직 서버 PC 를 쓰는 사람을 고르지 않았습니다 — 한 사람의 [고치기] 창에서 <b>서버 PC 를 쓰는 사람</b>을 고르면 작성자가 따라갑니다.</p>
      )}
      {/* 278 · 355 — 첫 줄 두 단: 왼쪽 구성원 목록(칸 폭이 글자에 맞음 — 277), 오른쪽 구성원 목록에 없는 이름. 둘째 줄은 가로 전체로 오늘 접속한 주소. 좁은 화면은 위아래 */}
      {/* 가정용 TODO 5 — PC 주소 칸은 뺐다(로그인). 옛 값은 파일에 그대로 둔다 */}
      <div className="people-split">
      <div className="people-main people-panel">
        <div className="people-panel-head">
          <b>구성원 목록{arrived && ` ${people.length}명`}</b>
          <span className="muted">[고치기]로 이름 · 역할 · 로그인 · 떠난 날을 바꿉니다</span>
          {people.length > 8 && (
        <label className="people-find">
          찾기
          <input
            type="search"
            value={find}
            onChange={(event) => setFind(event.target.value)}
            placeholder="이름"
          />
          {needle && <span className="muted">{shown.length}명</span>}
        </label>
      )}
        </div>
      {/* 가정용 TODO 35 U6 — 사람마다 카드(읽기) + [고치기] 창. 인원이 늘어도 카드 키가 자라지 않게 목록 안에서만 스크롤한다 (TODO 121) */}
      {people.length > 0 && (
        <div className="people-scroll">
          <ul className="person-cards" data-testid="person-cards">
            {shown.map((person) => {
              const departed = isDeparted(person);
              const leaving = Boolean(person.left_on) && !departed;
              return (
                <li
                  key={person.former ?? person.name}
                  className={["person-card", departed ? "person-left" : leaving ? "person-leaving" : "", person.leader ? "person-leader" : ""].filter(Boolean).join(" ")}
                  data-name={person.name}
                >
                  <span className="person-face" aria-hidden="true">{person.name.trim().slice(0, 1) || "?"}</span>
                  <div className="person-info">
                    <div className="person-line">
                      <b className="person-name">{person.name}</b>
                      {person.leader && !isHosted() && <span className="person-chip leader" title="서버 PC 를 쓰는 사람 — 서버 PC(관리자)에서 쓴 기록의 작성자">서버 PC</span>}
                      <span className="person-chip" data-testid="person-role-chip" title="다른 PC · 휴대폰에서 로그인했을 때의 역할">{roleLabel(person)}</span>
                      {departed && <span className="person-chip left">떠남</span>}
                      {leaving && <span className="person-chip leaving">떠날 예정</span>}
                    </div>
                    <div className="person-facts muted">
                      <span>맡은 일 {person.used ?? 0}건</span>
                      <span className={person.has_password ? "password-set" : undefined} data-testid="person-login">
                        {person.has_password ? "로그인 가능" : "로그인 없음"}
                      </span>
                      {person.has_second && <span className="password-set" data-testid="person-second-on">2단계 인증</span>}
                      {person.left_on && (
                        <span title={person.left_on}>
                          {formatDate(person.left_on)} {departed ? "떠남" : "떠날 예정"}{person.left_reason ? ` · ${person.left_reason}` : ""}
                        </span>
                      )}
                      {(person.unfinished ?? 0) > 0 && departed && <span className="warn-text">남은 일 {person.unfinished}건</span>}
                    </div>
                  </div>
                  <div className="person-card-actions">
                    {person.left_on && (person.unfinished ?? 0) > 0 && (
                      <button className="ghost small" disabled={busy} title="끝나지 않은 일만 다른 사람에게 넘깁니다."
                        onClick={() => handover(person.name, person.unfinished ?? 0)}>
                        넘기기
                      </button>
                    )}
                    <button className="ghost small" data-write data-testid="person-edit" disabled={busy}
                      aria-label={`${person.name} 고치기`} onClick={() => setEditing({ former: person.former ?? person.name })}>
                      고치기
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      </div>
      <aside className="people-side">

      {/* 279 — 구성원 목록에 없는 이름: 왼쪽 구성원 목록과 같은 모양의 상자(제목 줄 · 같은 높이 · 안쪽 스크롤). 줄마다 이름 · 어디에 쓰였나 · 단추 둘 */}
      <div className="unregistered people-panel" data-testid="unregistered">
        <div className="people-panel-head">
          <b className={unregistered.length ? "warn-text" : undefined}>구성원 목록에 없는 이름 {unregistered.length}건</b>
          <span className="muted">오타이거나 구성원 목록에 넣어야 할 사람</span>
        </div>
        {unregistered.length === 0 ? (
          <p className="hint people-side-empty">없습니다 — 일에 적힌 이름이 모두 구성원 목록에 있습니다.</p>
        ) : (
          <ul className="unregistered-list">
            {unregistered.map((item) => (
              <li key={item.name}>
                <div className="unregistered-who">
                  <b>{item.name}</b>
                  <span className="muted">
                    {[item.used ? `일 ${item.used}건` : "", item.records ? `다른 기록 ${item.records}건` : ""].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <div className="unregistered-act">
                  <button className="ghost small" disabled={busy} onClick={() => void add(item.name)}>구성원 목록에 넣기</button>
                  <button className="ghost small" disabled={busy} onClick={() => unify(item.name)}>다른 이름으로 통일</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {glued.length > 0 && (
        <div className="unregistered">
          <p className="hint warn-text">
            <b>한 칸에 여러 이름이 들어간 줄 {glued.length}건</b> — 쉼표로 여러 명을 적었을 때
            생깁니다. 이대로 두면 사람별 집계에 <b>없는 사람</b>으로 남습니다.
          </p>
          <ul className="trash-list">
            {glued.map((person) => (
              <li key={person.name}>
                <span className="trash-label">{person.name}</span>
                <span className="muted trash-when">→ {splitPeople(person.name).join(" · ")}</span>
                <button data-write
                  className="ghost small"
                  onClick={() => splitRow(people.indexOf(person))}
                >
                  사람별로 나누기
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      </aside>
      </div>

      {notice && <p className="hint notice">{notice}</p>}
      {asking?.kind === "handover" && (
        <HandoverDialog
          from={asking.from}
          roster={activeNames}
          onDone={() => {
            load();
            onChanged();
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {asking?.kind === "rename" && (
        <NameDialog
          title={`"${asking.from}" 을(를) 어떤 이름으로 통일할까요?`}
          from={asking.from}
          initial={asking.from}
          label="새 이름"
          confirmLabel="통일하기"
          roster={activeNames}
          departed={departedSet}
          message={
            <>
              일의 담당 · 함께하는 사람의 표기를 함께 바꾸고, 구성원 목록의 이름도 바꿉니다.
              작성자는 그때의 사실이라 그대로 둡니다.
            </>
          }
          onSubmit={(to) => changeName(() => api.renameOwner(asking.from, to), `"${asking.from}" 을(를) "${to}" 으로 바꿨습니다.`)}
          onClose={() => setAsking(null)}
        />
      )}
      {editing && (() => {
        const target = editing.former === null
          ? { name: "", left_on: "", left_reason: "" }
          : people.find((p) => p.former === editing.former);
        if (!target) return null;
        return (
          <PersonDialog
            key={editing.former ?? "(새 사람)"}
            initial={target}
            isNew={editing.former === null}
            admin={admin}
            others={people.filter((p) => p !== target).map((p) => p.name.trim()).filter(Boolean)}
            busy={busy}
            onSave={(draft) => void saveOne(draft)}
            onRemove={() => void removeOne(target)}
            onPassword={(message) => { say(message); load(); }}
            onClose={() => setEditing(null)}
          />
        );
      })()}
    </div>
  );
}

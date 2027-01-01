import PickChips, { listFor } from "./PickChips";
import { useCallback, useEffect, useRef, useState } from "react";
import RestoreProjectCard from "./RestoreProjectCard";
import ReportCycleCard from "./ReportCycleCard";
import { api } from "../api";
import { backTarget, useAddressBar } from "../nav";
import type { Health, Meta } from "../types";
import { formatBytes } from "../upload";
import { canServerCare, isHosted, isAdmin } from "../me";
import { useEditedUnsaved } from "../util";
import AiPromptCard from "./AiPromptCard";
import ReportTemplateCard from "./ReportTemplateCard";
import ClassificationCard from "./ClassificationCard";
import BackupDownloadCard from "./BackupDownloadCard";
import EntryTemplateCard from "./EntryTemplateCard";
import TrashCard from "./TrashCard";
import PeopleCard from "./PeopleCard";
import ProjectCodeCard from "./ProjectCodeCard";
import ProjectTypeCard from "./ProjectTypeCard";
import ReportDayCard from "./ReportDayCard";
import ErrorLogCard from "./ErrorLogCard";
import LinkFixCard from "./LinkFixCard";
import PasteCheckCard from "./PasteCheckCard";
import VersionsCard from "./VersionsCard";
import AutostartCard from "./AutostartCard";
import BackupCard from "./BackupCard";
import HostedCard from "./HostedCard";
import LoginsCard from "./LoginsCard";
import RestoreCard from "./RestoreCard";
import LoadError from "./LoadError";
import EffectConfirmCard from "./EffectConfirmCard";
import { enterToSave } from "./enterSave";
import CardIntro from "./CardIntro";
import ViewTabs from "./ViewTabs";
import { LIMITS, hasControlChars, lengthState } from "../inputRules";
import { FolderOpen, Server, UserPen } from "lucide-react";
import IconTitle from "./IconTitle";
import { ModeCard } from "./ModeLayer";
import { UpdateCard } from "./Update";
import { isGone } from "../people";
import AttachLimitCard from "./AttachLimitCard";
import LabelValuesCard from "./LabelValuesCard";
import { useNotifyError } from "../notify";

/** 설정 묶음 (TODO 249 ⑤) — "" = 기본. title 은 탭 아래 한 줄 설명이기도 하다 */
type SettingsTab = "" | "class" | "report" | "forms" | "backup" | "check";
const SETTINGS_TABS: { key: SettingsTab; label: string; title: string }[] = [
  { key: "", label: "기본", title: "누가 쓰는가 · 일을 무엇으로 가르는가 — 작성자 · 가족 구성원 · 일의 속성 · 번호 체계 · 금액" },
  { key: "class", label: "분류", title: "일의 성격 · 분류 · 하는 방법 · 돈 구분 목록 · 그룹 · 태그 이름 정리" },
  { key: "report", label: "정리", title: "언제 정리하는가 · 무엇을 후보로 올리는가" },
  { key: "forms", label: "서식", title: "새 문서를 무엇으로 시작하는가 — 진행일지 · 정리 초안 · AI 프롬프트" },
  { key: "backup", label: "보관과 백업", title: "어디에 쌓이는가 · 잘못됐을 때 어디서 되찾는가" },
  { key: "check", label: "점검", title: "뭔가 안 됐을 때 볼 자리 — 실행 중인 판 · 최근 오류 · 첨부 링크 · 붙여넣기" },
  // 375 — 서버 PC(관리자)만 보이는 탭
];
/** 375 — 접속 현황 탭은 관리자(서버 PC)에게만 */
const visibleTabs = () => SETTINGS_TABS;
function tabFrom(params: URLSearchParams): SettingsTab {
  const value = params.get("tab") ?? "";
  return visibleTabs().some((item) => item.key === value) ? (value as SettingsTab) : "";
}

/**
 * 도구 설정.
 * 지금은 대표 한 명이 쓰므로 작성자를 여기서 한 번 정해 두고 쓴다.
 * 나중에 로그인이 생기면 이 값 대신 로그인한 사용자가 작성자가 된다.
 */
export default function Settings({ meta, onSaved, back, query = "" }: { meta: Meta; onSaved: () => void; back?: string | null; query?: string }) {
  const [tab, setTab] = useState<SettingsTab>(() => tabFrom(new URLSearchParams(query)));
  // 408 — `card=<카드 id>` 로 들어오면 그 카드로 내려간다(경험 카드의 [정리함] 링크 — 카드가 늦게 그려져 잠깐 기다린다)
  useEffect(() => {
    const card = new URLSearchParams(query).get("card");
    if (!card) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.getElementById(card);
      tries += 1;
      if (el || tries > 30) {
        window.clearInterval(timer);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 372 (C16) — 설정 찾기: 적으면 모든 묶음의 카드를 펼쳐 놓고 제목 · 설명 · 칸 이름에 그 말이 든 카드만 남긴다
  const [find, setFind] = useState("");
  const [found, setFound] = useState(0);
  const searching = find.trim() !== "";
  const groupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = groupRef.current;
    if (!root) return;
    const norm = (text: string) => text.replace(/\s+/g, "").toLowerCase();
    const words = find.trim().split(/\s+/).filter(Boolean).map(norm);
    const apply = () => {
      let total = 0;
      root.querySelectorAll<HTMLElement>(".settings-grid").forEach((grid) => {
        let shown = 0;
        grid.querySelectorAll<HTMLElement>(":scope > .card, :scope > .settings-stack > .card").forEach((card) => {
          const hit = words.length === 0 || words.every((word) => norm(card.textContent ?? "").includes(word));
          if (card.hidden === hit) card.hidden = !hit;
          if (hit) shown += 1;
        });
        // 짧은 카드 둘을 쌓은 묶음 — 안의 카드가 모두 숨으면 묶음도
        grid.querySelectorAll<HTMLElement>(":scope > .settings-stack").forEach((stack) => {
          const none = [...stack.querySelectorAll<HTMLElement>(":scope > .card")].every((card) => card.hidden);
          if (stack.hidden !== none) stack.hidden = none;
        });
        const hide = words.length > 0 && shown === 0;
        if (grid.hidden !== hide) grid.hidden = hide;
        total += shown;
      });
      setFound(total);
    };
    apply();
    // 카드는 저마다 늦게 불러와 글이 늘어난다 — 늘어날 때마다 다시 거른다
    const watch = new MutationObserver(apply);
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [find, tab]);
  useAddressBar(
    "settings",
    Object.fromEntries(Object.entries({ tab, back: back ?? "" }).filter(([, value]) => value)) as Record<string, string>,
    (params) => setTab(tabFrom(params)),
  );
  const [author, setAuthor] = useState("");
  // null = 아직 못 불러옴 — 그동안은 "고쳤다" 로 보지 않는다 (TODO 211 ②)
  const [savedAuthor, setSavedAuthor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const setError = useNotifyError(); // 351 — 실행 오류는 화면 아래 알림 한 곳으로
  // 설정 파일에서 읽지 못해 기본값을 쓰는 값 (TODO 163)
  const [unreadable, setUnreadable] = useState<string[]>([]);
  // 구성원 목록의 대표 (TODO 235) — 있으면 작성자는 이 이름을 따라간다
  const [leader, setLeader] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .settings()
      .then((settings) => {
        setAuthor(settings.author);
        setSavedAuthor(settings.author);
        setLeader(settings.leader ?? "");
        setUnreadable(settings.unreadable ?? []);
        setLoadError(null);
      })
      .catch((err: Error) => setLoadError(err.message));
  }, []);
  useEffect(load, [load]);
  // 작성자를 고치다 메뉴를 누르면 묻는다 (TODO 211 ②)
  useEditedUnsaved("settings:author", author.trim(), savedAuthor, busy);

  // 점검 (TODO 204 · 206) — 첨부 전체 용량 · 이전 버전을 남기지 못한 문서. 못 받으면 그 줄만 뺀다
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .health()
      .then((next) => alive && setHealth(next))
      .catch(() => alive && setHealth(null));
    return () => {
      alive = false;
    };
  }, []);
  const keepFailures = Array.isArray(health?.version_keep_failures) ? health.version_keep_failures : [];

  // 작성자 — 한 줄 · 40자 (TODO 214 F13 · U6). 서버가 같은 규칙으로 다듬는다
  const authorLength = lengthState(author.trim(), LIMITS.name);
  const authorProblem = hasControlChars(author)
    ? "작성자는 한 줄로 적어 주세요."
    : authorLength.over
      ? `작성자는 ${LIMITS.name}자까지입니다.`
      : null;
  const canSaveAuthor = !busy && !authorProblem && author.trim() !== (savedAuthor ?? "");

  async function save() {
    if (!canSaveAuthor) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveSettings({ author: author.trim() });
      setSavedAuthor(saved.author);
      setNotice("저장했습니다.");
      window.setTimeout(() => setNotice(null), 3000);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings">
      {/* 온 곳으로 돌아간다 (TODO 127). **온 곳이 있을 때만** — 메뉴로 들어오면 그리지 않는다(128 의
          규칙). 예전에는 늘 그려서, 온 곳이 없으면 기본값 "← 우리집일" 이 섰다 (TODO 153). */}
      {back && (
        <a className="back" href={backTarget(back).href}>
          ← {backTarget(back).label}
        </a>
      )}
      <div className="page-head">
        <h1>설정</h1>
        <p className="hint page-desc">작성자 · 가족 구성원 · 일의 속성과 분류 · 정리 요일 · 서식 · 보관과 백업 · 점검을 정합니다.</p>
      </div>
      {loadError && <LoadError message={loadError} onRetry={load} />}
      {unreadable.length > 0 && (
        <p className="warn-banner">
          {unreadable.includes("*")
            ? "설정 파일(settings.json)을 읽지 못해 모든 설정을 기본값으로 쓰고 있습니다."
            : `설정 파일(settings.json)의 ${unreadable.join(" · ")} 값을 읽지 못해 기본값을 쓰고 있습니다.`}{" "}
          여기서 한 번 저장하면 파일이 바로잡힙니다.
        </p>
      )}

      {/*
        설정은 기능이 늘 때마다 카드가 하나씩 붙어 스물이 넘었다. **하는 일이 같은 것끼리 묶고(97), 한 번에 한 묶음만** 보인다
        (TODO 249 ⑤ — 한 화면에 5,800px 를 늘어놓아 카드 높이가 제각각인 것이 그대로 보였다). 주소에 묶음이 남아
        도움말 · 홈의 안내가 그 묶음으로 바로 간다.
        묶음 안에서는 **두 크기** — 짧은 카드는 두 칸 격자에 짝지어 높이를 맞추고, 넓은 카드(구성원 목록 · 분류 · 프롬프트 ·
        붙여넣기 점검)는 가로 전체 (styles.css .settings-grid · .settings-wide).
      */}
      <div className="settings-find" data-testid="settings-find">
        <input type="search" value={find} onChange={(event) => setFind(event.target.value)}
          placeholder="설정 찾기 — 예: 백업, 정리 요일, 프롬프트" aria-label="설정 찾기" />
        {searching && <span className="hint">모든 묶음에서 {found}개 카드 {found === 0 && "— 다른 말로 찾아 보세요"}</span>}
      </div>
      <ViewTabs label="설정 묶음" className="settings-tabs" value={tab} onChange={(key) => { setFind(""); setTab(key as SettingsTab); }} tabs={visibleTabs()} />
      <div className={`settings-group${searching ? " settings-searching" : ""}`} role="tabpanel" ref={groupRef}>
        <p className="hint settings-group-desc">{searching ? `"${find.trim()}" 이(가) 든 카드 — 묶음을 누르면 찾기를 지웁니다` : SETTINGS_TABS.find((item) => item.key === tab)?.title}</p>

      {(tab === "" || searching) && (
        <div className="settings-grid" data-group-label="기본">
          {/* 가정용 TODO 14 (기업용 419) — 대표를 고르면 작성자 카드(가로 전체에 한 줄)를 따로 세우지 않고 구성원 목록 카드 맨 위 한 줄로 */}
          {/* 가정용 TODO 41 — 인터넷 서버에서는 모두 로그인해 쓴다: 기록의 작성자는 늘 로그인한 사람이라 이 카드가 설 까닭이 없다 */}
          {!leader && !isHosted() && (
          <div className="card author-card settings-wide" onKeyDown={enterToSave(() => void save(), canSaveAuthor)}>
            <IconTitle icon={UserPen}>작성자</IconTitle>
            <CardIntro id="author">
              진행일지와 정리 문서에 <strong>누가 작성했는지</strong>를 함께 남깁니다. 이 PC(서버 PC)에서 쓴 기록에 붙는 이름입니다.
              구성원 PC 에서 쓴 기록에는 그 구성원의 이름이 붙습니다.
            </CardIntro>
            {leader ? (
              // 구성원 목록에서 대표를 골랐다 (TODO 235) — 이름이 한 곳에만 있게 칸을 세우지 않는다
              <p className="leader-author">
                서버 PC 를 쓰는 사람 <b>{leader}</b>
                <span className="hint"> — 아래 구성원 목록의 [서버 PC 를 쓰는 사람] 을 따라갑니다. 바꾸려면 그 사람의 [수정] 창에서 고르세요.</span>
              </p>
            ) : (
            <>
            <p className="hint">아래 구성원 목록에서 <b>서버 PC 를 쓰는 사람</b>을 고르면 그 이름을 따라가고 이 칸은 사라집니다.</p>
            <div className="form-row">
              <label className="grow">
                이름
                <input
                  list={listFor("owner-options")}
                  value={author}
                  onChange={(event) => setAuthor(event.target.value)}
                  placeholder="예: 김민호"
                  aria-invalid={authorProblem ? true : undefined}
                />
                <PickChips options={meta.owners.filter((name) => !isGone(name))} value={author} onPick={setAuthor} label="가족" />
                {authorProblem ? (
                  <span className="field-error">{authorProblem}</span>
                ) : (
                  <span className="hint length-count">
                    한 줄 · {LIMITS.name}자까지 ({authorLength.left}자 남음)
                  </span>
                )}
                <datalist id="owner-options">
                  {/* 323 — 작성자는 새 기록에 붙는 이름이라 떠난 사람은 뺀다 */}
                  {meta.owners.filter((name) => !isGone(name)).map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
            </div>
            {savedAuthor === "" && (
              <p className="hint warn-text">
                아직 작성자가 정해지지 않았습니다. 지금 정해 두면 앞으로 쓰는 기록에 작성자가 남습니다.
                (이미 쓴 기록에는 소급 적용되지 않습니다)
              </p>
            )}
            {notice && <p className="hint notice">{notice}</p>}
            <div className="form-actions">
              <button disabled={!canSaveAuthor} onClick={() => void save()}>
                {busy ? "저장 중…" : "저장"}
              </button>
            </div>
            </>
            )}
          </div>
          )}

          <PeopleCard onChanged={() => { onSaved(); load(); }} note={leader && !isHosted() ? (
            <p className="leader-author author-note" data-testid="author-note">
              작성자 — 이 PC(서버 PC)에서 쓴 기록에는 <b>{leader}</b> 의 이름이 붙습니다
              <span className="hint"> (아래 구성원 목록의 [서버 PC 를 쓰는 사람]을 따라감 · 로그인해서 쓴 기록에는 그 사람 이름)</span>
            </p>
          ) : undefined} />
          <ProjectTypeCard onSaved={onSaved} />
          <ProjectCodeCard onSaved={onSaved} />
          {/* 금액 단위 확인 기준 (TODO 214 D4) — 일 번호 곁에 */}
          <EffectConfirmCard meta={meta} onSaved={onSaved} />
        </div>
      )}

      {/* 일의 분류 넷 (TODO 136) — 가정용 TODO 2: 접수 · 역량 사전 카드는 뺐다 */}
      {(tab === "class" || searching) && (
        <div className="settings-grid" data-group-label="분류">
          <ClassificationCard meta={meta} onSaved={onSaved} />
          {/* 341 — 그룹 · 태그 이름 바꾸기 · 합치기 */}
          <LabelValuesCard onChanged={onSaved} />
        </div>
      )}

      {(tab === "report" || searching) && (
        <div className="settings-grid" data-group-label="정리">
          {/* 368 — 첫 줄 두 칸: 정리 요일 · 기준 주기(같은 높이), 둘째 줄 가로 전체: 가족 성과 정리 */}
          <ReportDayCard onSaved={onSaved} />
          <ReportCycleCard current={meta.report_cycle_days} onSaved={onSaved} />
        </div>
      )}

      {(tab === "forms" || searching) && (
        <div className="settings-grid" data-group-label="서식">
          <EntryTemplateCard meta={meta} />
          <ReportTemplateCard />
          <AiPromptCard />
        </div>
      )}

      {(tab === "backup" || searching) && (
        <div className="settings-grid" data-group-label="보관과 백업">
          {/* 체험 자료 · 내 자료 (TODO 295) — 서버 PC 만 바꾼다 */}
          {isAdmin() && <ModeCard />}
          {/* 업데이트 (TODO 298) */}
          {isAdmin() && <UpdateCard />}
          {/* 가정용 TODO 35 S1 — PC 를 켜면 함께 켜기(윈도우 서버 PC 에만 선다) */}
          {isAdmin() && <AutostartCard />}
          {/* 가정용 TODO 41 — 인터넷 서버: 서버 디스크 · 자동 백업 · 서버 밖 백업 현황 */}
          {isHosted() && <HostedCard build={meta.build?.name ?? ""} />}
          {/* 가정용 TODO 48 — 최근 로그인(대표만). 인터넷 서버에서만 세운다 — 집 PC 판은 집 안 망이라 화면을 늘리지 않는다 */}
          {isHosted() && <LoginsCard />}
          {!isAdmin() && !isHosted() && (
            // 대표 PC (TODO 247) — 서버 운영 칸은 서버 PC 에만 선다
            <div className="card admin-only-note" data-admin-note>
              <IconTitle icon={Server}>서버 운영은 서버 PC 에서</IconTitle>
              <p className="hint">
                지금은 <b>다른 PC 에서 대표로 로그인</b>해 열었습니다. <b>데이터 위치 · 자동 백업 폴더 · 백업에서 되살리기 · 서버 PC 를 쓰는 사람 지정</b>은
                서버를 맡은 쪽(서버 PC 에서 연 화면 — 관리자)이 합니다. 전체 백업 내려받기 · 이전 버전 · 삭제 보관함은 여기서도 됩니다.
              </p>
            </div>
          )}
          {isAdmin() && (
          <div className="card">
            <IconTitle icon={FolderOpen}>데이터 위치</IconTitle>
            <CardIntro id="vault">
              모든 내용은 아래 폴더에 마크다운 파일과 첨부 파일로 저장됩니다. 폴더째 복사하면 그대로 백업입니다.
            </CardIntro>
            <code className="vault-box">{meta.vault}</code>
          </div>
          )}

          {/* 전체 백업 — 만들기 진행 · 받기 (TODO 266). 첨부가 GB 단위면 문서만 먼저(202 · 197 ③) */}
          <BackupDownloadCard />
          {/* 335 — 첨부 최대 크기 */}
          <AttachLimitCard />

          {/* 키가 비슷한 것끼리 한 줄 — 자동 백업 · 이전 버전 / 되살리기 · 삭제 보관함 */}
          {isAdmin() && <BackupCard />}
          <VersionsCard />
          {/* 가정용 TODO 41 — 인터넷 서버에는 서버 PC 가 없다: 되살리기는 대표가 한다 */}
          {canServerCare() && <RestoreCard />}
          {/* 371 — 일 하나만 되살리기 */}
          {canServerCare() && <RestoreProjectCard />}
          <TrashCard />
        </div>
      )}


      {(tab === "check" || searching) && (
        <>
        {/* 지금 무엇이 돌고 있는가 (TODO 117). "덮어썼는데 새 기능이 없다" 를 여기서 가른다. */}
        <p className="hint build-line" data-testid="build-line">
          {meta.build ? (
            <>
              지금 실행 중인 판 <b>{meta.build.name}</b>
              {meta.build.source && <span className="muted"> · 소스 {meta.build.source}</span>}
              {meta.build.built && <span className="muted"> · 만든 날 {meta.build.built}</span>}
            </>
          ) : (
            <>저장소에서 바로 실행 중입니다 (빌드한 판 아님).</>
          )}
          {" "}{isHosted()
            ? "인터넷 서버에서 돌고 있습니다 — 새 판은 서버에 저절로 올라옵니다(그동안 1분쯤 끊깁니다). 올린 뒤에도 이 이름이 그대로면 화면을 새로 고쳐 주세요."
            : "업데이트(또는 덮어쓰기)한 뒤에도 이 이름이 그대로면 도구를 껐다 켜고 브라우저를 Ctrl+F5 로 새로고침하세요."}
        </p>
        {/* 읽기 전용 공유 (TODO 192) — 켜져 있으면 주소와 오늘 접속 수, 아니면 켜는 법 */}
        <p className="hint share-line" data-testid="share-line">
          {meta.share ? (
            <>
              <b>구성원에게 공유 중</b> — 주소 <code>{meta.share.url}</code> · 오늘 접속 {meta.share.visitors}명 · 요청 {meta.share.requests}건.
              구성원은 읽기만 할 수 있고, 이 PC 의 브라우저는 그대로 씁니다. 접속 기록은 데이터 폴더의 <code>.logs/access-날짜.jsonl</code> 에
              주소 · 시각 · 끝점만 남습니다.
            </>
          ) : isHosted() ? (
            <>인터넷 서버 — 가족은 이 주소(<code>{window.location.origin}</code>)로 들어와 자기 이름으로 로그인합니다.</>
          ) : !isAdmin() ? (
            <>다른 PC 에서 로그인해 접속 중입니다 — 공유 주소 · 오늘 접속 수는 서버 PC 의 이 자리에 보입니다.</>
          ) : (
            <>가족이 다른 PC · 휴대폰에서 로그인해 함께 쓰려면 <code>run.bat --share</code> 로 켜세요 (도움말 → "다른 PC · 휴대폰에서 가족이 쓰려면?").</>
          )}
        </p>
        {/* 첨부 전체 용량 · 이전 버전 보관 실패 (TODO 204 · 206 ㉕) — 서버가 알려 줄 때만 선다 */}
        {health && typeof health.attachments_total_bytes === "number" && (
          <p className="hint health-line" data-testid="health-attachments">
            첨부 전체 <b>{formatBytes(health.attachments_total_bytes)}</b>
            {typeof health.attachments_count === "number" && <> · {health.attachments_count.toLocaleString("ko-KR")}개</>}
            {" "}— 데이터 폴더의 첨부를 모두 더한 크기입니다. 백업 zip 이 커지면 [첨부 빼고 내려받기] 나 자동 백업의 "첨부 빼기" 를 쓰세요.
          </p>
        )}
        {/* 큰 작업 파일 자리 (TODO 267) — 데이터 폴더 드라이브. 백업 · 되살리기가 여기 쓴다 */}
        {health?.workspace && (
          <p className="hint health-line" data-testid="health-workspace">
            작업 파일 자리 <code>{health.workspace.work_dir}</code>
            {health.workspace.free_bytes !== null && <> · 남은 자리 <b>{formatBytes(health.workspace.free_bytes)}</b></>}
            {" "}— 백업 zip 을 만들고 되살리기 zip 을 받는 곳입니다(데이터 폴더와 같은 드라이브).
          </p>
        )}
        {keepFailures.length > 0 && (
          <div className="warn-banner keep-failures" data-testid="keep-failures">
            <b>이전 버전을 남기지 못한 문서 {keepFailures.length}건</b> — 저장은 됐지만 되돌릴 보관본이 없습니다.
            경로가 너무 길면(윈도우 260자) 생깁니다. 일 폴더 이름을 줄이면 다음 저장부터 남습니다.
            <ul>
              {keepFailures.slice(0, 5).map((item, index) => (
                <li key={`${item.path}-${index}`}>
                  <code>{item.path}</code> <span className="muted">— {item.reason}</span>
                </li>
              ))}
            </ul>
            {keepFailures.length > 5 && <span className="muted">외 {keepFailures.length - 5}건</span>}
          </div>
        )}
        <div className="settings-grid">
          <ErrorLogCard />
          {/* 가정용 TODO 14 (기업용 419) — 긴 최근 오류 옆에 짧은 둘을 쌓는다 */}
          <div className="settings-stack">
            <LinkFixCard />
            <PasteCheckCard />
          </div>
        </div>
        </>
      )}
      </div>
    </section>
  );
}

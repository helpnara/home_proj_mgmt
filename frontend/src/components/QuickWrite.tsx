import { useEffect, useRef, useState, type ReactNode } from "react";
import { PenLine } from "lucide-react";
import { api } from "../api";
import { isMine, MineTag } from "../mine";
import { projectLink } from "../nav";
import type { Project } from "../types";
import { formatDate } from "../util";
import { isPhone } from "../phone";

/**
 * 가정용 TODO 35 U4 — 홈의 **[오늘 한 일 적기]**.
 *
 * 가장 잦은 일(오늘 한 것 한 줄 남기기)이 우리집일 → 일 → [기록 추가] 세 번이었다. 여기서는 단추 → 일 고르기 두 번이고,
 * 고르면 그 일의 **새 기록 편집기가 열린 채** 일 화면으로 간다(주소의 `draft=entry-new` — 홈의 "작성 중이던 글"이 쓰는 길과 같다).
 *
 * * 목록은 **진행 중 · 예정인 일**만, 내 일이 먼저 · 그다음 최근에 고친 순. 끝난 일에 적으려면 우리집일에서 연다.
 * * 누를 때 받는다 — 홈을 여는 것만으로는 목록을 부르지 않는다.
 * * 밖을 누르거나 Esc 로 닫는다.
 */
export default function QuickWrite({ label, className = "", testid = "quick-write" }: {
  /** 단추 안 — 비우면 홈의 "오늘 한 일 적기". 휴대폰 아래 탭 줄은 그림 + "적기" (가정용 TODO 40) */
  label?: ReactNode;
  className?: string;
  testid?: string;
} = {}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [find, setFind] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    Promise.all([api.listProjects({ status: "in_progress", year: "all" }), api.listProjects({ status: "planned", year: "all" })])
      .then(([doing, planned]) => {
        const rows = [...doing, ...planned];
        // 내 일 먼저 → 진행 중 먼저 → 최근에 고친 순
        rows.sort((a, b) =>
          Number(isMine(b.id)) - Number(isMine(a.id))
          || Number(b.status === "in_progress") - Number(a.status === "in_progress")
          || (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
        setItems(rows);
      })
      .catch((err: Error) => setError(err.message));
    // 가정용 TODO 40 — 휴대폰에서는 열자마자 자판이 올라와 목록을 가린다. 찾기 칸은 누를 때 잡힌다
    if (!isPhone()) input.current?.focus();
    const onDown = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);   // 가정용 TODO 40 — 아이폰은 빈 곳의 mousedown 을 안 보낸다
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const needle = find.trim().toLowerCase();
  const shown = (items ?? []).filter((p) => !needle || p.title.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle));

  return (
    <div className={`quick-write ${className}`.trim()} ref={box} data-write>
      <button type="button" ref={button} aria-haspopup="true" aria-expanded={open} data-testid={testid}
        onClick={() => { setOpen((value) => !value); setFind(""); }}>
        {label ?? <><PenLine size={16} strokeWidth={2} aria-hidden="true" /> 오늘 한 일 적기</>}
      </button>
      {open && <div className="sheet-backdrop" onClick={() => setOpen(false)} />}
      {open && (
        <div className="quick-write-panel sheet" data-testid={`${testid}-panel`} role="dialog" aria-label="어느 일에 적을까요">
          <p className="quick-write-title">어느 일에 적을까요?</p>
          <input ref={input} type="search" placeholder="일 이름 · 번호" aria-label="일 이름 · 번호로 찾기" value={find}
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => {
              // Enter — 하나만 남았거나 맨 위 것으로
              if (event.key === "Enter" && shown.length > 0) window.location.hash = projectLink(shown[0].id, { draft: "entry-new" }).slice(1);
            }} />
          {error && <p className="form-error">{error}</p>}
          {items === null && !error && <p className="muted loading-line" role="status">불러오는 중…</p>}
          {items !== null && (
            <ul className="quick-write-list">
              {shown.map((project) => (
                <li key={project.id}>
                  <a href={projectLink(project.id, { draft: "entry-new" })} data-testid="quick-write-item" onClick={() => setOpen(false)}>
                    <span className="quick-write-name">{project.title}</span>
                    <span className="quick-write-meta">
                      <MineTag id={project.id} />{" "}
                      {project.status === "planned" && <span className="muted">예정 · </span>}
                      <span className="muted">{project.updated_at ? `${formatDate(project.updated_at)} 고침` : project.id}</span>
                    </span>
                  </a>
                </li>
              ))}
              {shown.length === 0 && (
                <li className="quick-write-none muted">
                  {needle ? `"${find.trim()}" 이(가) 든 진행 중인 일이 없습니다.` : "진행 중인 일이 없습니다 — 우리집일에서 [새 일 추가]로 시작하세요."}
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

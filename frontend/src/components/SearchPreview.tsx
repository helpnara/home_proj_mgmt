import { formatDate } from "../util";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { api } from "../api";
import { projectLink } from "../nav";
import type { SearchResults } from "../types";

type Item = { key: string; href: string; kind: string; title: string; sub: string };

/** 미리보기에 보일 줄 — 일 먼저, 갈래마다 몇 건씩, 모두 6건까지 */
function itemsOf(results: SearchResults): Item[] {
  const out: Item[] = [
    ...results.projects.slice(0, 3).map((p) => ({ key: `p${p.id}`, href: projectLink(p.id), kind: "일", title: p.title, sub: p.id })),
    ...results.entries.slice(0, 2).map((e) => ({ key: `e${e.id}`, href: projectLink(e.project_id, { entry: e.id }), kind: "일지", title: e.title, sub: `${formatDate(e.date)} · ${e.project_title}` })),
    ...results.reports.slice(0, 1).map((r) => ({ key: `r${r.id}`, href: projectLink(r.project_id, { report: r.id }), kind: "정리", title: r.audience || r.title || "정리", sub: `${formatDate(r.report_date)} · ${r.project_title}` })),
    ...(results.contributions ?? []).slice(0, 1).map((c) => ({ key: `c${c.project_id}${c.name}`, href: projectLink(c.project_id), kind: "역할", title: c.name, sub: c.project_title })),
  ];
  return out.slice(0, 6);
}

/**
 * 머리줄 검색 칸의 입력 중 미리보기 (TODO 254 2차 D) — 두 글자부터 0.25초 쉬면 위 몇 건을 펼친다.
 * 누르면 바로 그곳으로, [엔터]는 지금처럼 전체 결과. 358 — ↑↓ 로 줄을 고르고 Enter 로 연다. Esc · 칸 밖을 누르면 접는다. 검색 결과 화면에서는 지금 결과와 다른 말일 때만.
 */
export type PreviewKeys = MutableRefObject<((event: { key: string; preventDefault: () => void }) => boolean) | null>;

export default function SearchPreview({ term, active, onClose, keys }: {
  term: string; active: boolean; onClose: () => void;
  /** 358 (C10) — 검색 칸의 ↑↓ · Enter 를 여기서 받는다. 고른 줄이 있으면 Enter 는 그곳으로, 없으면 지금처럼 전체 결과 */
  keys?: PreviewKeys;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pick, setPick] = useState(-1);
  useLayoutEffect(() => setPick(-1), [items]);
  // 460 — ↑↓ 로 고른 줄이 늘 보이게 목록을 따라 굴린다(높이 360 안에서 넘치는 줄 · 맨 끝 "전체 결과 보기"가 안 보인 채 골라졌다)
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pick < 0) return;
    boxRef.current?.querySelector(".picked")?.scrollIntoView({ block: "nearest" });
  }, [pick]);
  const allHref = `#/search?q=${encodeURIComponent(term.trim())}`;
  const shown = active && items ? items : null;
  useEffect(() => {
    if (!keys) return;
    keys.current = (event) => {
      if (!shown) return false;
      const count = shown.length + 1; // 마지막 줄은 "전체 결과 보기"
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setPick((now) => (event.key === "ArrowDown" ? (now + 1) % count : (now <= 0 ? count - 1 : now - 1)));
        return true;
      }
      if (event.key === "Enter" && pick >= 0) {
        event.preventDefault();
        window.location.hash = pick < shown.length ? shown[pick].href : allHref;
        onClose();
        return true;
      }
      return false;
    };
    return () => { keys.current = null; };
  });

  useEffect(() => {
    const query = term.trim();
    if (!active || query.length < 2) {
      setItems(null);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      api.search(query, "relevance", 3)
        .then((results) => {
          if (stale) return;
          setItems(itemsOf(results));
          setTotal(results.total);
        })
        .catch(() => { if (!stale) setItems(null); });
    }, 250);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [term, active]);

  if (!active || !items) return null;
  return (
    <div ref={boxRef} className="search-preview" role="listbox" aria-label="검색 미리보기" data-testid="search-preview"
      onMouseDown={(event) => event.preventDefault() /* 칸의 포커스를 지킨다 — 누르면 그곳으로 */}>
      {items.length === 0 ? (
        <p className="muted">일치하는 것이 없습니다 — 띄어쓰기 없이 · 초성(ㄱㄴ)으로도 찾습니다.</p>
      ) : (
        items.map((item, index) => (
          <a key={item.key} href={item.href} className={`search-preview-item${pick === index ? " picked" : ""}`} role="option"
            aria-selected={pick === index} onClick={onClose} onMouseEnter={() => setPick(index)}>
            <span className="search-preview-kind">{item.kind}</span>
            <span className="search-preview-title">{item.title}</span>
            <span className="muted search-preview-sub">{item.sub}</span>
          </a>
        ))
      )}
      <a className={`search-preview-all${pick === items.length ? " picked" : ""}`} href={allHref} onClick={onClose}>
        전체 결과 보기{total ? ` (${total}건${total > items.length ? " 이상" : ""})` : ""} — 엔터
      </a>
    </div>
  );
}

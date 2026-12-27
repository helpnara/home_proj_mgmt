import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import Modal from "./Modal";
import { originalPhoto } from "../photos";

/** light — 본문에 보이던 가벼운 사진(이미 받아 둔 것) · full — 원본 (가정용 TODO 100) */
type Photo = { light: string; full: string; alt: string };

/**
 * 사진 크게 보기 (가정용 TODO 94).
 *
 * 본문(`.markdown`)의 사진을 누르면 화면 가득 원본 비율로 보이고, 같은 글의 다음 사진으로 넘긴다(단추 · ← → · 옆으로 밀기).
 * 넓은 화면에서 사진을 작게 나란히 놓게 되면서 크게 볼 길이 필요해졌다. 본문은 글자(HTML)로 그리므로
 * `App` 에 한 번만 두고 문서 전체의 누름을 듣는다 — 일지 · 개요 · 정리 · 미리보기가 모두 같이 갖는다.
 * 링크로 감싼 사진은 링크가 먼저다(건드리지 않는다).
 */
export default function PhotoViewer() {
  const [view, setView] = useState<{ list: Photo[]; at: number } | null>(null);
  const touch = useRef<number | null>(null);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const img = (event.target as HTMLElement | null)?.closest?.(".markdown img") as HTMLImageElement | null;
      if (!img || img.closest("a") || !img.naturalWidth) return;
      // 화면 밖이라 아직 받지 않은 사진(loading=lazy)도 차례에 넣는다 — 못 여는 그림(다 받았는데 크기가 0)만 뺀다
      const all = [...img.closest(".markdown")!.querySelectorAll<HTMLImageElement>("img")].filter((one) => !one.closest("a") && !(one.complete && one.naturalWidth === 0));
      const at = all.indexOf(img);
      if (at < 0) return;
      setView({ list: all.map((one) => { const light = one.currentSrc || one.src; return { light, full: originalPhoto(light), alt: one.alt }; }), at });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // ← → 는 창이 열려 있는 동안 어디에 포커스가 있든 듣는다 (가정용 TODO 98) — 창 안에서만 들으면 창이 뜬 직후(포커스가 들어오기 전)의 키를 놓쳤다
  const open = view !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const by = event.key === "ArrowRight" ? 1 : -1;
      setView((now) => (now && now.list[now.at + by] ? { ...now, at: now.at + by } : now));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // 가정용 TODO 100 — 가벼운 사진을 먼저 띄우고(이미 받아 둔 것이라 바로 뜬다) 원본을 다 받으면 바꾼다
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const wanted = view ? view.list[view.at].full : null;
  useEffect(() => {
    if (!wanted || ready[wanted]) return;
    const probe = new Image();
    let alive = true;
    probe.onload = () => { if (alive) setReady((now) => ({ ...now, [wanted]: true })); };
    probe.src = wanted;
    return () => { alive = false; probe.onload = null; };
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!view) return null;
  const { list, at } = view;
  const photo = list[at];
  const shown = photo.light === photo.full || ready[photo.full] ? photo.full : photo.light;
  const close = () => setView(null);
  const step = (by: number) => setView((now) => (now && now.list[now.at + by] ? { ...now, at: now.at + by } : now));

  return (
    <Modal label="사진 크게 보기" onClose={close} className="photo-viewer" testId="photo-viewer">
      <div className="photo-viewer-bar">
        {list.length > 1 && <span className="photo-count" data-testid="photo-count">{at + 1} / {list.length}</span>}
        <span className="photo-name">{photo.alt}</span>
        <a className="button-like" href={photo.full} target="_blank" rel="noreferrer">원본 열기</a>
        <button type="button" onClick={close}>닫기</button>
      </div>
      {/* 사진 밖(어두운 곳)을 누르면 닫는다 — 창이 화면을 다 덮어 바깥이 따로 없다 */}
      <div className="photo-stage" onClick={close}
        onTouchStart={(event) => { touch.current = event.touches.length === 1 ? event.touches[0].clientX : null; }}
        onTouchEnd={(event) => {
          const from = touch.current;
          touch.current = null;
          if (from === null) return;
          const moved = event.changedTouches[0].clientX - from;
          if (Math.abs(moved) > 50) step(moved < 0 ? 1 : -1);
        }}>
        <img key={photo.full} src={shown} alt={photo.alt} data-full={shown === photo.full ? "1" : undefined} onClick={(event) => event.stopPropagation()} />
        {list.length > 1 && (
          <>
            <button type="button" className="photo-nav prev" aria-label="이전 사진" disabled={at === 0}
              onClick={(event) => { event.stopPropagation(); step(-1); }}><ChevronLeft size={22} aria-hidden /></button>
            <button type="button" className="photo-nav next" aria-label="다음 사진" disabled={at === list.length - 1}
              onClick={(event) => { event.stopPropagation(); step(1); }}><ChevronRight size={22} aria-hidden /></button>
          </>
        )}
      </div>
    </Modal>
  );
}

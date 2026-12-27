/**
 * 본문 사진의 크기 (가정용 TODO 94 · 100).
 *
 * 넓은 화면에서 사진 묶음(`p.photos`)을 줄마다 끝을 맞춰 놓으려면 사진마다 가로세로 비를 알아야 하고(94),
 * 사진이 오기 전에 자리를 잡아 두려면 크기를 미리 알아야 한다(100 — 한 장씩 도착할 때마다 배치가 다시 잡혔다).
 *   · 서버가 첨부 목록에 크기를 실어 준다(`width` · `height`) — 받는 대로 여기 적어 둔다(`seedPhotoSizes`).
 *   · 목록에 없는 사진(직접 넣은 파일 · 바깥 그림)은 그림이 뜨는 순간 재서 적는다.
 * 한 번 안 것은 기억해 두었다가 다시 그릴 때 처음부터 단다 — 그릴 때마다 줄이 흔들리지 않게.
 */
export interface PhotoSize {
  /** 가로 ÷ 세로 */
  ratio: number;
  /** 원본의 가로(px) — 작은 그림을 키워 보이지 않으려고. 그림이 뜬 뒤에 잰 것은 모른다 */
  width?: number;
}

const sizes = new Map<string, PhotoSize>();

/** 같은 사진을 가리키는 주소를 한 꼴로 — `logs/../assets/a b.jpg?v=view` 와 `assets/a%20b.jpg` */
export function photoKey(src: string): string {
  try {
    return decodeURIComponent(new URL(src, "http://local").pathname);
  } catch {
    return src;
  }
}

export function photoSize(src: string): PhotoSize | undefined {
  return sizes.get(photoKey(src));
}

/** 첨부 목록에서 받은 크기를 적어 둔다 — 본문을 그리기 **전에** 불러야 처음부터 자리가 잡힌다 */
export function seedPhotoSizes(files: Array<{ url?: string; width?: number | null; height?: number | null }> | null | undefined): void {
  for (const file of files ?? []) {
    if (!file.url || !file.width || !file.height) continue;
    sizes.set(photoKey(file.url), { ratio: Math.round((file.width / file.height) * 1000) / 1000, width: file.width });
  }
}

export function installPhotoRatios(): void {
  // load 는 위로 올라오지 않는다 — 붙잡는 단계에서 듣는다. 본문은 글자(HTML)로 그리므로 그림마다 듣는 것을 달 수 없다
  document.addEventListener("load", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.naturalWidth || !img.naturalHeight || !img.closest(".markdown")) return;
    const src = img.getAttribute("src");
    if (!src || sizes.has(photoKey(src))) return;   // 서버가 알려 준 크기가 있으면 그것이 맞다(가벼운 사진은 원본보다 작다)
    const ratio = Math.round((img.naturalWidth / img.naturalHeight) * 1000) / 1000;
    sizes.set(photoKey(src), { ratio });
    img.style.setProperty("--ar", String(ratio));
  }, true);
  // 인쇄 — 화면 밖이라 아직 받지 않은 사진(loading=lazy)도 찍히게 지금 받는다
  window.addEventListener("beforeprint", () => {
    for (const img of document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')) img.loading = "eager";
  });
}

/** 가벼운 사진의 주소 → 원본의 주소(크게 보기 · 원본 열기) */
export function originalPhoto(src: string): string {
  return src.replace(/([?&])v=view(&|$)/, (_all, lead: string, tail: string) => (tail ? lead : "")).replace(/[?&]$/, "");
}

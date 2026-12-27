/**
 * 연달아 붙인 사진의 가로세로 비 (가정용 TODO 94).
 *
 * 넓은 화면에서 사진 묶음(`p.photos`)을 줄마다 끝을 맞춰 놓으려면 사진마다 비율을 알아야 한다(자르지 않고 맞춘다).
 * 파일에는 크기가 없으므로 그림이 뜨는 순간 재서 `--ar` 로 달아 준다. 한 번 잰 것은 기억해 두었다가
 * 다시 그릴 때(체크박스를 눌러 본문을 다시 그릴 때 등) 처음부터 달아 — 그릴 때마다 줄이 흔들리지 않게.
 */
const ratios = new Map<string, number>();

export function photoRatio(src: string): number | undefined {
  return ratios.get(src);
}

export function installPhotoRatios(): void {
  // load 는 위로 올라오지 않는다 — 붙잡는 단계에서 듣는다. 본문은 글자(HTML)로 그리므로 그림마다 듣는 것을 달 수 없다
  document.addEventListener("load", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.naturalWidth || !img.naturalHeight || !img.closest(".markdown")) return;
    const ratio = Math.round((img.naturalWidth / img.naturalHeight) * 1000) / 1000;
    const src = img.getAttribute("src");
    if (src) ratios.set(src, ratio);
    img.style.setProperty("--ar", String(ratio));
  }, true);
}

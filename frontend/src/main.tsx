import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { notifyError, reportClientError } from "./notify";
import { applyFontSize } from "./components/FontSizeToggle";
import { installCombo } from "./combo";
import { installNoContactFill } from "./touch";
import { installPhotoRatios } from "./photos";

applyFontSize();  // 442 — 그리기 전에 글자 크기를 정해 깜빡임이 없게
installCombo();   // 459 — 자동완성 목록 칸을 고르기 입력으로(화면 전체 한 번)
installNoContactFill();  // 가정용 TODO 85 — 아이폰 글자판 위의 [자동 완성 연락처]
installPhotoRatios();    // 가정용 TODO 94 — 사진 묶음의 줄 맞춤에 쓸 가로세로 비

// 누구도 받지 않은 실패 (TODO 161 · 166) — 예전에는 콘솔에만 남아 단추가 "아무 일도 안 한" 것처럼 보였다.
// 화면에 알리고, 최근 오류 기록에도 남긴다.
window.addEventListener("unhandledrejection", (event) => {
  const message = (event.reason as Error)?.message || String(event.reason ?? "알 수 없는 오류");
  notifyError(message);
  reportClientError("unhandled", message);
});
window.addEventListener("error", (event) => {
  if (event.message) reportClientError("error", event.message);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

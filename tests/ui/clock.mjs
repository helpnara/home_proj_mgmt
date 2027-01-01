/**
 * 브라우저의 "오늘" 을 시험 서버와 같은 날로 고정한다 (가정용 TODO 121).
 *
 * 휴대폰 · 인터넷 서버 모드 · 깜빡임 · 겹침 시험은 서버만 `MD_MGMT_TODAY=2026-11-09` 로 고정하고 브라우저 시계는 실제 날짜를 썼다.
 * 해가 바뀌자(2027-01-01) 화면이 "올해 = 2027" 을 골라 시험 자료(2026년 일)가 목록에서 사라졌고, 겹침 시험은 텅 빈 화면을 재고 `{}` 를 냈다.
 * 화면 시험(screens.mjs)이 쓰던 방식(TODO 219) 그대로 — 시각은 그날 09:00 에서 실제로 흐른 만큼 흐른다(기다림 · 타이머는 그대로).
 */
export function shiftClock(shift) {
  const Real = Date;
  class Shifted extends Real {
    constructor(...args) {
      if (args.length === 0) super(Real.now() + shift);
      else super(...args);
    }
    static now() {
      return Real.now() + shift;
    }
  }
  globalThis.Date = Shifted;
}

/** 이 브라우저로 여는 모든 창(context)의 시계를 `today`(YYYY-MM-DD) 로 맞춘다 */
export function pinClock(browser, today) {
  const shift = new Date(`${today}T09:00:00`).getTime() - Date.now();
  const open = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await open(...args);
    await context.addInitScript(shiftClock, shift);
    return context;
  };
  return browser;
}

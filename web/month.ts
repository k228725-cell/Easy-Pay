import { h, run } from "./ui";

export const monthTitle = (month: string) => month.split("-").map(Number).join(" 年 ") + " 月";

/** 連按上下月時，只畫最後一次要求的月份 */
let latest = 0;

/** 按下後載入另一個月（或年）。focus 是重畫後要放焦點的元素，用鍵盤才能連續操作。 */
export function openMonth<T>(button: HTMLButtonElement, error: HTMLElement, load: () => Promise<T>, render: (data: T) => void, focus: string) {
  button.onclick = () => {
    const request = ++latest;
    void run(button, error, async () => {
      const data = await load();
      if (request !== latest) return;
      render(data);
      document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
    });
  };
  return button;
}

/** 上一段、標題、下一段。prev、next 是 [按鈕名稱, 要載入的時間] */
export function pager<T>(p: { title: string; prev: [string, string]; next: [string, string] }, error: HTMLElement, load: (time: string) => Promise<T>, render: (data: T) => void) {
  const arrow = (text: string, [label, time]: [string, string]) =>
    openMonth(h("button", { type: "button", ariaLabel: label }, text), error, () => load(time), render, `[aria-label="${label}"]`);
  return h("div", { className: "month" }, arrow("‹", p.prev), h("strong", {}, p.title), arrow("›", p.next));
}

export function monthNav<T>(m: { month: string; prev: string; next: string }, error: HTMLElement, load: (month: string) => Promise<T>, render: (data: T) => void) {
  return pager({ title: monthTitle(m.month), prev: ["上個月", m.prev], next: ["下個月", m.next] }, error, load, render);
}

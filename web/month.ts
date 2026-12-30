import { h, run } from "./ui";

export const monthTitle = (month: string) => month.split("-").map(Number).join(" 年 ") + " 月";

/** 連按上下月時，只畫最後一次要求的月份 */
let latest = 0;

/** 按下後載入另一個月。focus 是重畫後要放焦點的元素，用鍵盤才能連續操作。 */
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

/** 上個月、月份、下個月 */
export function monthNav<T>(m: { month: string; prev: string; next: string }, error: HTMLElement, load: (month: string) => Promise<T>, render: (data: T) => void) {
  const arrow = (label: string, text: string, month: string) =>
    openMonth(h("button", { type: "button", ariaLabel: label }, text), error, () => load(month), render, `[aria-label="${label}"]`);
  return h("div", { className: "month" }, arrow("上個月", "‹", m.prev), h("strong", {}, monthTitle(m.month)), arrow("下個月", "›", m.next));
}

import { dot, type Tag, tagRow } from "./tags";
import { call, errorLine, h, run, show } from "./ui";

interface CalendarEvent {
  id: number; title: string; day: number; when: string; location: string | null; group: string | null;
  headcount: number; capacity: number | null; started: boolean; host: boolean; mine: "going" | "waitlist" | null;
  tags: Tag[];
}
interface Month {
  month: string; today: string; prev: string; next: string; firstWeekday: number; days: number; events: CalendarEvent[];
}

const load = (month: string | null) => call<Month>("GET", `/calendar${month ? `?month=${encodeURIComponent(month)}` : ""}`);

export async function calendarPage(month: string | null, day: number) {
  render(await load(month), day);
}

/** 連按上下月時，只畫最後一次要求的月份 */
let latest = 0;

function render(m: Month, selected = 0) {
  const [year, monthNumber] = m.month.split("-").map(Number) as [number, number];
  const thisMonth = m.today.startsWith(m.month);
  const error = errorLine();
  /** focus 是重畫後要放焦點的元素，用鍵盤才能連續操作 */
  const go = (button: HTMLButtonElement, month: string, focus: string, day = 0) => {
    button.onclick = () => {
      const request = ++latest;
      void run(button, error, async () => {
        const data = await load(month);
        if (request !== latest) return;
        render(data, day);
        document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
      });
    };
    return button;
  };

  // 圖例只列這個月用到的顏色
  const legend = new Map(m.events.flatMap((e) => (e.tags[0] ? [[e.tags[0].name, e.tags[0]] as const] : [])));
  const untagged = m.events.some((e) => !e.tags.length);

  const list = h("div", { className: "list" });
  const cells = Array.from({ length: m.days }, (_, i) => {
    const day = i + 1;
    const events = m.events.filter((e) => e.day === day);
    const cell = h("button", { type: "button", ariaLabel: `${monthNumber} 月 ${day} 日，${events.length ? `${events.length} 場活動` : "沒有活動"}` },
      String(day),
      h("span", { className: "dots" }, ...events.slice(0, 3).map((e) => dot(e.tags[0], e.mine !== null))));
    if (thisMonth && day === Number(m.today.slice(8))) cell.ariaCurrent = "date";
    // 再點一次同一天，就回到整個月
    cell.onclick = () => select(selected === day ? 0 : day);
    return cell;
  });
  cells[0]!.style.gridColumnStart = String(m.firstWeekday + 1);

  const select = (day: number) => {
    selected = day >= 1 && day <= m.days ? day : 0;
    cells.forEach((cell, i) => (cell.ariaPressed = String(i + 1 === selected)));
    const events = m.events.filter((e) => !selected || e.day === selected);
    list.replaceChildren(
      h("h2", { className: "section" }, selected ? `${monthNumber} 月 ${selected} 日` : `${monthNumber} 月的活動　${events.length} 場`),
      ...(events.length ? events.map(card) : [h("p", { className: "muted" }, selected ? "這天沒有活動。" : "這個月沒有活動。")]),
    );
    // 看完活動按上一頁，會回到同一個月、同一天
    history.replaceState(null, "", `?${new URLSearchParams({ p: "calendar", m: m.month, ...(selected && { d: String(selected) }) })}`);
  };
  select(selected);

  show(
    h("h1", {}, "行事曆"),
    h("div", { className: "card" },
      h("div", { className: "month" },
        go(h("button", { type: "button", ariaLabel: "上個月" }, "‹"), m.prev, '[aria-label="上個月"]'),
        h("strong", {}, `${year} 年 ${monthNumber} 月`),
        go(h("button", { type: "button", ariaLabel: "下個月" }, "›"), m.next, '[aria-label="下個月"]')),
      h("div", { className: "days" }, ...[..."日一二三四五六"].map((d) => h("span", { className: "muted small", ariaHidden: "true" }, d)), ...cells),
      h("div", { className: "legend muted small" },
        h("span", {}, dot(undefined), "已報名或候補"),
        h("span", {}, dot(undefined, false), "沒報名")),
      legend.size > 0 && h("div", { className: "legend muted small" },
        ...[...legend.values()].map((t) => h("span", {}, dot(t), t.name)),
        untagged && h("span", {}, dot(undefined), "沒有標籤")),
      !thisMonth && go(h("button", { type: "button" }, "回到今天"), m.today.slice(0, 7), "[aria-current]", Number(m.today.slice(8)))),
    error,
    list,
    h("a", { className: "button", href: "?p=mine" }, "我的活動"),
  );
}

function card(e: CalendarEvent) {
  const status = e.mine === "going" ? "已報名" : e.mine ? "候補中" : e.started ? "沒有參加" : "還沒報名";
  const people = e.capacity === null ? `${e.headcount} 人` : `${e.headcount}/${e.capacity} 人`;
  return h("a", { className: "card", href: `?p=event&e=${e.id}` },
    h("h2", {}, e.title),
    h("p", {}, e.when),
    h("p", { className: "muted" }, [e.location, e.group].filter(Boolean).join("・")),
    h("p", { className: "muted" }, [e.host && "你是主揪", status, people].filter(Boolean).join("・")),
    tagRow(e.tags));
}

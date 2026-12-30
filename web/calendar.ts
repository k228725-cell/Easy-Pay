import { monthNav, openMonth } from "./month";
import { dot, type Tag } from "./tags";
import { signupStamp, ticket } from "./ticket";
import { call, errorLine, h, show } from "./ui";

interface CalendarEvent {
  id: number; title: string; day: number; startsAt: string; location: string | null; group: string | null;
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

function render(m: Month, selected = 0) {
  const monthNumber = Number(m.month.slice(5));
  const thisMonth = m.today.startsWith(m.month);
  const error = errorLine();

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
    cell.classList.toggle("busy", events.length > 0);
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
      monthNav(m, error, load, render),
      h("div", { className: "days" }, ...[..."日一二三四五六"].map((d) => h("span", { className: "muted small", ariaHidden: "true" }, d)), ...cells),
      h("div", { className: "legend muted small" },
        h("span", {}, dot(undefined), "已報名或候補"),
        h("span", {}, dot(undefined, false), "沒報名")),
      legend.size > 0 && h("div", { className: "legend muted small" },
        ...[...legend.values()].map((t) => h("span", {}, dot(t), t.name)),
        untagged && h("span", {}, dot(undefined), "沒有標籤")),
      !thisMonth && openMonth(h("button", { type: "button" }, "回到今天"), error, () => load(m.today.slice(0, 7)),
        (data) => render(data, Number(data.today.slice(8))), "[aria-current]")),
    error,
    list,
  );
}

function card(e: CalendarEvent) {
  const people = e.capacity === null ? `${e.headcount} 人參加` : `${e.headcount}/${e.capacity} 人參加`;
  return ticket(e, `?p=event&e=${e.id}`, {
    past: e.started,
    stamp: signupStamp(e.mine),
    lines: [[e.location, e.group].filter(Boolean).join("　"), people, e.host ? "你是主揪" : null],
  });
}

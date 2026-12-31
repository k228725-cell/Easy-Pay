import { pager } from "./month";
import { tagCard, type TagSummary } from "./report";
import { avatar } from "./ticket";
import { call, errorLine, h, money, show } from "./ui";

interface Year { year: string; thisYear: string; prev: string; next: string }
interface YearReport extends Year {
  joined: number; hosted: number; spent: number; pending: number; tags: TagSummary[];
  months: { month: string; joined: number; spent: number }[];
  groups: { name: string; g: string }[];
}
interface Ranked { name: string; count: number; rank: number; me: boolean }
interface Recap extends Year {
  name: string; count: number; visits: number; mine: number; months: number[];
  biggest: { id: number; title: string; when: string; headcount: number } | null;
  attendees: Ranked[]; hosts: Ranked[]; tags: { tag: TagSummary["tag"]; count: number }[];
}

const query = (params: Record<string, string>) => `?${new URLSearchParams(params)}`;
const line = (label: string, value: string) => h("div", { className: "line" }, h("span", {}, label), h("span", { className: "num" }, value));

const yearPager = <T>(y: Year, error: HTMLElement, load: (year: string) => Promise<T>, render: (data: T) => void) =>
  pager({ title: `${y.year} 年`, prev: ["上一年", y.prev], next: ["下一年", y.next] }, error, load, render);

/** 12 個月的長條。數字直接標在上面，所以不需要座標軸。 */
function monthBars(months: { count: number; label: string; href?: string }[]) {
  const max = Math.max(1, ...months.map((m) => m.count));
  return h("ol", { className: "bars" }, ...months.map((m, i) => {
    const bar = h("span", { className: "bar" });
    bar.style.height = `${(m.count / max) * 96}px`;
    const content = [
      h("span", { className: "plot", ariaHidden: "true" }, h("span", { className: "num" }, m.count ? String(m.count) : ""), bar),
      h("span", { className: "muted", ariaHidden: "true" }, String(i + 1)),
    ];
    return h("li", {}, m.href && m.count
      ? h("a", { href: m.href, title: m.label, ariaLabel: m.label }, ...content)
      : h("div", { title: m.label, role: "img", ariaLabel: m.label }, ...content));
  }));
}

export async function yearPage(year: string | null) {
  const load = (y: string | null) => call<YearReport>("GET", `/report/year${y ? query({ year: y }) : ""}`);
  const render = (r: YearReport) => {
    const error = errorLine();
    history.replaceState(null, "", query({ p: "year", y: r.year }));
    const top = r.months.reduce((a, b) => (b.spent > a.spent ? b : a));
    show(
      h("h1", {}, "我的年報"),
      h("div", { className: "receipt" },
        yearPager(r, error, load, render),
        h("div", { className: "total" }, h("p", { className: "muted" }, "全年花費"), h("strong", {}, money(r.spent))),
        r.pending > 0 && h("p", { className: "muted small" }, `另有記帳中 ${money(r.pending)}，結算後才算進來。`),
        h("div", { className: "sum even" },
          line("參加", `${r.joined} 場`), line("主揪", `${r.hosted} 場`),
          top.spent > 0 && line("花最多的月份", `${Number(top.month.slice(5))} 月　${money(top.spent)}`))),
      error,
      r.joined > 0 && h("div", { className: "card" },
        h("h2", {}, "每個月參加幾場"),
        monthBars(r.months.map((m, i) => ({
          count: m.joined, label: `${i + 1} 月參加 ${m.joined} 場，花費 ${money(m.spent)}`, href: query({ p: "report", m: m.month }),
        }))),
        h("p", { className: "muted small" }, "點月份可以看那個月的月報。")),
      tagCard(r.tags),
      r.joined + r.hosted === 0 && h("p", { className: "muted" }, "這一年沒有你參加或主揪、已經開始的活動。"),
      r.groups.length > 0 && h("h2", { className: "section" }, "群組年度回顧"),
      ...r.groups.map((g) => h("a", { className: "button", href: query({ p: "recap", y: r.year, g: g.g }) }, g.name)),
      h("p", { className: "muted small" }, "年報只有你自己看得到。群組回顧不會顯示任何金額。"),
    );
  };
  render(await load(year));
}

const rankCard = (heading: string, unit: string, list: Ranked[]) => list.length > 0 && h("div", { className: "card" },
  h("h2", {}, heading),
  h("ol", { className: "ranks" }, ...list.map((p) => h("li", { className: "line" },
    h("div", { className: "who" }, h("span", { className: "rank num" }, String(p.rank)), avatar(p.name), h("div", {}, h("strong", {}, p.name), p.me ? "（你）" : null)),
    h("span", { className: "num" }, `${p.count} ${unit}`)))));

export async function recapPage(year: string | null, g: string) {
  const load = (y: string | null) => call<Recap>("GET", `/recap${query({ g, ...(y && { year: y }) })}`);
  const render = (r: Recap) => {
    const error = errorLine();
    history.replaceState(null, "", query({ p: "recap", y: r.year, g }));
    show(
      h("div", {}, h("p", { className: "muted" }, "年度回顧"), h("h1", {}, r.name)),
      h("div", { className: "receipt" },
        yearPager(r, error, load, render),
        h("div", { className: "total" }, h("p", { className: "muted" }, "一起出門"), h("strong", {}, `${r.count} 場`)),
        r.count > 0 && h("div", { className: "sum even" }, line("總共參加", `${r.visits} 人次`), line("你參加了", `${r.mine} 場`))),
      error,
      r.count === 0 && h("p", { className: "muted" }, "這一年還沒有已經開始、有人參加的活動。"),
      r.biggest && h("a", { className: "notice in", href: query({ p: "event", e: String(r.biggest.id) }) },
        h("div", {}, h("p", { className: "muted small" }, "最多人的一場"), h("h2", {}, r.biggest.title), h("p", { className: "muted small" }, r.biggest.when)),
        h("strong", { className: "num" }, `${r.biggest.headcount} 人`)),
      r.count > 0 && h("div", { className: "card" }, h("h2", {}, "每個月辦幾場"),
        monthBars(r.months.map((count, i) => ({ count, label: `${i + 1} 月辦了 ${count} 場` })))),
      rankCard("最常參加", "場", r.attendees),
      rankCard("最常主揪", "場", r.hosts),
      tagCard(r.tags, "最常辦哪一類"),
      r.count > 0 && h("p", { className: "muted small" }, "群組成員都看得到這一頁。只算已經開始、有人參加的活動；開過帳的以帳上名單為準。"),
    );
  };
  render(await load(year));
}

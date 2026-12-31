import { monthNav, openMonth } from "./month";
import { dot, type Tag } from "./tags";
import { stamp, ticket } from "./ticket";
import { call, errorLine, h, money, show } from "./ui";

/** 群組回顧沒有 spent */
export interface TagSummary { tag: Tag | null; count: number; spent?: number }

interface ReportEvent {
  id: number; title: string; startsAt: string; host: boolean; joined: boolean; canBill: boolean;
  bill: "none" | "open" | "settled"; spent: number | null; total: number | null; tags: Tag[];
}
interface Report {
  month: string; today: string; prev: string; next: string;
  joined: number; hosted: number; spent: number; pending: number;
  tags: TagSummary[]; events: ReportEvent[];
}

const load = (month: string | null) => call<Report>("GET", `/report${month ? `?month=${encodeURIComponent(month)}` : ""}`);

export async function reportPage(month: string | null) {
  render(await load(month));
}

function render(r: Report) {
  const error = errorLine();
  const thisMonth = r.today.startsWith(r.month);
  // 看完活動按上一頁，會回到同一個月
  history.replaceState(null, "", `?${new URLSearchParams({ p: "report", m: r.month })}`);

  show(
    h("h1", {}, "我的月報"),
    h("div", { className: "receipt" },
      monthNav(r, error, load, render),
      h("div", { className: "total" }, h("p", { className: "muted" }, "我的花費"), h("strong", {}, money(r.spent))),
      r.pending > 0 && h("p", { className: "muted small" }, `另有記帳中 ${money(r.pending)}，結算後才算進來。`),
      h("div", { className: "sum even" },
        h("div", { className: "line" }, h("span", {}, "參加"), h("span", { className: "num" }, `${r.joined} 場`)),
        h("div", { className: "line" }, h("span", {}, "主揪"), h("span", { className: "num" }, `${r.hosted} 場`))),
      !thisMonth && openMonth(h("button", { type: "button" }, "回到這個月"), error, () => load(r.today.slice(0, 7)), render, '[aria-label="上個月"]')),
    error,
    tagCard(r.tags),
    h("a", { className: "button", href: `?p=year&y=${r.month.slice(0, 4)}` }, `看 ${r.month.slice(0, 4)} 年報`),
    h("h2", { className: "section" }, `活動明細　${r.events.length} 場`),
    h("div", { className: "list" }, ...(r.events.length ? r.events.map(card) : [h("p", { className: "muted" }, "這個月沒有你參加或主揪、已經開始的活動。")])),
    h("p", { className: "muted small" }, "只列出你參加或主揪、已經開始的活動。金額只有你自己看得到。"),
  );
}

/** 各類活動的比例。都沒有標籤就不顯示。 */
export const tagCard = (tags: TagSummary[], heading = "都參加哪一類") => tags.some((t) => t.tag) && h("div", { className: "card" },
  h("h2", {}, heading),
  h("div", { className: "share", ariaHidden: "true" }, ...tags.map((t) => {
    const part = h("span", { className: t.tag ? `c${t.tag.color}` : "" });
    part.style.flexGrow = String(t.count);
    return part;
  })),
  ...tags.map((t) => {
    const name = h("span", { className: "tag" }, dot(t.tag ?? undefined), t.tag?.name ?? "沒有標籤");
    return t.spent === undefined
      ? h("div", { className: "line" }, name, h("span", { className: "num" }, `${t.count} 場`))
      : h("div", { className: "line" },
          h("div", {}, name, h("span", { className: "muted small" }, `　${t.count} 場`)), h("span", { className: "num" }, money(t.spent)));
  }),
  h("p", { className: "muted small" }, "有多個標籤的活動，只算在第一個標籤。"));

function card(e: ReportEvent) {
  return ticket(e, `?p=${e.canBill ? "bill" : "event"}&e=${e.id}`, {
    past: true,
    stamp: e.bill === "settled" ? stamp("已結算", "green") : null,
    lines: [
      e.spent !== null ? h("p", {}, "我的花費 ", h("strong", { className: "num" }, money(e.spent))) : null,
      e.total !== null ? `全場 ${money(e.total)}` : null,
      e.bill === "open" ? "記帳中，金額還會變" : e.bill === "none" ? "還沒拆帳" : null,
      e.host ? (e.joined ? "你是主揪" : "你是主揪，沒有參加") : null,
    ],
  });
}

import { monthNav, openMonth } from "./month";
import { dot, type Tag } from "./tags";
import { stamp, ticket } from "./ticket";
import { call, errorLine, h, money, show } from "./ui";

interface ReportEvent {
  id: number; title: string; startsAt: string; host: boolean; joined: boolean; canBill: boolean;
  bill: "none" | "open" | "settled"; spent: number | null; total: number | null; tags: Tag[];
}
interface Report {
  month: string; today: string; prev: string; next: string;
  joined: number; hosted: number; spent: number; pending: number;
  tags: { tag: Tag | null; count: number; spent: number }[]; events: ReportEvent[];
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
    r.tags.some((t) => t.tag) && h("div", { className: "card" },
      h("h2", {}, "都參加哪一類"),
      h("div", { className: "share", ariaHidden: "true" }, ...r.tags.map((t) => {
        const part = h("span", { className: t.tag ? `c${t.tag.color}` : "" });
        part.style.flexGrow = String(t.count);
        return part;
      })),
      ...r.tags.map((t) => h("div", { className: "line" },
        h("div", {}, h("span", { className: "tag" }, dot(t.tag ?? undefined), t.tag?.name ?? "沒有標籤"), h("span", { className: "muted small" }, `　${t.count} 場`)),
        h("span", { className: "num" }, money(t.spent)))),
      h("p", { className: "muted small" }, "有多個標籤的活動，只算在第一個標籤。")),
    h("h2", { className: "section" }, `活動明細　${r.events.length} 場`),
    h("div", { className: "list" }, ...(r.events.length ? r.events.map(card) : [h("p", { className: "muted" }, "這個月沒有你參加或主揪、已經開始的活動。")])),
    h("p", { className: "muted small" }, "只列出你參加或主揪、已經開始的活動。金額只有你自己看得到。"),
  );
}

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

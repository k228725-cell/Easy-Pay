import { type Bill, loadBills, totals } from "./bill";
import { type PastEvent, startedEvents } from "./events";
import { toTaipeiInput } from "../time";
import type { Tag } from "./tags";

export interface ReportEvent {
  event: PastEvent;
  tags: Tag[];
  host: boolean;
  /** 有沒有到場：開過帳就以帳上名單為準，否則看報名 */
  joined: boolean;
  /** 我的花費；沒開帳或不在帳上是 null */
  spent: number | null;
  /** 全場花費，只有主揪看得到 */
  total: number | null;
}

export interface TagSummary {
  tag: Tag | null;
  count: number;
  spent: number;
}

const myShare = (bill: Bill | undefined, userId: string) => {
  const me = bill?.people.find((p) => p.user_id === userId);
  return me ? totals(bill!).get(me.id)!.owed : null;
};

/** 只算結算過的；記帳中的金額還會變，另外列 */
const settled = (e: ReportEvent) => (e.event.settled_at ? e.spent ?? 0 : 0);

/** 某段時間內，我主揪或參加過、已經開始的活動，以及我自己的花費 */
export async function buildReport(db: D1Database, userId: string, start: number, end: number, now: number) {
  const rows = await startedEvents(db, userId, start, Math.min(end, now + 1));
  const bills = await loadBills(db, rows.filter((e) => e.billed).map((e) => e.id));
  const events = rows.map((event): ReportEvent => {
    const bill = bills.get(event.id);
    const host = event.created_by === userId;
    return {
      event, host,
      tags: JSON.parse(event.tags) as Tag[],
      joined: !!(event.billed ? event.in_bill : event.signed_up),
      spent: myShare(bill, userId),
      total: host && bill ? bill.expenses.reduce((sum, e) => sum + e.amount, 0) : null,
    };
  });

  const joined = events.filter((e) => e.joined);
  const byTag = new Map<string | null, TagSummary>();
  for (const e of joined) {
    // 只算第一個標籤，各類加起來才會等於總數
    const tag = e.tags[0] ?? null;
    const summary = byTag.get(tag?.name ?? null) ?? { tag, count: 0, spent: 0 };
    summary.count++;
    summary.spent += settled(e);
    byTag.set(tag?.name ?? null, summary);
  }
  return {
    events,
    joined: joined.length,
    hosted: events.filter((e) => e.host).length,
    spent: events.reduce((sum, e) => sum + settled(e), 0),
    pending: events.reduce((sum, e) => sum + (e.event.settled_at ? 0 : e.spent ?? 0), 0),
    // 沒有標籤的排最後
    tags: [...byTag.values()].sort((a, b) => Number(!a.tag) - Number(!b.tag) || b.count - a.count || b.spent - a.spent),
  };
}

/** 全年 12 個月，每個月參加幾場、花多少 */
export function byMonth(year: string, events: ReportEvent[]) {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, "0")}`, joined: 0, spent: 0 }));
  for (const e of events) {
    const month = months[Number(toTaipeiInput(e.event.starts_at).slice(5, 7)) - 1]!;
    month.joined += Number(e.joined);
    month.spent += settled(e);
  }
  return months;
}

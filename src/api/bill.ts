import { Hono } from "hono";
import {
  type Bill, candidates, changeBill, createBill, loadBill, markPaid, markReceived, MAX_EXPENSES, MAX_PEOPLE, myDues,
  parseExpense, paymentsToSettle, shareOut, totals, transferStatus,
} from "../domain/bill";
import { type EventRow, getEvent } from "../domain/events";
import { addNotice } from "../domain/notices";
import { MAX_GUESTS } from "../domain/signup";
import { formatTaipei } from "../time";
import { type App, body, type Ctx, fail } from "./http";

/** 拆帳用的 API。掛在 routes.ts 的登入檢查後面。 */
export const bill = new Hono<App>();

const NOT_FOUND = "找不到這筆帳，或你不在名單上。";
const LOCKED = "已經結算鎖定，要先改回記帳中才能修改。";

/** 主揪和帳上的人才看得到。用帳上的名單判斷，所以離開群組後仍看得到自己欠的錢。 */
async function access(c: Ctx) {
  const id = Number(c.req.param("id"));
  const event = Number.isSafeInteger(id) ? await getEvent(c.env.DB, id) : null;
  if (!event || event.status === "cancelled") return null;
  const book = await loadBill(c.env.DB, event.id);
  const isHost = event.created_by === c.get("userId");
  const me = book?.people.find((p) => p.user_id === c.get("userId")) ?? null;
  return isHost || me ? { event, book, isHost, me } : null;
}

/** 主揪看得到整本帳；其他人只拿得到自己的部分，別人的金額不會送到對方手機。 */
async function billJson(c: Ctx, event: EventRow, book: Bill | null) {
  const userId = c.get("userId");
  const now = Date.now();
  const isHost = event.created_by === userId;
  const base = {
    id: event.id, title: event.title, when: formatTaipei(event.starts_at, now), host: event.host, isHost,
    state: !book ? "none" : book.settledAt ? "settled" : "open",
  };
  if (!book) return { ...base, started: event.starts_at <= now, headcount: event.headcount };

  const names = new Map(book.people.map((p) => [p.id, p.name]));
  const sums = totals(book);
  const me = book.people.find((p) => p.user_id === userId);
  const transfers = book.transfers
    .filter((t) => isHost || t.from_id === me?.id || t.to_id === me?.id)
    .map((t) => ({
      id: t.id, from: names.get(t.from_id), to: names.get(t.to_id), amount: t.amount, status: transferStatus(t),
      iPay: t.from_id === me?.id, iReceive: t.to_id === me?.id,
    }));
  const mine = me && {
    guests: me.guests,
    ...sums.get(me.id)!,
    items: book.expenses.flatMap((e) => {
      const amount = shareOut(e, book.people).get(me.id);
      return amount ? [{ title: e.title, amount }] : [];
    }),
    advances: book.expenses.filter((e) => e.payer_id === me.id).map((e) => ({ title: e.title, amount: e.amount })),
  };
  if (!isHost) return { ...base, mine, transfers };
  return {
    ...base, mine, transfers,
    maxGuests: MAX_GUESTS,
    total: book.expenses.reduce((sum, e) => sum + e.amount, 0),
    people: book.people.map((p) => ({ id: p.id, name: p.name, guests: p.guests, ...sums.get(p.id)! })),
    expenses: book.expenses.map((e) => ({ id: e.id, title: e.title, amount: e.amount, payerId: e.payer_id, split: e.split, shares: e.shares })),
    candidates: book.settledAt ? [] : await candidates(c.env.DB, event.id),
  };
}

const respond = async (c: Ctx, event: EventRow) => c.json(await billJson(c, event, await loadBill(c.env.DB, event.id)));

type Editing = { event: EventRow; book: Bill };

/**
 * 主揪改帳的共同流程：確認身分、確認狀態，再寫入。
 * plan 回傳要執行的 SQL，或一句錯誤訊息。
 */
function edit(when: "open" | "settled", plan: (c: Ctx, on: Editing) => Promise<D1PreparedStatement[] | string>, after?: (c: Ctx, on: Editing) => Promise<void>) {
  return async (c: Ctx) => {
    const found = await access(c);
    if (!found) return fail(c, 404, NOT_FOUND);
    if (!found.isHost) return fail(c, 403, "只有主揪可以改帳。");
    const { event, book } = found;
    if (!book) return fail(c, 409, "還沒開始拆帳。");
    if ((book.settledAt ? "settled" : "open") !== when) return fail(c, 409, when === "open" ? LOCKED : "這筆帳還沒結算。");
    const statements = await plan(c, { event, book });
    if (typeof statements === "string") return fail(c, 400, statements);
    if (!(await changeBill(c.env.DB, book, statements))) return fail(c, 409, "帳目剛剛在別的地方改過，請重新打開後再試。");
    await after?.(c, { event, book });
    return respond(c, event);
  };
}

const guestCount = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_GUESTS ? value : null;
const GUESTS_ERROR = `朋友人數請填 0 到 ${MAX_GUESTS}`;

bill.get("/events/:id/bill", async (c) => {
  const found = await access(c);
  return found ? c.json(await billJson(c, found.event, found.book)) : fail(c, 404, NOT_FOUND);
});

bill.post("/events/:id/bill", async (c) => {
  const found = await access(c);
  if (!found) return fail(c, 404, NOT_FOUND);
  if (!found.isHost) return fail(c, 403, "只有主揪可以開始拆帳。");
  const now = Date.now();
  if (found.event.starts_at > now) return fail(c, 409, "活動開始後才能拆帳。");
  await createBill(c.env.DB, found.event.id, now);
  return respond(c, found.event);
});

bill.post("/events/:id/bill/people", edit("open", async (c, { event, book }) => {
  const data = await body(c);
  if (book.people.length >= MAX_PEOPLE) return `名單最多 ${MAX_PEOPLE} 人`;
  const insert = c.env.DB.prepare("INSERT INTO bill_people (event_id, user_id, name) VALUES (?1, ?2, ?3)");
  if (data.key !== undefined) {
    // 只收群組成員；名單上已有的人不會出現在候選裡
    const listed = (await candidates(c.env.DB, event.id)).some((p) => p.key === data.key);
    const user = listed && (await c.env.DB.prepare("SELECT user_id FROM users WHERE rowid = ?1").bind(data.key).first<{ user_id: string }>());
    return user ? [insert.bind(event.id, user.user_id, null)] : "這個人已經在名單上，或不在群組裡";
  }
  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!name || name.length > 20) return "名字請填 1 到 20 個字";
  if (book.people.some((p) => p.name === name)) return "名單上已經有同名的人，請換一個好分辨的名字";
  return [insert.bind(event.id, null, name)];
}));

bill.put("/events/:id/bill/people/:person", edit("open", async (c, { book }) => {
  const person = book.people.find((p) => p.id === Number(c.req.param("person")));
  const guests = guestCount((await body(c)).guests);
  if (!person) return "找不到這個人";
  if (guests === null) return GUESTS_ERROR;
  return [c.env.DB.prepare("UPDATE bill_people SET guests = ?2 WHERE id = ?1").bind(person.id, guests)];
}));

bill.delete("/events/:id/bill/people/:person", edit("open", async (c, { book }) => {
  const person = book.people.find((p) => p.id === Number(c.req.param("person")));
  if (!person) return "找不到這個人";
  const used = book.expenses.find((e) => e.payer_id === person.id || e.shares.some(([id]) => id === person.id));
  if (used) return `「${used.title}」有用到 ${person.name}，請先修改那筆費用`;
  if (book.transfers.some((t) => t.from_id === person.id || t.to_id === person.id)) return `${person.name} 已經有付款紀錄，不能移除`;
  if (book.people.length === 1 && book.expenses.length) return "至少要留一個人分攤";
  return [c.env.DB.prepare("DELETE FROM bill_people WHERE id = ?1").bind(person.id)];
}));

bill.post("/events/:id/bill/expenses", edit("open", async (c, { event, book }) => {
  if (book.expenses.length >= MAX_EXPENSES) return `一場活動最多記 ${MAX_EXPENSES} 筆`;
  const e = parseExpense(await body(c), book.people);
  if (typeof e === "string") return e;
  return [
    c.env.DB.prepare("INSERT INTO expenses (event_id, title, amount, payer_id, split, shares) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
      .bind(event.id, e.title, e.amount, e.payer_id, e.split, JSON.stringify(e.shares)),
  ];
}));

bill.put("/events/:id/bill/expenses/:expense", edit("open", async (c, { book }) => {
  const id = Number(c.req.param("expense"));
  if (!book.expenses.some((e) => e.id === id)) return "找不到這筆費用";
  const e = parseExpense(await body(c), book.people);
  if (typeof e === "string") return e;
  return [
    c.env.DB.prepare("UPDATE expenses SET title = ?2, amount = ?3, payer_id = ?4, split = ?5, shares = ?6 WHERE id = ?1")
      .bind(id, e.title, e.amount, e.payer_id, e.split, JSON.stringify(e.shares)),
  ];
}));

bill.delete("/events/:id/bill/expenses/:expense", edit("open", async (c, { book }) => {
  const id = Number(c.req.param("expense"));
  if (!book.expenses.some((e) => e.id === id)) return "找不到這筆費用";
  return [c.env.DB.prepare("DELETE FROM expenses WHERE id = ?1").bind(id)];
}));

bill.post("/events/:id/bill/settle", edit(
  "open",
  async (c, { event, book }) => {
    if (!book.expenses.length) return "還沒有任何費用，先記一筆再結算";
    return [
      c.env.DB.prepare("UPDATE bills SET settled_at = ?2 WHERE event_id = ?1").bind(event.id, Date.now()),
      ...paymentsToSettle(book).map((p) =>
        c.env.DB.prepare("INSERT INTO transfers (event_id, from_id, to_id, amount) VALUES (?1, ?2, ?3, ?4)").bind(event.id, p.from, p.to, p.amount)),
    ];
  },
  // 群組通知不寫金額，每個人自己打開看
  (c, { event }) => addNotice(c.env.DB, event.group_id, `「${event.title}」結算好了，輸入「我的待繳」看自己要付或要收多少。`, Date.now()),
));

bill.post("/events/:id/bill/reopen", edit(
  "settled",
  async (c, { event }) => [
    c.env.DB.prepare("UPDATE bills SET settled_at = NULL WHERE event_id = ?1").bind(event.id),
    // 還沒付的重新算；付過的留著，下次結算會扣掉
    c.env.DB.prepare("DELETE FROM transfers WHERE event_id = ?1 AND paid_at IS NULL").bind(event.id),
  ],
  (c, { event }) => addNotice(c.env.DB, event.group_id, `「${event.title}」的帳正在修改，還沒付款的人請先等重新結算。`, Date.now()),
));

/** 內容是 { paid: 布林 } 或 { received: 布林 }；主揪可以代替任何人標記 */
bill.put("/events/:id/bill/transfers/:transfer", async (c) => {
  const found = await access(c);
  const transfer = found?.book?.transfers.find((t) => t.id === Number(c.req.param("transfer")));
  if (!found || !transfer) return fail(c, 404, NOT_FOUND);
  const { event, isHost, me } = found;
  const iPay = transfer.from_id === me?.id;
  const iReceive = transfer.to_id === me?.id;
  // 跟自己無關的款項當作不存在
  if (!isHost && !iPay && !iReceive) return fail(c, 404, NOT_FOUND);
  if (!found.book!.settledAt) return fail(c, 409, "主揪正在改帳，請等重新結算後再標記。");
  const { paid, received } = await body(c);
  const now = Date.now();
  if (typeof paid === "boolean") {
    if (!isHost && !iPay) return fail(c, 403, "只有付款的人或主揪可以標記已付款。");
    if (!(await markPaid(c.env.DB, transfer.id, paid, now))) return fail(c, 409, "對方已經確認收款，不能再改。");
  } else if (typeof received === "boolean") {
    if (!isHost && !iReceive) return fail(c, 403, "只有收款的人或主揪可以確認收款。");
    if (!(await markReceived(c.env.DB, transfer.id, received, now))) return fail(c, 409, "主揪正在改帳，請等重新結算後再標記。");
  } else {
    return fail(c, 400, "資料格式不正確");
  }
  return respond(c, event);
});

bill.get("/me/dues", async (c) => {
  const now = Date.now();
  const dues = await myDues(c.env.DB, c.get("userId"));
  return c.json({
    dues: dues.map((d) => ({
      id: d.id, eventId: d.event_id, title: d.title, when: formatTaipei(d.starts_at, now),
      amount: d.amount, other: d.other, iPay: !!d.i_pay, status: transferStatus(d),
    })),
  });
});

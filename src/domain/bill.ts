import { divide, planPayments } from "./split";

export const SPLITS = ["everyone", "equal", "shares", "fixed"] as const;
export type Split = (typeof SPLITS)[number];

export interface Person {
  id: number;
  user_id: string | null;
  name: string;
  guests: number;
}

export interface ExpenseInput {
  title: string;
  amount: number;
  payer_id: number;
  split: Split;
  /** [名單編號, 份數或金額]；equal 的數字固定是 1，everyone 是空的 */
  shares: [number, number][];
}
export type Expense = ExpenseInput & { id: number };

export interface Transfer {
  id: number;
  from_id: number;
  to_id: number;
  amount: number;
  paid_at: number | null;
  received_at: number | null;
}

export interface Bill {
  eventId: number;
  settledAt: number | null;
  version: number;
  people: Person[];
  expenses: Expense[];
  transfers: Transfer[];
}

export const MAX_PEOPLE = 100;
export const MAX_EXPENSES = 100;
export const MAX_AMOUNT = 1_000_000;

/** SQL 片段：帳上的名字。p 是 bill_people、u 是 users 的別名。 */
const personName = (p: string, u: string) => `COALESCE(${p}.name, ${u}.nickname, ${u}.display_name, 'LINE 用戶')`;

export const loadBill = async (db: D1Database, eventId: number) => (await loadBills(db, [eventId])).get(eventId) ?? null;

/** 一次讀多場的帳。每場分開讀會很快用完 D1 單次請求的查詢次數。 */
export async function loadBills(db: D1Database, eventIds: number[]) {
  const loaded = new Map<number, Bill>();
  if (!eventIds.length) return loaded;
  const ids = JSON.stringify(eventIds);
  const wanted = "event_id IN (SELECT value FROM json_each(?1))";
  // 放在同一個 batch，讀到的是同一個時間點的資料
  const [bills, people, expenses, transfers] = await db.batch<any>([
    db.prepare(`SELECT event_id, settled_at, version FROM bills WHERE ${wanted}`).bind(ids),
    db.prepare(
      `SELECT p.event_id, p.id, p.user_id, p.guests, ${personName("p", "u")} AS name
       FROM bill_people p LEFT JOIN users u ON u.user_id = p.user_id WHERE p.${wanted} ORDER BY p.id`,
    ).bind(ids),
    db.prepare(`SELECT event_id, id, title, amount, payer_id, split, shares FROM expenses WHERE ${wanted} ORDER BY id`).bind(ids),
    db.prepare(`SELECT event_id, id, from_id, to_id, amount, paid_at, received_at FROM transfers WHERE ${wanted} ORDER BY id`).bind(ids),
  ]);
  for (const b of bills!.results) {
    loaded.set(b.event_id, { eventId: b.event_id, settledAt: b.settled_at, version: b.version, people: [], expenses: [], transfers: [] });
  }
  for (const p of people!.results) loaded.get(p.event_id)!.people.push(p);
  for (const e of expenses!.results) loaded.get(e.event_id)!.expenses.push({ ...e, shares: JSON.parse(e.shares) });
  for (const t of transfers!.results) loaded.get(t.event_id)!.transfers.push(t);
  return loaded;
}

/** 開帳，並把已確定參加的人帶進名單。已經開過帳就回傳 false，名單不變。 */
export async function createBill(db: D1Database, eventId: number, now: number) {
  try {
    await db.batch([
      db.prepare("INSERT INTO bills (event_id, created_at) VALUES (?1, ?2)").bind(eventId, now),
      db.prepare(
        `INSERT INTO bill_people (event_id, user_id, guests)
         SELECT event_id, user_id, guests FROM signups WHERE event_id = ?1 AND status = 'going' ORDER BY seq`,
      ).bind(eventId),
    ]);
    return true;
  } catch (error) {
    if (String(error).includes("bills.event_id")) return false;
    throw error;
  }
}

/**
 * 改帳。資料在讀取後被別的畫面改過時，version 會變成 NULL 而違反限制，整批一起取消並回傳 false。
 */
export async function changeBill(db: D1Database, bill: Bill, statements: D1PreparedStatement[]) {
  const guard = db
    .prepare("UPDATE bills SET version = CASE WHEN version = ?2 THEN version + 1 END WHERE event_id = ?1")
    .bind(bill.eventId, bill.version);
  try {
    await db.batch([guard, ...statements]);
    return true;
  } catch (error) {
    if (String(error).includes("bills.version")) return false;
    throw error;
  }
}

/** 這筆費用每個人要分攤多少 */
export function shareOut(expense: ExpenseInput, people: Person[]): Map<number, number> {
  if (expense.split === "fixed") return new Map(expense.shares);
  if (expense.split === "shares") return divide(expense.amount, expense.shares);
  const chosen = new Set(expense.shares.map(([id]) => id));
  // 帶朋友的人算好幾份
  return divide(
    expense.amount,
    people.filter((p) => expense.split === "everyone" || chosen.has(p.id)).map((p) => [p.id, 1 + p.guests]),
  );
}

/** 每人先付了多少、該分攤多少 */
export function totals(bill: Bill) {
  const result = new Map(bill.people.map((p) => [p.id, { paid: 0, owed: 0 }]));
  for (const e of bill.expenses) {
    result.get(e.payer_id)!.paid += e.amount;
    for (const [id, amount] of shareOut(e, bill.people)) result.get(id)!.owed += amount;
  }
  return result;
}

/** 結算要新增的轉帳。先前留下的付款紀錄會先扣掉，多付的會變成退款。 */
export function paymentsToSettle(bill: Bill) {
  const net = new Map([...totals(bill)].map(([id, t]) => [id, t.paid - t.owed]));
  for (const t of bill.transfers) {
    net.set(t.from_id, net.get(t.from_id)! + t.amount);
    net.set(t.to_id, net.get(t.to_id)! - t.amount);
  }
  return planPayments(net);
}

/** 檢查費用表單。回傳字串代表錯誤訊息，直接顯示給使用者。 */
export function parseExpense(raw: Record<string, unknown>, people: Person[]): ExpenseInput | string {
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return "請填項目名稱";
  if (title.length > 40) return "項目名稱最多 40 個字";
  const amount = raw.amount === "" ? NaN : Number(raw.amount);
  if (!(Number.isInteger(amount) && amount >= 1 && amount <= MAX_AMOUNT)) return "金額請填整數，1 到 1,000,000 元";
  const known = new Set(people.map((p) => p.id));
  const payer_id = Number(raw.payerId);
  if (!known.has(payer_id)) return "請選擇誰先付";
  const split = SPLITS.find((s) => s === raw.split);
  if (!split) return "請選擇分攤方式";
  if (split === "everyone") return { title, amount, payer_id, split, shares: [] };

  const seen = new Set<number>();
  const shares: [number, number][] = [];
  for (const item of Array.isArray(raw.shares) ? raw.shares : []) {
    const [id, value] = Array.isArray(item) ? item : [];
    if (!known.has(id) || seen.has(id)) return "分攤名單不正確，請重新整理後再試";
    seen.add(id);
    const max = split === "shares" ? 99 : MAX_AMOUNT;
    if (split !== "equal" && !(Number.isInteger(value) && value >= 1 && value <= max)) {
      return split === "shares" ? "份數請填 1 到 99 的整數" : "指定金額請填整數";
    }
    shares.push([id, split === "equal" ? 1 : value]);
  }
  if (!shares.length) return "請至少選一個人分攤";
  if (split === "fixed") {
    const diff = amount - shares.reduce((sum, [, value]) => sum + value, 0);
    if (diff) return diff > 0 ? `指定金額還少 ${diff.toLocaleString("en-US")} 元` : `指定金額多了 ${(-diff).toLocaleString("en-US")} 元`;
  }
  // 照名單順序存，除不盡時多分 1 元的人才會固定
  return { title, amount, payer_id, split, shares: shares.sort((a, b) => a[0] - b[0]) };
}

export const transferStatus = (t: Pick<Transfer, "paid_at" | "received_at">) =>
  t.received_at ? "received" : t.paid_at ? "paid" : "unpaid";

const WHEN_SETTLED = "EXISTS (SELECT 1 FROM bills b WHERE b.event_id = transfers.event_id AND b.settled_at IS NOT NULL)";

/** 付款人標記或收回「已付款」；對方確認收到後就不能收回 */
export async function markPaid(db: D1Database, id: number, paid: boolean, now: number) {
  const { meta } = await db
    .prepare(
      `UPDATE transfers SET paid_at = CASE WHEN ?2 THEN COALESCE(paid_at, ?3) END
       WHERE id = ?1 AND received_at IS NULL AND ${WHEN_SETTLED}`,
    )
    .bind(id, paid ? 1 : 0, now)
    .run();
  return meta.changes > 0;
}

/** 收款人確認或收回「已收款」；確認收到就等於對方付了 */
export async function markReceived(db: D1Database, id: number, received: boolean, now: number) {
  const { meta } = await db
    .prepare(
      `UPDATE transfers SET received_at = CASE WHEN ?2 THEN COALESCE(received_at, ?3) END,
         paid_at = CASE WHEN ?2 THEN COALESCE(paid_at, ?3) ELSE paid_at END
       WHERE id = ?1 AND ${WHEN_SETTLED}`,
    )
    .bind(id, received ? 1 : 0, now)
    .run();
  return meta.changes > 0;
}

export interface Candidate {
  key: number;
  name: string;
}

/** 可以加進名單的群組成員。key 是 users 的列號，不對外提供 LINE userId。 */
export async function candidates(db: D1Database, eventId: number): Promise<Candidate[]> {
  const { results } = await db
    .prepare(
      `SELECT u.rowid AS key, COALESCE(u.nickname, u.display_name, 'LINE 用戶') AS name
       FROM events e JOIN group_members m ON m.group_id = e.group_id JOIN users u ON u.user_id = m.user_id
       WHERE e.id = ?1 AND NOT EXISTS (SELECT 1 FROM bill_people p WHERE p.event_id = e.id AND p.user_id = u.user_id)
       ORDER BY name`,
    )
    .bind(eventId)
    .all<Candidate>();
  return results;
}

export interface Due {
  id: number;
  event_id: number;
  title: string;
  starts_at: number;
  amount: number;
  paid_at: number | null;
  received_at: number | null;
  /** 1 = 我要付，0 = 我要收 */
  i_pay: number;
  other: string;
}

/** 我還沒結清的款項。用帳上的名單查，離開群組也看得到。 */
export async function myDues(db: D1Database, userId: string): Promise<Due[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.event_id, e.title, e.starts_at, t.amount, t.paid_at, t.received_at,
         f.user_id IS ?1 AS i_pay,
         CASE WHEN f.user_id IS ?1 THEN ${personName("r", "ru")} ELSE ${personName("f", "fu")} END AS other
       FROM transfers t
       JOIN bills b ON b.event_id = t.event_id AND b.settled_at IS NOT NULL
       JOIN events e ON e.id = t.event_id
       JOIN bill_people f ON f.id = t.from_id LEFT JOIN users fu ON fu.user_id = f.user_id
       JOIN bill_people r ON r.id = t.to_id LEFT JOIN users ru ON ru.user_id = r.user_id
       WHERE t.received_at IS NULL AND (f.user_id = ?1 OR r.user_id = ?1)
       ORDER BY e.starts_at, t.id`,
    )
    .bind(userId)
    .all<Due>();
  return results;
}

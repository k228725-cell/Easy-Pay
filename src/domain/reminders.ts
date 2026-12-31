import type { EventRow } from "./events";
import { eventsByIds } from "./events";

const DAY = 86_400_000;
const OFFSET = 8 * 60 * 60 * 1000;

/** SQL 片段：活動在台北時間的哪一天 */
const EVENT_DAY = `((starts_at + ${OFFSET}) / ${DAY})`;
/** SQL 片段：活動前一天中午，從這時候開始可以提醒 */
const OPENS_AT = `(${EVENT_DAY} * ${DAY} - ${OFFSET + DAY / 2})`;
/**
 * SQL 片段：該提醒而還沒提醒的活動。?1 是現在時間。
 * 前一天中午以後才開的團，大家剛看過，不再提醒；沒有人報名的也不提醒。
 */
const DUE = `status = 'open' AND starts_at > ?1 AND starts_at < ?1 + ${2 * DAY}
  AND ${OPENS_AT} <= ?1 AND created_at < ${OPENS_AT} AND reminded_day IS NOT ${EVENT_DAY}
  AND EXISTS (SELECT 1 FROM signups s WHERE s.event_id = events.id AND s.status = 'going')`;

/** 取出該提醒的活動並標為已提醒。單一 SQL 完成，回覆和推播同時進行也不會重複提醒。 */
export async function claimReminders(db: D1Database, groupId: string, now: number): Promise<EventRow[]> {
  const { results } = await db
    .prepare(
      `UPDATE events SET reminded_day = ${EVENT_DAY} WHERE id IN (
         SELECT id FROM events WHERE group_id = ?2 AND ${DUE} ORDER BY starts_at, id LIMIT 10) RETURNING id`,
    )
    .bind(now, groupId)
    .all<{ id: number }>();
  return results.length ? eventsByIds(db, results.map((r) => r.id)) : [];
}

/** 沒送成功時放回去，等下一次機會 */
export async function releaseReminders(db: D1Database, events: EventRow[]) {
  if (!events.length) return;
  await db
    .prepare("UPDATE events SET reminded_day = NULL WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(events.map((e) => e.id)))
    .run();
}

/** 結算後第幾天提醒還沒付的款項；過了 DUES_STOP 天就不再提醒 */
const DUES_FIRST = 3;
const DUES_AGAIN = 10;
const DUES_STOP = 14;

/** SQL 片段：結算後第 n 天的中午（台北） */
const duesNoon = (n: number) => `(((b.settled_at + ${OFFSET}) / ${DAY} + ${n}) * ${DAY} - ${OFFSET - DAY / 2})`;
/** SQL 片段：付款人還沒標記已付款的款項 */
const UNPAID = "FROM transfers t WHERE t.event_id = b.event_id AND t.paid_at IS NULL";
/** SQL 片段：該提醒待繳的帳，b 是 bills 的別名。?1 是現在時間。 */
const DUES_DUE = `b.settled_at > ?1 - ${DUES_STOP * DAY} AND ${duesNoon(DUES_FIRST)} <= ?1
  AND (b.dues_reminded_at IS NULL OR b.dues_reminded_at <
    CASE WHEN ${duesNoon(DUES_AGAIN)} <= ?1 THEN ${duesNoon(DUES_AGAIN)} ELSE ${duesNoon(DUES_FIRST)} END)
  AND EXISTS (SELECT 1 ${UNPAID})`;

export interface UnpaidBill {
  event_id: number;
  title: string;
  settled_at: number;
  /** 還有幾筆沒付 */
  unpaid: number;
}

/** 取出該提醒待繳的帳並標為已提醒。和 claimReminders 一樣用單一 SQL，不會重複提醒。 */
export async function claimDues(db: D1Database, groupId: string, now: number): Promise<UnpaidBill[]> {
  const { results } = await db
    .prepare(
      `UPDATE bills AS b SET dues_reminded_at = ?1 WHERE b.event_id IN (
         SELECT b.event_id FROM bills b CROSS JOIN events e ON e.id = b.event_id
         WHERE e.group_id = ?2 AND ${DUES_DUE} ORDER BY b.settled_at, b.event_id LIMIT 10)
       RETURNING event_id, settled_at, (SELECT title FROM events e WHERE e.id = event_id) AS title,
         (SELECT COUNT(*) FROM transfers t WHERE t.event_id = bills.event_id AND t.paid_at IS NULL) AS unpaid`,
    )
    .bind(now, groupId)
    .all<UnpaidBill>();
  return results.sort((a, b) => a.settled_at - b.settled_at || a.event_id - b.event_id);
}

/** 沒送成功時放回去。取出時一定是該提醒的，所以清空就會再提醒。 */
export async function releaseDues(db: D1Database, bills: UnpaidBill[]) {
  if (!bills.length) return;
  await db
    .prepare("UPDATE bills SET dues_reminded_at = NULL WHERE event_id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(bills.map((b) => b.event_id)))
    .run();
}

/** 有活動或待繳該提醒的群組。隨機排序，少數群組一直失敗也不會擋住其他群組。 */
export async function groupsToRemind(db: D1Database, now: number, limit: number) {
  const { results } = await db
    .prepare(
      `SELECT group_id FROM chat_groups WHERE active = 1
         AND (group_id IN (SELECT group_id FROM events WHERE ${DUE})
           OR group_id IN (SELECT e.group_id FROM bills b CROSS JOIN events e ON e.id = b.event_id WHERE ${DUES_DUE}))
       ORDER BY RANDOM() LIMIT ?2`,
    )
    .bind(now, limit)
    .all<{ group_id: string }>();
  return results.map((r) => r.group_id);
}

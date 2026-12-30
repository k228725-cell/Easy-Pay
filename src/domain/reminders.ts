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

/** 有活動該提醒的群組。隨機排序，少數群組一直失敗也不會擋住其他群組。 */
export async function groupsToRemind(db: D1Database, now: number, limit: number) {
  const { results } = await db
    .prepare(
      `SELECT group_id FROM chat_groups WHERE active = 1
         AND group_id IN (SELECT group_id FROM events WHERE ${DUE}) ORDER BY RANDOM() LIMIT ?2`,
    )
    .bind(now, limit)
    .all<{ group_id: string }>();
  return results.map((r) => r.group_id);
}

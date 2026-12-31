import { parseTaipei } from "../time";
import { NAME_SQL } from "./people";
import { addTags, parseTags, setTags, TAGS_SQL } from "./tags";

export interface EventRow {
  id: number;
  group_id: string;
  created_by: string;
  title: string;
  starts_at: number;
  location: string | null;
  capacity: number | null;
  fee: number | null;
  note: string | null;
  status: "open" | "cancelled";
  /** 已確定參加的總人數，含帶來的朋友 */
  headcount: number;
  waiting: number;
  host: string;
  /** JSON 字串，內容是 Tag[] */
  tags: string;
}

export interface EventInput {
  title: string;
  startsAt: number;
  location: string | null;
  capacity: number | null;
  fee: number | null;
  note: string | null;
  /** null = 不更動 */
  tags: string[] | null;
}

const SELECT_EVENT = `
  SELECT e.id, e.group_id, e.created_by, e.title, e.starts_at, e.location, e.capacity, e.fee, e.note, e.status,
    (SELECT COALESCE(SUM(1 + guests), 0) FROM signups WHERE event_id = e.id AND status = 'going') AS headcount,
    (SELECT COALESCE(SUM(1 + guests), 0) FROM signups WHERE event_id = e.id AND status = 'waitlist') AS waiting,
    ${NAME_SQL} AS host, ${TAGS_SQL} AS tags
  FROM events e JOIN users u ON u.user_id = e.created_by`;

export async function getEvent(db: D1Database, id: number) {
  return db.prepare(`${SELECT_EVENT} WHERE e.id = ?1`).bind(id).first<EventRow>();
}

export async function eventsByIds(db: D1Database, ids: number[]) {
  const { results } = await db
    .prepare(`${SELECT_EVENT} WHERE e.id IN (SELECT value FROM json_each(?1)) ORDER BY e.starts_at, e.id`)
    .bind(JSON.stringify(ids))
    .all<EventRow>();
  return results;
}

export async function upcomingEvents(db: D1Database, groupId: string, now: number, limit = 10) {
  const { results } = await db
    .prepare(`${SELECT_EVENT} WHERE e.group_id = ?1 AND e.status = 'open' AND e.starts_at > ?2 ORDER BY e.starts_at, e.id LIMIT ?3`)
    .bind(groupId, now, limit)
    .all<EventRow>();
  return results;
}

export type MyEvent = EventRow & { my_status: "going" | "waitlist"; my_guests: number; group_name: string | null };

/** 我報名的、還沒開始的活動；已離開的群組不列出 */
export async function myUpcomingEvents(db: D1Database, userId: string, now: number, limit = 20) {
  const { results } = await db
    .prepare(
      `SELECT x.*, s.status AS my_status, s.guests AS my_guests, g.name AS group_name
       FROM (${SELECT_EVENT}) x
       JOIN signups s ON s.event_id = x.id AND s.user_id = ?1 AND s.status <> 'cancelled'
       JOIN chat_groups g ON g.group_id = x.group_id AND g.active = 1
       JOIN group_members m ON m.group_id = x.group_id AND m.user_id = ?1
       WHERE x.status = 'open' AND x.starts_at > ?2 ORDER BY x.starts_at, x.id LIMIT ?3`,
    )
    .bind(userId, now, limit)
    .all<MyEvent>();
  return results;
}

export type CalendarEvent = EventRow & { my_status: "going" | "waitlist" | null; group_name: string | null };

/** 我在的所有群組，這段時間內的活動，不管有沒有報名 */
export async function calendarEvents(db: D1Database, userId: string, start: number, end: number) {
  const { results } = await db
    .prepare(
      `SELECT x.*, s.status AS my_status, g.name AS group_name
       FROM (${SELECT_EVENT}
         WHERE e.status = 'open' AND e.starts_at >= ?2 AND e.starts_at < ?3
           AND e.group_id IN (SELECT group_id FROM group_members WHERE user_id = ?1)) x
       JOIN chat_groups g ON g.group_id = x.group_id AND g.active = 1
       LEFT JOIN signups s ON s.event_id = x.id AND s.user_id = ?1 AND s.status <> 'cancelled'
       ORDER BY x.starts_at, x.id`,
    )
    .bind(userId, start, end)
    .all<CalendarEvent>();
  return results;
}

export type PastEvent = EventRow & { billed: number; settled_at: number | null; in_bill: number; signed_up: number };

const PAST_WINDOW = 90 * 24 * 60 * 60 * 1000;

/** 最近 90 天結束的活動 */
export const myPastEvents = (db: D1Database, userId: string, now: number) =>
  startedEvents(db, userId, now - PAST_WINDOW, now + 1, 20);

/** 這段時間內我主揪或參加過的活動，不含 to；新的在前。上了帳的離開群組也看得到。 */
export async function startedEvents(db: D1Database, userId: string, from: number, to: number, limit = -1) {
  const { results } = await db
    .prepare(
      `SELECT y.* FROM (
         SELECT x.*, b.event_id IS NOT NULL AS billed, b.settled_at,
           EXISTS (SELECT 1 FROM bill_people p WHERE p.event_id = x.id AND p.user_id = ?1) AS in_bill,
           EXISTS (SELECT 1 FROM signups s WHERE s.event_id = x.id AND s.user_id = ?1 AND s.status = 'going') AS signed_up
         FROM (${SELECT_EVENT}) x LEFT JOIN bills b ON b.event_id = x.id
         WHERE x.status = 'open' AND x.starts_at >= ?2 AND x.starts_at < ?3) y
       WHERE y.created_by = ?1 OR y.in_bill OR (y.signed_up
         AND EXISTS (SELECT 1 FROM group_members m JOIN chat_groups g USING (group_id)
                     WHERE m.group_id = y.group_id AND m.user_id = ?1 AND g.active = 1))
       ORDER BY y.starts_at DESC, y.id DESC LIMIT ?4`,
    )
    .bind(userId, from, to, limit)
    .all<PastEvent>();
  return results;
}

/** 檢查表單內容。回傳字串代表錯誤訊息，直接顯示給使用者。 */
export function parseEventInput(raw: unknown): EventInput | string {
  if (typeof raw !== "object" || raw === null) return "資料格式不正確";
  const r = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const number = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

  const title = text(r.title);
  if (!title) return "請填活動名稱";
  if (title.length > 40) return "活動名稱最多 40 個字";
  const startsAt = parseTaipei(text(r.startsAt));
  if (startsAt === null) return "請選擇日期和時間";
  const location = text(r.location);
  if (location.length > 100) return "地點最多 100 個字";
  const note = text(r.note);
  if (note.length > 500) return "備註最多 500 個字";
  const capacity = number(r.capacity);
  if (capacity !== null && !(Number.isInteger(capacity) && capacity >= 1 && capacity <= 999)) return "人數上限請填 1 到 999";
  const fee = number(r.fee);
  if (fee !== null && !(Number.isInteger(fee) && fee >= 0 && fee <= 1_000_000)) return "費用請填整數，最多 1,000,000 元";
  const tags = parseTags(r.tags);
  if (typeof tags === "string") return tags;
  return { title, startsAt, location: location || null, capacity, fee, note: note || null, tags };
}

export async function createEvent(db: D1Database, groupId: string, userId: string, input: EventInput, now: number) {
  const tags = input.tags ?? [];
  const results = await db.batch<{ id: number }>([
    db
      .prepare(
        `INSERT INTO events (group_id, created_by, title, starts_at, location, capacity, fee, note, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id`,
      )
      .bind(groupId, userId, input.title, input.startsAt, input.location, input.capacity, input.fee, input.note, now),
    addTags(db, tags),
    // 同一個 batch 內不會有別人插隊，最大的編號就是剛建立的活動
    db
      .prepare(
        `INSERT INTO event_tags (event_id, tag_id, position)
         SELECT (SELECT MAX(id) FROM events), t.id, j.key FROM json_each(?1) j JOIN tags t ON t.name = j.value`,
      )
      .bind(JSON.stringify(tags)),
  ]);
  return results[0]!.results[0]!.id;
}

/** 新的人數上限若低於已報名人數就不更新，回傳 false */
export async function updateEvent(db: D1Database, id: number, input: EventInput) {
  const { meta } = await db
    .prepare(
      `UPDATE events SET title = ?2, starts_at = ?3, location = ?4, capacity = ?5, fee = ?6, note = ?7
       WHERE id = ?1 AND status = 'open' AND (?5 IS NULL OR ?5 >=
         (SELECT COALESCE(SUM(1 + guests), 0) FROM signups WHERE event_id = ?1 AND status = 'going'))`,
    )
    .bind(id, input.title, input.startsAt, input.location, input.capacity, input.fee, input.note)
    .run();
  if (!meta.changes) return false;
  if (input.tags) await setTags(db, id, input.tags);
  return true;
}

/** 已經開帳的活動不能取消，不然帳會跟著不見 */
export async function cancelEvent(db: D1Database, id: number) {
  const { meta } = await db
    .prepare("UPDATE events SET status = 'cancelled' WHERE id = ?1 AND status = 'open' AND NOT EXISTS (SELECT 1 FROM bills WHERE event_id = ?1)")
    .bind(id)
    .run();
  return meta.changes > 0;
}

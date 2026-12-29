import { NAME_SQL } from "./people";

export const MAX_GUESTS = 10;

export interface Attendee {
  user_id: string;
  name: string;
  guests: number;
  status: "going" | "waitlist";
}

export type SignupResult =
  | { ok: true; status: "going" | "waitlist"; guests: number; promoted: Attendee[] }
  /** closed：已開始或已取消；full：已報名的人想多帶朋友但位子不夠 */
  | { ok: false; reason: "closed" | "full" };

/** SQL 片段：除了 ?2 這個人以外，已確定參加的人數 */
const OTHERS_GOING = `(SELECT COALESCE(SUM(1 + s.guests), 0) FROM signups s
  WHERE s.event_id = e.id AND s.status = 'going' AND s.user_id <> ?2)`;

/**
 * 報名，或修改帶朋友的人數。
 * 名額判斷和寫入在同一句 SQL，很多人同時按也不會超收。
 */
export async function signUp(db: D1Database, eventId: number, userId: string, guests: number, now: number): Promise<SignupResult> {
  const row = await db
    .prepare(
      `INSERT INTO signups (event_id, user_id, guests, status, seq)
       SELECT e.id, ?2, ?3,
         CASE WHEN e.capacity IS NULL OR ${OTHERS_GOING} + 1 + ?3 <= e.capacity THEN 'going' ELSE 'waitlist' END,
         (SELECT COALESCE(MAX(seq), 0) + 1 FROM signups WHERE event_id = e.id)
       FROM events e WHERE e.id = ?1 AND e.status = 'open' AND e.starts_at > ?4
       ON CONFLICT (event_id, user_id) DO UPDATE SET
         guests = excluded.guests,
         status = excluded.status,
         seq = CASE WHEN signups.status = 'cancelled' THEN excluded.seq ELSE signups.seq END
       -- 已經有位子的人多帶朋友而超額時，保留原本的位子，不把他踢去候補
       WHERE NOT (signups.status = 'going' AND excluded.status = 'waitlist')
       RETURNING status`,
    )
    .bind(eventId, userId, guests, now)
    .first<{ status: "going" | "waitlist" }>();
  if (!row) {
    const open = await db
      .prepare("SELECT 1 FROM events WHERE id = ?1 AND status = 'open' AND starts_at > ?2")
      .bind(eventId, now)
      .first();
    return { ok: false, reason: open ? "full" : "closed" };
  }
  // 少帶朋友會空出位子
  return { ok: true, status: row.status, guests, promoted: await promoteWaitlist(db, eventId, now) };
}

/** 回傳 null 代表本來就沒報名，或活動已開始／取消 */
export async function withdraw(db: D1Database, eventId: number, userId: string, now: number): Promise<Attendee[] | null> {
  const { meta } = await db
    .prepare(
      `UPDATE signups SET status = 'cancelled', guests = 0
       WHERE event_id = ?1 AND user_id = ?2 AND status <> 'cancelled'
         AND EXISTS (SELECT 1 FROM events WHERE id = ?1 AND status = 'open' AND starts_at > ?3)`,
    )
    .bind(eventId, userId, now)
    .run();
  return meta.changes ? promoteWaitlist(db, eventId, now) : null;
}

/** 依候補順序遞補。整組人（含朋友）坐得下才補，坐不下就先看下一位。 */
export async function promoteWaitlist(db: D1Database, eventId: number, now: number): Promise<Attendee[]> {
  const promoted: Attendee[] = [];
  for (;;) {
    const row = await db
      .prepare(
        `UPDATE signups SET status = 'going' WHERE id = (
           SELECT w.id FROM signups w JOIN events e ON e.id = w.event_id
           WHERE w.event_id = ?1 AND w.status = 'waitlist' AND e.status = 'open' AND e.starts_at > ?2
             AND (e.capacity IS NULL OR (SELECT COALESCE(SUM(1 + s.guests), 0) FROM signups s
                  WHERE s.event_id = e.id AND s.status = 'going') + 1 + w.guests <= e.capacity)
           ORDER BY w.seq LIMIT 1)
         RETURNING user_id, guests, status,
           (SELECT ${NAME_SQL} FROM users u WHERE u.user_id = signups.user_id) AS name`,
      )
      .bind(eventId, now)
      .first<Attendee>();
    if (!row) return promoted;
    promoted.push(row);
  }
}

export async function getSignup(db: D1Database, eventId: number, userId: string) {
  return db
    .prepare("SELECT guests, status FROM signups WHERE event_id = ?1 AND user_id = ?2 AND status <> 'cancelled'")
    .bind(eventId, userId)
    .first<{ guests: number; status: "going" | "waitlist" }>();
}

export async function attendees(db: D1Database, eventId: number): Promise<Attendee[]> {
  const { results } = await db
    .prepare(
      `SELECT s.user_id, s.guests, s.status, ${NAME_SQL} AS name FROM signups s JOIN users u USING (user_id)
       WHERE s.event_id = ?1 AND s.status <> 'cancelled' ORDER BY s.status, s.seq`,
    )
    .bind(eventId)
    .all<Attendee>();
  return results;
}

import { NAME_SQL } from "./people";
import { type Tag, TAGS_SQL } from "./tags";

export interface Ranked {
  name: string;
  count: number;
  /** 名次；次數相同就同名次 */
  rank: number;
  me: boolean;
}

/** 列到第 5 名；同名次的人很多時最多 10 人 */
function ranking(people: { user_id: string; name: string }[], userId: string): Ranked[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const p of people) {
    const entry = counts.get(p.user_id) ?? { name: p.name, count: 0 };
    entry.count++;
    counts.set(p.user_id, entry);
  }
  const sorted = [...counts].sort(([, a], [, b]) => b.count - a.count);
  return sorted
    .map(([id, p]) => ({ ...p, rank: 1 + sorted.findIndex(([, other]) => other.count === p.count), me: id === userId }))
    .filter((p) => p.rank <= 5)
    .slice(0, 10);
}

/**
 * 群組在某段時間內已經開始、有人參加的活動。全群組都看得到，所以不含任何金額。
 * 有沒有到場的算法和月報一樣：開過帳就以帳上名單為準，否則看報名。
 */
export async function buildRecap(db: D1Database, groupId: string, userId: string, start: number, end: number, now: number) {
  const held = "e.group_id = ?1 AND e.status = 'open' AND e.starts_at >= ?2 AND e.starts_at < ?3";
  const bind = [groupId, start, Math.min(end, now + 1)];
  const [eventRows, attendRows] = await db.batch<any>([
    db.prepare(
      `SELECT e.id, e.title, e.starts_at, e.created_by, ${NAME_SQL} AS host, ${TAGS_SQL} AS tags
       FROM events e JOIN users u ON u.user_id = e.created_by WHERE ${held} ORDER BY e.starts_at, e.id`,
    ).bind(...bind),
    db.prepare(
      `SELECT a.event_id, a.user_id, a.guests, ${NAME_SQL} AS name FROM (
         SELECT p.event_id, p.user_id, p.guests FROM bill_people p JOIN events e ON e.id = p.event_id WHERE ${held}
         UNION ALL
         SELECT s.event_id, s.user_id, s.guests FROM signups s JOIN events e ON e.id = s.event_id
         WHERE ${held} AND s.status = 'going' AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.event_id = e.id)
       ) a LEFT JOIN users u ON u.user_id = a.user_id ORDER BY a.event_id`,
    ).bind(...bind),
  ]);
  const attendance = attendRows!.results as { event_id: number; user_id: string | null; guests: number; name: string }[];
  const heads = new Map<number, number>();
  for (const a of attendance) heads.set(a.event_id, (heads.get(a.event_id) ?? 0) + 1 + a.guests);

  const events = (eventRows!.results as { id: number; title: string; starts_at: number; created_by: string; host: string; tags: string }[])
    .filter((e) => heads.has(e.id));
  const tags = new Map<string | null, { tag: Tag | null; count: number }>();
  for (const e of events) {
    const tag = (JSON.parse(e.tags) as Tag[])[0] ?? null;
    const entry = tags.get(tag?.name ?? null) ?? { tag, count: 0 };
    entry.count++;
    tags.set(tag?.name ?? null, entry);
  }
  // 沒有用 LINE 的人不知道是不是同一個，不列入排名
  const members = attendance.flatMap((a) => (a.user_id ? [{ user_id: a.user_id, name: a.name }] : []));
  const biggest = events.reduce<(typeof events)[number] | null>((top, e) => (!top || heads.get(e.id)! > heads.get(top.id)! ? e : top), null);
  return {
    startsAt: events.map((e) => e.starts_at),
    count: events.length,
    visits: [...heads.values()].reduce((sum, n) => sum + n, 0),
    mine: members.filter((m) => m.user_id === userId).length,
    biggest: biggest && { id: biggest.id, title: biggest.title, starts_at: biggest.starts_at, headcount: heads.get(biggest.id)! },
    attendees: ranking(members, userId),
    hosts: ranking(events.map((e) => ({ user_id: e.created_by, name: e.host })), userId),
    tags: [...tags.values()].sort((a, b) => Number(!a.tag) - Number(!b.tag) || b.count - a.count),
  };
}

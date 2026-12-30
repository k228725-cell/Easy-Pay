export interface Tag {
  name: string;
  /** 0 到 7，對應網頁上的顏色 */
  color: number;
}

export const MAX_TAGS = 3;
const COLORS = 8;

/** SQL 片段：活動的標籤，JSON 字串。e 是 events 的別名。 */
export const TAGS_SQL = `(SELECT json_group_array(json_object('name', name, 'color', (id - 1) % ${COLORS})) FROM (
  SELECT t.id, t.name FROM event_tags et JOIN tags t ON t.id = et.tag_id WHERE et.event_id = e.id ORDER BY et.position))`;

/** 檢查標籤。回傳字串代表錯誤訊息；null 代表沒有送這個欄位，原本的標籤不變。 */
export function parseTags(raw: unknown): string[] | string | null {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) return "標籤格式不正確";
  const tags = new Map<string, string>();
  for (const value of raw as string[]) {
    const name = value.normalize("NFKC").replace(/^[#\s]+/, "").trim().replace(/\s+/g, " ");
    if (name.length > 10) return "標籤最多 10 個字";
    if (name && !tags.has(name.toLowerCase())) tags.set(name.toLowerCase(), name);
  }
  return tags.size > MAX_TAGS ? `一場活動最多 ${MAX_TAGS} 個標籤` : [...tags.values()];
}

export const addTags = (db: D1Database, tags: string[]) =>
  db.prepare("INSERT OR IGNORE INTO tags (name) SELECT value FROM json_each(?1) ORDER BY key").bind(JSON.stringify(tags));

export async function setTags(db: D1Database, eventId: number, tags: string[]) {
  await db.batch([
    addTags(db, tags),
    db.prepare("DELETE FROM event_tags WHERE event_id = ?1").bind(eventId),
    db.prepare("INSERT INTO event_tags (event_id, tag_id, position) SELECT ?1, t.id, j.key FROM json_each(?2) j JOIN tags t ON t.name = j.value")
      .bind(eventId, JSON.stringify(tags)),
  ]);
}

/** 這個群組用過的標籤，常用的在前面；開團時直接點選 */
export async function groupTags(db: D1Database, groupId: string, limit = 12): Promise<Tag[]> {
  const { results } = await db
    .prepare(
      `SELECT t.name, (t.id - 1) % ${COLORS} AS color
       FROM events e JOIN event_tags et ON et.event_id = e.id JOIN tags t ON t.id = et.tag_id
       WHERE e.group_id = ?1 AND e.status = 'open' GROUP BY t.id ORDER BY COUNT(*) DESC, t.id LIMIT ?2`,
    )
    .bind(groupId, limit)
    .all<Tag>();
  return results;
}

export async function addNotice(db: D1Database, groupId: string, text: string, now: number) {
  await db.prepare("INSERT INTO group_notices (group_id, text, created_at) VALUES (?1, ?2, ?3)").bind(groupId, text, now).run();
}

export interface Notice {
  id: number;
  text: string;
}

/** 取出待通知事項並標為已送。單一 SQL 完成，兩則訊息同時進來也不會重複通知。 */
export async function claimNotices(db: D1Database, groupId: string, now: number): Promise<Notice[]> {
  const { results } = await db
    .prepare("UPDATE group_notices SET sent_at = ?2 WHERE group_id = ?1 AND sent_at IS NULL RETURNING id, text")
    .bind(groupId, now)
    .all<Notice>();
  return results.sort((a, b) => a.id - b.id);
}

/** 回覆失敗時放回去，等下一次機會 */
export async function releaseNotices(db: D1Database, notices: Notice[]) {
  if (!notices.length) return;
  await db.batch(notices.map((n) => db.prepare("UPDATE group_notices SET sent_at = NULL WHERE id = ?1").bind(n.id)));
}

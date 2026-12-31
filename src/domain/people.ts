import type { Env } from "../env";
import { getGroupMember, getGroupName } from "../line/client";

const NAME_TTL = 7 * 24 * 60 * 60 * 1000;

/** SQL 片段：要顯示的名字。u 是 users 的別名。 */
export const NAME_SQL = "COALESCE(u.nickname, u.display_name, 'LINE 用戶')";

export async function saveUser(db: D1Database, userId: string, displayName: string | null, now: number) {
  await db
    .prepare(
      `INSERT INTO users (user_id, display_name, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (user_id) DO UPDATE SET
         display_name = COALESCE(excluded.display_name, display_name), updated_at = excluded.updated_at`,
    )
    .bind(userId, displayName, now)
    .run();
}

export async function setNickname(db: D1Database, userId: string, nickname: string) {
  await db.prepare("UPDATE users SET nickname = ?2 WHERE user_id = ?1").bind(userId, nickname).run();
}

/** 確保群組有紀錄且標為使用中 */
export async function ensureGroup(env: Env, groupId: string, now: number) {
  const row = await env.DB.prepare("SELECT name, active FROM chat_groups WHERE group_id = ?1")
    .bind(groupId)
    .first<{ name: string | null; active: number }>();
  if (row?.active && row.name) return;
  const name = await getGroupName(env, groupId);
  await env.DB.prepare(
    `INSERT INTO chat_groups (group_id, name, active, created_at) VALUES (?1, ?2, 1, ?3)
     ON CONFLICT (group_id) DO UPDATE SET active = 1, name = COALESCE(excluded.name, name)`,
  )
    .bind(groupId, name, now)
    .run();
}

async function addMember(db: D1Database, groupId: string, userId: string) {
  await db.prepare("INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?1, ?2)").bind(groupId, userId).run();
}

/** 有人在群組對 BOT 下指令：他一定是成員，順便更新名稱 */
export async function touchMember(env: Env, groupId: string, userId: string, now: number) {
  await ensureGroup(env, groupId, now);
  const user = await env.DB.prepare("SELECT display_name, updated_at FROM users WHERE user_id = ?1")
    .bind(userId)
    .first<{ display_name: string | null; updated_at: number }>();
  if (!user?.display_name || user.updated_at < now - NAME_TTL) {
    const member = await getGroupMember(env, groupId, userId);
    await saveUser(env.DB, userId, member?.displayName ?? null, now);
  }
  await addMember(env.DB, groupId, userId);
}

export async function isMember(db: D1Database, groupId: string, userId: string) {
  const row = await db
    .prepare(
      `SELECT 1 FROM group_members m JOIN chat_groups g USING (group_id)
       WHERE m.group_id = ?1 AND m.user_id = ?2 AND g.active = 1`,
    )
    .bind(groupId, userId)
    .first();
  return row !== null;
}

/** 我所在、BOT 也還在的群組 */
export async function myGroups(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(
      `SELECT g.group_id, COALESCE(g.name, '群組') AS name FROM group_members m JOIN chat_groups g USING (group_id)
       WHERE m.user_id = ?1 AND g.active = 1 ORDER BY g.name, g.group_id`,
    )
    .bind(userId)
    .all<{ group_id: string; name: string }>();
  return results;
}

/** 從群組連結進來的人：向 LINE 確認真的在群組裡才放行，避免連結被轉傳出去 */
export async function admitByLink(env: Env, groupId: string, userId: string) {
  if (await isMember(env.DB, groupId, userId)) return true;
  const group = await env.DB.prepare("SELECT 1 FROM chat_groups WHERE group_id = ?1 AND active = 1").bind(groupId).first();
  if (!group || !(await getGroupMember(env, groupId, userId))) return false;
  await addMember(env.DB, groupId, userId);
  return true;
}

export async function removeMember(db: D1Database, groupId: string, userId: string) {
  await db.prepare("DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2").bind(groupId, userId).run();
}

export async function deactivateGroup(db: D1Database, groupId: string) {
  await db.prepare("UPDATE chat_groups SET active = 0 WHERE group_id = ?1").bind(groupId).run();
}

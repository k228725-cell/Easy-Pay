import type { Env } from "../env";
import type { Message } from "./messages";

const TIMEOUT = 5000;
const base = (env: Env) => env.LINE_API_BASE || "https://api.line.me";
const auth = (env: Env) => ({ Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` });

/** 回覆訊息（免費）。replyToken 約 1 分鐘內有效且只能用一次。 */
export async function reply(env: Env, replyToken: string, messages: Message[]): Promise<boolean> {
  const res = await fetch(`${base(env)}/v2/bot/message/reply`, {
    method: "POST",
    headers: { ...auth(env), "Content-Type": "application/json" },
    body: JSON.stringify({ replyToken, messages }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) console.error("LINE reply failed", res.status, await res.text());
  return res.ok;
}

async function get<T>(env: Env, path: string): Promise<T | null> {
  const res = await fetch(`${base(env)}${path}`, { headers: auth(env), signal: AbortSignal.timeout(TIMEOUT) });
  if (res.ok) return res.json<T>();
  if (res.status !== 404) console.error("LINE GET failed", res.status, path.split("/").slice(0, 4).join("/"));
  return null;
}

/** 查群組成員。不在群組裡回傳 null；不需要對方加 BOT 好友。 */
export const getGroupMember = (env: Env, groupId: string, userId: string) =>
  get<{ displayName: string }>(env, `/v2/bot/group/${encodeURIComponent(groupId)}/member/${encodeURIComponent(userId)}`);

export const getProfile = (env: Env, userId: string) =>
  get<{ displayName: string }>(env, `/v2/bot/profile/${encodeURIComponent(userId)}`);

export async function getGroupName(env: Env, groupId: string): Promise<string | null> {
  const summary = await get<{ groupName: string }>(env, `/v2/bot/group/${encodeURIComponent(groupId)}/summary`);
  return summary?.groupName ?? null;
}

/** 請 LINE 驗證 LIFF 給的 ID token，確認使用者身分 */
export async function verifyIdToken(env: Env, idToken: string): Promise<{ sub: string; name?: string } | null> {
  const res = await fetch(`${base(env)}/oauth2/v2.1/verify`, {
    method: "POST",
    body: new URLSearchParams({ id_token: idToken, client_id: env.LINE_LOGIN_CHANNEL_ID }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  return res.ok ? res.json() : null;
}

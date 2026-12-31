import { applyD1Migrations, createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { vi } from "vitest";
import { signToken } from "../src/crypto";
import worker from "../src/index";

export const DAY = 86_400_000;
export { env };

/** 假的 LINE 伺服器：記下 BOT 回了什麼，並決定誰在群組裡 */
export const line = {
  replies: [] as { replyToken: string; messages: any[] }[],
  members: new Map<string, string>(),
  failReply: false,
  pushes: [] as { to: string; messages: any[]; key: string }[],
  /** 推播要回的狀態碼 */
  pushStatus: 200,
};

export async function reset() {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch(
    ["transfers", "expenses", "bill_people", "bills", "group_notices", "signups", "event_tags", "events", "tags", "group_members", "chat_groups", "users", "webhook_events"].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  line.replies = [];
  line.failReply = false;
  line.pushes = [];
  line.pushStatus = 200;
  line.members = new Map([["Ua", "小安"], ["Ub", "小寶"], ["Uc", "小成"], ["Ud", "小迪"]]);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.host !== "api.line.me") throw new Error(`unexpected request: ${url}`);
    if (url.pathname === "/v2/bot/message/reply") {
      if (line.failReply) return new Response("{}", { status: 400 });
      line.replies.push(JSON.parse(String(init!.body)));
      return Response.json({});
    }
    if (url.pathname === "/v2/bot/message/push") {
      line.pushes.push({ ...JSON.parse(String(init!.body)), key: new Headers(init!.headers).get("X-Line-Retry-Key") });
      return new Response("{}", { status: line.pushStatus });
    }
    if (url.pathname === "/oauth2/v2.1/verify") {
      const sub = new URLSearchParams(String(init!.body)).get("id_token")!.replace("id-", "");
      return line.members.has(sub) ? Response.json({ sub, name: line.members.get(sub) }) : new Response("{}", { status: 400 });
    }
    const member = /^\/v2\/bot\/group\/[^/]+\/member\/(.+)$/.exec(url.pathname) ?? /^\/v2\/bot\/profile\/(.+)$/.exec(url.pathname);
    if (member) {
      const displayName = line.members.get(member[1]!);
      return displayName ? Response.json({ displayName }) : new Response("{}", { status: 404 });
    }
    if (url.pathname.endsWith("/summary")) return Response.json({ groupName: "羽球團" });
    throw new Error(`unexpected request: ${url}`);
  });
}

export async function lineSignature(body: string, secret = env.LINE_CHANNEL_SECRET) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}

export async function request(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await worker.fetch!(new Request(`https://bot.test${path}`, init) as any, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export async function webhook(events: object[]) {
  const body = JSON.stringify({ events });
  return request("/webhook", { method: "POST", body, headers: { "x-line-signature": await lineSignature(body) } });
}

let counter = 0;
export function groupMessage(userId: string | undefined, message: string, groupId = "G1") {
  counter++;
  return {
    type: "message", mode: "active", webhookEventId: `ev-${counter}`, replyToken: `rt-${counter}`,
    source: { type: "group", groupId, userId }, message: { type: "text", text: message },
  };
}

/** 在群組說一句話，回傳 BOT 的回覆（沒回就是空陣列） */
export async function say(userId: string, message: string, groupId = "G1"): Promise<any[]> {
  const before = line.replies.length;
  await webhook([groupMessage(userId, message, groupId)]);
  return line.replies.slice(before).flatMap((r) => r.messages);
}

export const groupLink = (groupId = "G1", expiresAt = Date.now() + DAY) => signToken(env.SIGNING_SECRET, "group", groupId, expiresAt);

export async function login(userId: string) {
  const res = await request("/api/session", { method: "POST", body: JSON.stringify({ idToken: `id-${userId}` }) });
  const { token } = await res.json<{ token: string }>();
  return async (method: string, path: string, body?: unknown) => {
    const r = await request(`/api${path}`, {
      method, headers: { Authorization: `Bearer ${token}` }, ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json<any>() };
  };
}

export const form = (over: object = {}) => ({ title: "羽球", startsAt: "2099-01-03T19:30", location: "三重體育館", capacity: "", fee: "", note: "", ...over });

/** 由小安開一個活動，回傳活動編號 */
export async function openEvent(over: object = {}, groupId = "G1"): Promise<number> {
  await say("Ua", "活動", groupId);
  const api = await login("Ua");
  const res = await api("POST", "/events", { ...form(over), g: await groupLink(groupId) });
  if (res.status !== 201) throw new Error(JSON.stringify(res));
  return res.body.id;
}

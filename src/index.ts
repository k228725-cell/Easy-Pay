import { Hono } from "hono";
import { api } from "./api/routes";
import { verifyLineSignature } from "./crypto";
import type { Env } from "./env";
import { handleEvents, type LineEvent } from "./line/webhook";

const WEBHOOK_RETENTION = 7 * 24 * 60 * 60 * 1000;

const app = new Hono<{ Bindings: Env }>();

app.post("/webhook", async (c) => {
  // 簽章是對原始內容計算的，要先驗證再解析
  const raw = await c.req.text();
  if (!(await verifyLineSignature(c.env.LINE_CHANNEL_SECRET, raw, c.req.header("x-line-signature")))) {
    return c.text("invalid signature", 401);
  }
  const { events } = JSON.parse(raw) as { events: LineEvent[] };
  // 先回 200 給 LINE，處理放到背景，避免逾時
  c.executionCtx.waitUntil(handleEvents(c.env, events, Date.now()));
  return c.text("ok");
});

app.route("/api", api);

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "系統忙碌中，請稍後再試。" }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: unknown, env: Env) {
    await env.DB.prepare("DELETE FROM webhook_events WHERE received_at < ?1").bind(Date.now() - WEBHOOK_RETENTION).run();
  },
} satisfies ExportedHandler<Env>;

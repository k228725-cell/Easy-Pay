import { GROUP_HELP, handleGroupCommand, handlePrivateCommand, PRIVATE_HELP } from "../commands/handle";
import { parseCommand } from "../commands/parse";
import { claimNotices, releaseNotices } from "../domain/notices";
import { deactivateGroup, ensureGroup, removeMember, saveUser, touchMember } from "../domain/people";
import type { Env } from "../env";
import { getProfile, reply } from "./client";
import { type Message, text } from "./messages";

interface Source {
  type: "user" | "group" | "room";
  userId?: string;
  groupId?: string;
}

export interface LineEvent {
  type: string;
  mode?: "active" | "standby";
  webhookEventId: string;
  replyToken?: string;
  source?: Source;
  message?: { type: string; text?: string };
  left?: { members: { userId?: string }[] };
}

export async function handleEvents(env: Env, events: LineEvent[], now: number) {
  // 一次一個，維持報名先後順序；單一事件出錯不影響其他事件
  for (const event of events) {
    try {
      const { meta } = await env.DB.prepare("INSERT OR IGNORE INTO webhook_events (event_id, received_at) VALUES (?1, ?2)")
        .bind(event.webhookEventId, now)
        .run();
      if (meta.changes && event.mode !== "standby") await handleEvent(env, event, now);
    } catch (error) {
      console.error("event failed", event.type, error);
    }
  }
}

async function handleEvent(env: Env, event: LineEvent, now: number) {
  const { groupId, userId, type } = event.source ?? {};
  if (type === "group" && groupId) return handleGroupEvent(env, event, groupId, userId, now);

  const isText = event.type === "message" && event.message?.type === "text";
  if (type === "room") {
    if (event.replyToken && (event.type === "join" || (isText && parseCommand(event.message?.text ?? "")))) {
      await reply(env, event.replyToken, [text("多人聊天室沒辦法用，請先建立群組，再把我加進群組。")]);
    }
    return;
  }
  if (type !== "user" || !userId || !event.replyToken) return;
  if (event.type === "follow") {
    await saveUser(env.DB, userId, (await getProfile(env, userId))?.displayName ?? null, now);
    await reply(env, event.replyToken, [text(`嗨！我可以幫你和朋友揪團、報名活動。\n\n${PRIVATE_HELP}`)]);
  } else if (isText) {
    // 確保「叫我 ○○」有資料可以更新
    await saveUser(env.DB, userId, null, now);
    await reply(env, event.replyToken, await handlePrivateCommand(env, parseCommand(event.message?.text ?? ""), userId, now));
  }
}

async function handleGroupEvent(env: Env, event: LineEvent, groupId: string, userId: string | undefined, now: number) {
  switch (event.type) {
    case "join":
      await ensureGroup(env, groupId, now);
      if (event.replyToken) await reply(env, event.replyToken, [text(`大家好！我可以幫忙揪團和管理報名。\n\n${GROUP_HELP}`)]);
      return;
    case "leave":
      return deactivateGroup(env.DB, groupId);
    case "memberLeft":
      for (const m of event.left?.members ?? []) if (m.userId) await removeMember(env.DB, groupId, m.userId);
      return;
    case "message":
      break;
    default:
      return;
  }
  if (!event.replyToken) return;

  const cmd = event.message?.type === "text" ? parseCommand(event.message.text ?? "") : null;
  let messages: Message[] = [];
  if (cmd && userId) {
    await touchMember(env, groupId, userId, now);
    messages = await handleGroupCommand(env, cmd, groupId, userId, now);
  } else if (cmd) {
    messages = [text("LINE 沒有告訴我你是誰，請更新手機版 LINE 再試一次。")];
  }

  // 有待通知事項就搭這次免費回覆一起送出
  const notices = await claimNotices(env.DB, groupId, now);
  if (notices.length) messages.push(text(notices.map((n) => n.text).join("\n")));
  if (!messages.length) return;
  let sent = false;
  try {
    sent = await reply(env, event.replyToken, messages);
  } finally {
    if (!sent) await releaseNotices(env.DB, notices);
  }
}

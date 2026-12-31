import { claimNotices, releaseNotices } from "../domain/notices";
import { claimReminders, groupsToRemind, releaseReminders } from "../domain/reminders";
import type { Env } from "../env";
import { groupToken, liffUrl } from "../links";
import { push } from "./client";
import { type Message, reminderMessages, text } from "./messages";

/** 免費方案單次執行的資料庫查詢次數有限，一次只處理幾個群組，剩下的下一輪再送 */
const GROUPS_PER_RUN = 8;

/** 取出要告訴群組的事：網頁上的異動和活動提醒。沒送成功要呼叫 release 放回去。 */
export async function claimPending(env: Env, groupId: string, now: number) {
  const notices = await claimNotices(env.DB, groupId, now);
  const events = await claimReminders(env.DB, groupId, now);
  const messages: Message[] = [];
  if (notices.length) messages.push(text(notices.map((n) => n.text).join("\n")));
  if (events.length) {
    const g = await groupToken(env, groupId, now);
    messages.push(...reminderMessages(events, now, (id) => liffUrl(env, { p: "event", e: String(id), g })));
  }
  return {
    messages, events,
    release: async () => {
      await releaseNotices(env.DB, notices);
      await releaseReminders(env.DB, events);
    },
  };
}

/** 前一天晚上還沒用免費回覆提醒到的，改用推播。同一個群組的活動合併成一次，只扣一次額度。 */
export async function pushReminders(env: Env, now: number) {
  for (const groupId of await groupsToRemind(env.DB, now, GROUPS_PER_RUN)) {
    try {
      const pending = await claimPending(env, groupId, now);
      let sent = false;
      try {
        // 剛好被免費回覆搶先提醒了，就不用花額度
        if (pending.events.length) {
          const key = `${groupId}|${pending.events.map((e) => `${e.id}:${e.starts_at}`).join()}`;
          sent = await push(env, groupId, pending.messages, key);
        }
      } finally {
        if (!sent) await pending.release();
      }
    } catch (error) {
      console.error("reminder failed", error);
    }
  }
}

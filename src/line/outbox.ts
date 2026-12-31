import { claimNotices, releaseNotices } from "../domain/notices";
import { claimDues, claimReminders, groupsToRemind, releaseDues, releaseReminders } from "../domain/reminders";
import type { Env } from "../env";
import { groupToken, liffUrl } from "../links";
import { toTaipeiInput } from "../time";
import { push } from "./client";
import { duesReminder, type Message, reminderMessages, text } from "./messages";

/** 免費方案單次執行的資料庫查詢次數有限，一次只處理幾個群組，剩下的下一輪再送 */
const GROUPS_PER_RUN = 6;

/** 取出要告訴群組的事：網頁上的異動、待繳提醒和活動提醒。沒送成功要呼叫 release 放回去。 */
export async function claimPending(env: Env, groupId: string, now: number) {
  const notices = await claimNotices(env.DB, groupId, now);
  const events = await claimReminders(env.DB, groupId, now);
  const dues = await claimDues(env.DB, groupId, now);
  const messages: Message[] = [];
  if (notices.length) messages.push(text(notices.map((n) => n.text).join("\n")));
  // 活動提醒比較急，放最後，手機通知才會顯示它
  if (dues.length) messages.push(duesReminder(dues, liffUrl(env, { p: "dues" })));
  if (events.length) {
    const g = await groupToken(env, groupId, now);
    messages.push(...reminderMessages(events, now, (id) => liffUrl(env, { p: "event", e: String(id), g })));
  }
  return {
    messages, events, dues,
    release: async () => {
      await releaseNotices(env.DB, notices);
      await releaseReminders(env.DB, events);
      await releaseDues(env.DB, dues);
    },
  };
}

/** 晚上還沒用免費回覆提醒到的，改用推播。同一個群組的提醒合併成一次，只扣一次額度。 */
export async function pushReminders(env: Env, now: number) {
  for (const groupId of await groupsToRemind(env.DB, now, GROUPS_PER_RUN)) {
    try {
      const pending = await claimPending(env, groupId, now);
      let sent = false;
      try {
        // 剛好被免費回覆搶先提醒了，就不用花額度
        if (pending.events.length || pending.dues.length) {
          const items = [
            ...pending.events.map((e) => `${e.id}:${e.starts_at}`),
            // 加上日期，第二次提醒才不會被當成第一次的重送
            ...pending.dues.map((b) => `dues${b.event_id}:${b.settled_at}:${toTaipeiInput(now).slice(0, 10)}`),
          ];
          const key = `${groupId}|${items.join()}`;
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

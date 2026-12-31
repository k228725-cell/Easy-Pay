import { myDues } from "../domain/bill";
import { type EventRow, getEvent, myUpcomingEvents, upcomingEvents } from "../domain/events";
import { setNickname } from "../domain/people";
import { attendees, getSignup, MAX_GUESTS, signUp, withdraw } from "../domain/signup";
import type { Env } from "../env";
import { groupToken, liffUrl } from "../links";
import { countLabel, eventCards, linkCard, menuCard, type Message, myEventCards, promotedText, rosterText, text } from "../line/messages";
import type { Command } from "./parse";

export const groupHelp = (title = "EasyPay 指令") =>
  menuCard(title, "點按鈕就能用。其他聊天內容我不會回應，也不會儲存。", ["開團", "活動", "行事曆", "我的活動", "拆帳", "我的待繳", "月報", "年度回顧"], [
    "報名 12 +1：報名 12 號活動，帶 1 位朋友",
    "取消 12：取消報名",
    "名單 12：看誰要去",
    "拆帳 12：12 號活動的帳",
    "再開 12：照 12 號活動再開一團",
    "叫我 小明：改自己顯示的名字",
  ]);

export const privateHelp = (title = "EasyPay 指令") =>
  menuCard(title, "這裡可以看你報名的所有活動。要開團或報名，請把我加進群組，在群組輸入「說明」。", ["行事曆", "我的活動", "拆帳", "我的待繳", "月報", "年報"], [
    "叫我 小明：改自己顯示的名字",
  ]);

const minePage = (env: Env) => liffUrl(env, { p: "mine" });
const billsCard = (env: Env) =>
  linkCard("拆帳", "打開後選一場已經開始的活動。由主揪記帳，參加的人可以看自己的部分。", "選活動", minePage(env));

const calendarCard = (env: Env, params: Record<string, string> = {}) =>
  linkCard("行事曆", "用月曆看你所有群組的活動。", "打開", liffUrl(env, { p: "calendar", ...params }));

// 群組裡大家都看得到，所以不寫金額
const reportCard = (env: Env) => linkCard("我的月報", "看你每個月參加了幾場、花了多少，只有你自己看得到。", "打開", liffUrl(env, { p: "report" }));

const yearCard = (env: Env) => linkCard("我的年報", "看你這一年參加了幾場、花了多少，只有你自己看得到。", "打開", liffUrl(env, { p: "year" }));

const NOT_FOUND = "找不到這個活動，輸入「活動」看看近期有哪些。";

export async function handleGroupCommand(env: Env, cmd: Command, groupId: string, userId: string, now: number): Promise<Message[]> {
  const g = await groupToken(env, groupId, now);
  const detailUrl = (id: number) => liffUrl(env, { p: "event", e: String(id), g });

  switch (cmd.type) {
    case "help":
      return [groupHelp()];
    case "new":
      return [linkCard("開新活動", "填好時間地點後，回群組就能開始報名。", "填寫活動", liffUrl(env, { p: "new", g }))];
    case "mine":
      return [linkCard("我的活動", "查看你報名的所有活動。", "打開", minePage(env))];
    case "calendar":
      // 帶著群組代碼，還沒跟 BOT 互動過的成員打開也看得到這個群組
      return [calendarCard(env, { g })];
    case "report":
      return [reportCard(env)];
    case "year":
      return [yearCard(env)];
    case "recap":
      return [linkCard("年度回顧", "這一年大家一起辦了幾場、誰最常參加。不會顯示任何金額。", "打開", liffUrl(env, { p: "recap", g }))];
    case "bills":
      return [billsCard(env)];
    case "dues":
      // 群組裡大家都看得到，所以不寫金額
      return [linkCard("我的待繳", "查看你要付和要收的錢，只有你自己看得到。", "打開", liffUrl(env, { p: "dues" }))];
    case "nickname":
      return [await rename(env, userId, cmd.name)];
    case "list": {
      const events = await upcomingEvents(env.DB, groupId, now);
      return [events.length ? eventCards(events, now, detailUrl) : text("目前沒有近期活動，輸入「開團」來揪一場！")];
    }
  }

  const event = await getEvent(env.DB, cmd.id);
  // 別的群組的活動一律當作不存在
  if (!event || event.group_id !== groupId) return [text(NOT_FOUND)];
  if (cmd.type === "roster") return [text(rosterText(event, await attendees(env.DB, event.id)))];
  // 取消的活動也能再開
  if (cmd.type === "repeat") {
    return [linkCard(`再開一團：${event.title}`, "內容都先填好了，確認日期就能開團。", "填寫活動", liffUrl(env, { p: "new", from: String(event.id), g }))];
  }
  if (event.status === "cancelled") return [text(`「${event.title}」已經取消了。`)];
  if (cmd.type === "show") return [eventCards([event], now, detailUrl)];
  if (cmd.type === "bill") {
    if (event.starts_at > now) return [text(`「${event.title}」還沒開始，活動開始後才能拆帳。`)];
    return [linkCard(`拆帳：${event.title}`, "由主揪記帳，參加的人可以看自己的部分。", "打開", liffUrl(env, { p: "bill", e: String(event.id) }))];
  }
  return [text(cmd.type === "join" ? await join(env, event, userId, cmd.guests, now) : await leave(env, event, userId, now))];
}

export async function handlePrivateCommand(env: Env, cmd: Command | null, userId: string, now: number): Promise<Message[]> {
  if (cmd?.type === "nickname") return [await rename(env, userId, cmd.name)];
  if (cmd?.type === "calendar") return [calendarCard(env)];
  if (cmd?.type === "report") return [reportCard(env)];
  // 私訊不知道是哪個群組，從年報裡選
  if (cmd?.type === "year" || cmd?.type === "recap") return [yearCard(env)];
  if (cmd?.type === "bills") return [billsCard(env)];
  if (cmd?.type === "dues") return [await duesSummary(env, userId)];
  if (cmd?.type !== "mine") return [privateHelp()];
  const events = await myUpcomingEvents(env.DB, userId, now);
  if (!events.length) return [text("你目前沒有報名任何活動。")];
  return [myEventCards(events, now, (id) => liffUrl(env, { p: "event", e: String(id) }))];
}

async function duesSummary(env: Env, userId: string): Promise<Message> {
  const dues = await myDues(env.DB, userId);
  if (!dues.length) return text("你目前沒有要付或要收的錢。");
  const line = (label: string, list: typeof dues) =>
    list.length ? [`${label} ${list.length} 筆，共 ${list.reduce((sum, d) => sum + d.amount, 0).toLocaleString("en-US")} 元`] : [];
  return linkCard(
    "我的待繳",
    [
      ...line("要付", dues.filter((d) => d.i_pay && !d.paid_at)),
      ...line("已付、等對方確認", dues.filter((d) => d.i_pay && d.paid_at)),
      ...line("要收", dues.filter((d) => !d.i_pay)),
    ].join("\n"),
    "查看明細",
    liffUrl(env, { p: "dues" }),
  );
}

async function rename(env: Env, userId: string, name: string) {
  await setNickname(env.DB, userId, name);
  return text(`好的，之後名單上會顯示「${name}」。`);
}

async function nameOf(env: Env, userId: string) {
  const row = await env.DB.prepare("SELECT COALESCE(nickname, display_name, '你') AS name FROM users WHERE user_id = ?1")
    .bind(userId)
    .first<{ name: string }>();
  return row?.name ?? "你";
}

async function join(env: Env, event: EventRow, userId: string, requested: number | null, now: number): Promise<string> {
  if (requested !== null && requested > MAX_GUESTS) return `一個人最多帶 ${MAX_GUESTS} 位朋友。`;
  const before = await getSignup(env.DB, event.id, userId);
  // 沒寫 +N 時，已報名的人維持原本帶的人數
  const guests = requested ?? before?.guests ?? 0;
  const [name, result] = [await nameOf(env, userId), await signUp(env.DB, event.id, userId, guests, now)];
  if (!result.ok) {
    return result.reason === "closed" ? `「${event.title}」已經開始或取消，不能報名了。` : `位子不夠，${name} 維持原本的報名。`;
  }
  const after = (await getEvent(env.DB, event.id))!;
  const withGuests = guests ? `，帶 ${guests} 位朋友` : "";
  const unchanged = before?.status === result.status && before.guests === guests;
  const headline = result.status === "going"
    ? `${name} ${unchanged ? "已經報名過" : "報名成功"}「${event.title}」${withGuests}`
    : `「${event.title}」位子不夠，${name} 排候補${withGuests}，有空位會自動遞補`;
  return [headline, `目前 ${countLabel(after)}`, ...(result.promoted.length ? [promotedText(event.title, result.promoted)] : [])].join("\n");
}

async function leave(env: Env, event: EventRow, userId: string, now: number): Promise<string> {
  const name = await nameOf(env, userId);
  const promoted = await withdraw(env.DB, event.id, userId, now);
  if (!promoted) {
    return event.starts_at <= now ? `「${event.title}」已經開始，不能取消報名了。` : `${name} 沒有報名「${event.title}」。`;
  }
  const after = (await getEvent(env.DB, event.id))!;
  return [
    `${name} 取消報名「${event.title}」`,
    `目前 ${countLabel(after)}`,
    ...(promoted.length ? [promotedText(event.title, promoted)] : []),
  ].join("\n");
}

import type { Attendee } from "../domain/signup";
import type { EventRow, MyEvent } from "../domain/events";
import type { UnpaidBill } from "../domain/reminders";
import type { Tag } from "../domain/tags";
import { formatTaipei, toTaipeiInput } from "../time";

export type Message = { type: "text"; text: string } | { type: "flex"; altText: string; contents: object };

const ACCENT = "#0F766E";
const MUTED = "#6B7280";

export const text = (value: string): Message => ({ type: "text", text: value });

export const party = (a: { name: string; guests: number }) => (a.guests ? `${a.name}（+${a.guests}）` : a.name);

export function countLabel(e: Pick<EventRow, "headcount" | "capacity" | "waiting">) {
  const going = e.capacity === null ? `${e.headcount} 人` : `${e.headcount}/${e.capacity} 人`;
  return e.waiting ? `${going}・候補 ${e.waiting} 人` : going;
}

const sendText = (label: string, value: string, style: "primary" | "secondary") => ({
  type: "button", style, height: "sm", ...(style === "primary" && { color: ACCENT }),
  action: { type: "message", label, text: value },
});

const openLink = (label: string, uri: string, style: "primary" | "link" = "link") => ({
  type: "button", style, height: "sm", ...(style === "primary" && { color: ACCENT }),
  action: { type: "uri", label, uri },
});

const field = (label: string, value: string) => ({
  type: "box", layout: "baseline", spacing: "sm",
  contents: [
    { type: "text", text: label, size: "sm", color: MUTED, flex: 2 },
    { type: "text", text: value, size: "sm", wrap: true, flex: 7 },
  ],
});

function eventBody(e: EventRow, now: number, extra: object[] = []) {
  const tags = (JSON.parse(e.tags) as Tag[]).map((t) => t.name).join("、");
  return {
    type: "box", layout: "vertical", spacing: "sm",
    contents: [
      { type: "text", text: `#${e.id}`, size: "xs", color: MUTED },
      { type: "text", text: e.title, weight: "bold", size: "lg", wrap: true },
      field("時間", formatTaipei(e.starts_at, now)),
      ...(e.location ? [field("地點", e.location)] : []),
      ...(e.fee !== null ? [field("費用", e.fee ? `約 ${e.fee.toLocaleString("en-US")} 元` : "免費")] : []),
      ...(tags ? [field("標籤", tags)] : []),
      field("人數", countLabel(e)),
      field("主揪", e.host),
      ...extra,
    ],
  };
}

const row = (...contents: object[]) => ({ type: "box", layout: "horizontal", spacing: "sm", contents });

/**
 * 群組報名卡片。按鈕送出的是文字訊息：LINE 只保證「訊息事件」會帶使用者 ID。
 */
export function eventCards(events: EventRow[], now: number, detailUrl: (id: number) => string): Message {
  const bubbles = events.map((e) => ({
    type: "bubble",
    body: eventBody(e, now),
    footer: {
      type: "box", layout: "vertical", spacing: "sm",
      contents: [
        row(sendText("我要去", `報名 ${e.id}`, "primary"), sendText("帶 1 位朋友", `報名 ${e.id} +1`, "secondary")),
        row(sendText("不去了", `取消 ${e.id}`, "secondary"), openLink("詳情", detailUrl(e.id))),
      ],
    },
  }));
  const altText = events.length === 1 ? `活動：${events[0]!.title}` : `近期活動 ${events.length} 場`;
  return { type: "flex", altText, contents: bubbles.length === 1 ? bubbles[0]! : { type: "carousel", contents: bubbles } };
}

/** 活動提醒：一行文字說明是哪天幾點，加上可以直接取消的報名卡片 */
export function reminderMessages(events: EventRow[], now: number, detailUrl: (id: number) => string): Message[] {
  const today = toTaipeiInput(now).slice(0, 10);
  const lines = events.map((e) => {
    const [date, time] = toTaipeiInput(e.starts_at).split("T");
    return `${date === today ? "今天" : "明天"} ${time}「${e.title}」`;
  });
  const cards = eventCards(events, now, detailUrl);
  // 卡片是最後一則，手機通知顯示的是它的替代文字
  return [text(`活動提醒\n${lines.join("\n")}\n不能來的話，請記得按「不去了」。`), { ...cards, altText: `提醒：${lines[0]}${lines.length > 1 ? `等 ${lines.length} 場` : ""}` } as Message];
}

export function myEventCards(events: MyEvent[], now: number, detailUrl: (id: number) => string): Message {
  const bubbles = events.slice(0, 10).map((e) => ({
    type: "bubble",
    body: eventBody(e, now, [
      ...(e.group_name ? [field("群組", e.group_name)] : []),
      field("我", (e.my_status === "going" ? "已報名" : "候補中") + (e.my_guests ? `，帶 ${e.my_guests} 位朋友` : "")),
    ]),
    footer: { type: "box", layout: "vertical", contents: [openLink("查看或修改", detailUrl(e.id), "primary")] },
  }));
  return { type: "flex", altText: `我的活動 ${events.length} 場`, contents: { type: "carousel", contents: bubbles } };
}

export function linkCard(title: string, description: string, label: string, uri: string): Message {
  return {
    type: "flex", altText: title,
    contents: {
      type: "bubble",
      body: {
        type: "box", layout: "vertical", spacing: "sm",
        contents: [
          { type: "text", text: title, weight: "bold", size: "lg", wrap: true },
          { type: "text", text: description, size: "sm", color: MUTED, wrap: true },
        ],
      },
      footer: { type: "box", layout: "vertical", contents: [openLink(label, uri, "primary")] },
    },
  };
}

/** 待繳提醒。群組裡大家都看得到，所以只寫幾筆，不寫名字和金額。 */
export function duesReminder(bills: UnpaidBill[], uri: string): Message {
  const lines = bills.map((b) => `「${b.title}」還有 ${b.unpaid} 筆沒付`);
  return linkCard("待繳提醒", `${lines.join("\n")}\n已經付過的人，請打開標記「已付款」。`, "看我的待繳", uri);
}

/** 指令選單。按鈕會替使用者送出指令，不用自己打字；lines 是需要帶編號、只能打字的指令。 */
export function menuCard(title: string, intro: string, commands: string[], lines: string[]): Message {
  return {
    type: "flex", altText: title,
    contents: {
      type: "bubble",
      body: {
        type: "box", layout: "vertical", spacing: "md",
        contents: [
          { type: "text", text: title, weight: "bold", size: "lg", wrap: true },
          { type: "text", text: intro, size: "sm", color: MUTED, wrap: true },
          ...commands.map((c, i) => sendText(c, c, i === 0 ? "primary" : "secondary")),
          ...(lines.length ? [{ type: "separator" }] : []),
          ...lines.map((line) => ({ type: "text", text: line, size: "sm", wrap: true })),
        ],
      },
    },
  };
}

export function rosterText(e: EventRow, people: Attendee[]): string {
  const list = (status: Attendee["status"]) => people.filter((p) => p.status === status).map((p, i) => `${i + 1}. ${party(p)}`);
  const going = list("going");
  const waiting = list("waitlist");
  return [
    `「${e.title}」名單　${countLabel(e)}`,
    ...(going.length ? going : ["還沒有人報名"]),
    ...(waiting.length ? ["", "候補", ...waiting] : []),
  ].join("\n");
}

export const promotedText = (title: string, promoted: Attendee[]) =>
  `「${title}」候補遞補成功：${promoted.map(party).join("、")}`;

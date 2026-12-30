import { type Tag, tagRow } from "./tags";
import { type Child, h } from "./ui";

/** startsAt 是台北時間的 YYYY-MM-DDTHH:mm，直接拆字串，不受手機時區影響 */
export function dateParts(startsAt: string) {
  const [date, time] = startsAt.split("T") as [string, string];
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const today = Math.floor((Date.now() + 8 * 3_600_000) / 86_400_000);
  const away = midnight / 86_400_000 - today;
  return {
    year, month, day, time,
    weekday: `週${"日一二三四五六"[new Date(midnight).getUTCDay()]}`,
    /** 還有幾天；過去的是 null */
    countdown: away < 0 ? null : away === 0 ? "今天" : away === 1 ? "明天" : `還有 ${away} 天`,
    // 隔很久才需要寫年份
    far: Math.abs(away) > 300,
  };
}

export const stamp = (text: string, tone: "red" | "blue" | "green" = "red", pressed = false) =>
  h("span", { className: `stamp ${tone}${pressed ? " pressed" : ""}` }, text);

export const signupStamp = (status: "going" | "waitlist" | null | undefined, pressed = false) =>
  status === "going" ? stamp("已報名", "red", pressed) : status ? stamp("候補", "blue", pressed) : null;

/** 中文名字取最後一個字，「小安、小寶」才分得出來；其他取第一個字 */
export const avatar = (name: string) =>
  h("span", { className: "avatar", ariaHidden: "true" }, name.match(/\p{Script=Han}/gu)?.at(-1) ?? [...name][0] ?? "?");

/** 一張活動票根。底色用第一個標籤的顏色。 */
export function ticket(e: { title: string; startsAt: string; tags: Tag[] }, href: string, options: { stamp?: Child; past?: boolean; lines: Child[] }) {
  const d = dateParts(e.startsAt);
  return h("a", { className: `ticket${e.tags[0] ? ` c${e.tags[0].color}` : ""}${options.past ? " past" : ""}`, href },
    h("div", { className: "stub" }, h("span", {}, `${d.month}月`), h("strong", {}, String(d.day)), h("span", {}, d.weekday)),
    h("div", { className: "ticket-body" },
      h("div", { className: "ticket-top" }, h("h2", {}, e.title), options.stamp ?? null),
      h("p", { className: "ticket-time" }, h("strong", {}, (d.far ? `${d.year} 年　` : "") + d.time), !options.past && d.countdown ? h("span", {}, d.countdown) : null),
      ...options.lines.map((line) => (typeof line === "string" && line ? h("p", { className: "muted small" }, line) : line || null)),
      tagRow(e.tags)));
}

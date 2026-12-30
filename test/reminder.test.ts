import { beforeEach, expect, it } from "vitest";
import wrangler from "../wrangler.jsonc?raw";
import worker, { REMINDER_CRON } from "../src/index";
import { pushReminders } from "../src/line/outbox";
import { handleEvents } from "../src/line/webhook";
import { parseTaipei } from "../src/time";
import { DAY, env, form, groupMessage, line, login, openEvent, reset, say } from "./helpers";

beforeEach(reset);

const at = (value: string) => parseTaipei(value)!;
const EVENING = at("2099-01-02T20:00");

/** 開一場 2099/1/3 19:30 的活動，小安報名 */
async function joined(over: object = {}, groupId = "G1") {
  const id = await openEvent(over, groupId);
  await say("Ua", `報名 ${id}`, groupId);
  return id;
}
/** 某個時間有人在群組聊天，回傳 BOT 的回覆 */
async function chat(now: number, message = "哈囉", groupId = "G1") {
  const before = line.replies.length;
  await handleEvents(env, [groupMessage("Ub", message, groupId)] as any, now);
  return JSON.stringify(line.replies.slice(before).flatMap((r) => r.messages));
}

it("前一天中午起，有人說話就用免費回覆提醒一次，之後不再推播", async () => {
  const id = await joined();
  expect(await chat(at("2099-01-02T11:59"))).toBe("[]");
  const said = await chat(at("2099-01-02T12:00"));
  expect(said).toContain("明天 19:30「羽球」");
  expect(said).toContain(`取消 ${id}`);
  expect(await chat(at("2099-01-02T12:01"))).toBe("[]");
  await pushReminders(env, EVENING);
  expect(line.pushes).toHaveLength(0);
});

it("晚上還沒提醒到才推播；同群組合併成一次，不同群組分開", async () => {
  await joined({ title: "羽球" });
  await joined({ title: "宵夜", startsAt: "2099-01-03T22:00" });
  await joined({ title: "唱歌" }, "G2");
  await joined({ title: "後天的", startsAt: "2099-01-04T00:00" });
  await pushReminders(env, EVENING);
  expect(line.pushes.map((p) => p.to).sort()).toEqual(["G1", "G2"]);
  const g1 = line.pushes.find((p) => p.to === "G1")!;
  expect(g1.messages[0].text).toContain("明天 19:30「羽球」\n明天 22:00「宵夜」");
  expect(g1.messages[1].altText).toBe("提醒：明天 19:30「羽球」等 2 場");
  expect(JSON.stringify(g1)).not.toMatch(/唱歌|後天的/);
  await pushReminders(env, EVENING + 600_000);
  expect(line.pushes).toHaveLength(2);
});

it("推播失敗會用同一個識別碼重試；當天有人說話也會補上", async () => {
  await joined();
  line.pushStatus = 429;
  await pushReminders(env, EVENING);
  await pushReminders(env, EVENING + 600_000);
  expect(line.pushes).toHaveLength(2);
  expect(line.pushes[0]!.key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(line.pushes[1]!.key).toBe(line.pushes[0]!.key);
  expect(await chat(at("2099-01-03T10:00"))).toContain("今天 19:30「羽球」");
  // 409 代表之前其實已經送達
  await env.DB.prepare("UPDATE events SET reminded_day = NULL").run();
  line.pushStatus = 409;
  await pushReminders(env, EVENING);
  await pushReminders(env, EVENING);
  expect(line.pushes).toHaveLength(3);
});

it("免費回覆失敗時，提醒會保留", async () => {
  await joined();
  line.failReply = true;
  await chat(at("2099-01-02T13:00"));
  line.failReply = false;
  expect(await chat(at("2099-01-02T13:01"))).toContain("活動提醒");
});

it("沒人報名、已取消、已開始、剛開的團、BOT 已離開的群組都不提醒", async () => {
  await openEvent({ title: "沒人" });
  const cancelled = await joined({ title: "取消" });
  await (await login("Ua"))("POST", `/events/${cancelled}/cancel`);
  await env.DB.prepare("DELETE FROM group_notices").run();
  const late = await joined({ title: "剛開的" });
  await env.DB.prepare("UPDATE events SET created_at = ?2 WHERE id = ?1").bind(late, at("2099-01-02T12:00")).run();
  await joined({ title: "離開" }, "G2");
  await env.DB.prepare("UPDATE chat_groups SET active = 0 WHERE group_id = 'G2'").run();
  await pushReminders(env, EVENING);
  expect(line.pushes).toHaveLength(0);
  await joined({ title: "開始了" });
  expect(await chat(at("2099-01-03T19:30"))).toBe("[]");
});

it("只改時間不重複提醒，改到別天會再提醒", async () => {
  const id = await joined();
  await pushReminders(env, EVENING);
  const host = await login("Ua");
  await host("PUT", `/events/${id}`, form({ startsAt: "2099-01-03T21:00" }));
  await pushReminders(env, EVENING);
  expect(line.pushes).toHaveLength(1);
  await host("PUT", `/events/${id}`, form({ startsAt: "2099-01-10T19:30" }));
  await pushReminders(env, at("2099-01-09T20:00"));
  expect(line.pushes).toHaveLength(2);
  // 還沒通知的異動，順便用同一次推播帶出
  expect(line.pushes[1]!.messages[0].text).toContain("有更新");
});

it("只有提醒的排程會推播，而且排程設定一致", async () => {
  expect(wrangler).toContain(`"${REMINDER_CRON}"`);
  await joined();
  // 排程用的是真實時間：把活動搬到今天的最後一刻，昨天中午起就該提醒
  const tomorrow = (Math.floor((Date.now() + 8 * 3_600_000) / DAY) + 1) * DAY - 8 * 3_600_000;
  await env.DB.prepare("UPDATE events SET created_at = 0, starts_at = ?1").bind(tomorrow - 1).run();
  await worker.scheduled({ cron: "30 19 * * *" }, env);
  expect(line.pushes).toHaveLength(0);
  await worker.scheduled({ cron: REMINDER_CRON }, env);
  expect(line.pushes).toHaveLength(1);
});

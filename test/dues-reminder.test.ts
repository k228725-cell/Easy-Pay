import { beforeEach, expect, it } from "vitest";
import { pushReminders } from "../src/line/outbox";
import { handleEvents } from "../src/line/webhook";
import { parseTaipei } from "../src/time";
import { env, groupMessage, line, login, openEvent, reset, say } from "./helpers";

beforeEach(reset);

const at = (value: string) => parseTaipei(value)!;
/** 都在 2099/3/1 晚上結算；第 3 天是 3/4，第 10 天是 3/11 */
const SETTLED = at("2099-03-01T23:30");

const settledAt = (id: number, time: number) =>
  env.DB.prepare("UPDATE bills SET settled_at = ?2 WHERE event_id = ?1").bind(id, time).run();

/** 小安先付 300 元，小寶、小成各欠 100 元，已結算 */
async function settled(title = "羽球", groupId = "G1") {
  const id = await openEvent({ title }, groupId);
  for (const user of ["Ua", "Ub", "Uc"]) await say(user, `報名 ${id}`, groupId);
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, Date.now() - 1000).run();
  const host = await login("Ua");
  const path = `/events/${id}/bill`;
  const { body } = await host("POST", path);
  await host("POST", `${path}/expenses`, { title: "場地", amount: "300", split: "everyone", shares: [], payerId: body.people[0].id });
  const { body: book } = await host("POST", `${path}/settle`);
  await settledAt(id, SETTLED);
  await env.DB.prepare("DELETE FROM group_notices").run();
  return { id, host, path, transfers: book.transfers.map((t: any) => t.id) as number[] };
}
async function chat(now: number, groupId = "G1") {
  const before = line.replies.length;
  await handleEvents(env, [groupMessage("Ub", "哈囉", groupId)] as any, now);
  return JSON.stringify(line.replies.slice(before).flatMap((r) => r.messages));
}

it("第 3 天中午起用免費回覆提醒一次，第 10 天再一次，不寫名字和金額", async () => {
  await settled();
  expect(await chat(at("2099-03-04T11:59"))).toBe("[]");
  const said = await chat(at("2099-03-04T12:00"));
  expect(said).toContain("「羽球」還有 2 筆沒付");
  expect(said).toContain("p=dues");
  expect(said).not.toMatch(/小安|小寶|小成|100|300/);
  await pushReminders(env, at("2099-03-04T20:00"));
  expect(await chat(at("2099-03-11T11:59"))).toBe("[]");
  expect(line.pushes).toHaveLength(0);
  expect(await chat(at("2099-03-11T12:00"))).toContain("待繳提醒");
  expect(await chat(at("2099-03-14T12:00"))).toBe("[]");
});

it("晚上才推播；同群組合併，不同群組分開，兩次提醒的識別碼不同", async () => {
  await settled("羽球");
  await settled("宵夜");
  await settled("唱歌", "G2");
  await pushReminders(env, at("2099-03-04T20:00"));
  await pushReminders(env, at("2099-03-04T20:10"));
  expect(line.pushes.map((p) => p.to).sort()).toEqual(["G1", "G2"]);
  const g1 = line.pushes.find((p) => p.to === "G1")!;
  expect(g1.messages).toHaveLength(1);
  expect(JSON.stringify(g1)).toMatch(/羽球.*宵夜/);
  expect(JSON.stringify(g1)).not.toContain("唱歌");
  await pushReminders(env, at("2099-03-11T20:00"));
  expect(line.pushes).toHaveLength(4);
  expect(new Set(line.pushes.map((p) => p.key)).size).toBe(4);
});

it("和活動提醒合併成一次推播，活動卡片放最後", async () => {
  await settled();
  const id = await openEvent({ title: "爬山", startsAt: "2099-03-05T09:00" });
  await say("Ub", `報名 ${id}`);
  await pushReminders(env, at("2099-03-04T20:00"));
  expect(line.pushes).toHaveLength(1);
  expect(line.pushes[0]!.messages.map((m) => m.altText ?? m.type)).toEqual(["待繳提醒", "text", "提醒：明天 09:00「爬山」"]);
});

it("送失敗會保留並用同一個識別碼重試", async () => {
  await settled();
  line.failReply = true;
  await chat(at("2099-03-04T13:00"));
  line.failReply = false;
  line.pushStatus = 429;
  await pushReminders(env, at("2099-03-04T20:00"));
  await pushReminders(env, at("2099-03-04T20:10"));
  expect(line.pushes).toHaveLength(2);
  expect(line.pushes[1]!.key).toBe(line.pushes[0]!.key);
  expect(await chat(at("2099-03-05T09:00"))).toContain("待繳提醒");
  // 補送的是第 3 天那次，第 10 天照常
  expect(await chat(at("2099-03-05T09:01"))).toBe("[]");
  expect(await chat(at("2099-03-11T12:00"))).toContain("待繳提醒");
});

it("標記已付款就不算；全部付了、結算太久、BOT 已離開都不提醒", async () => {
  const paid = await settled("付清");
  const mark = (id: number) => paid.host("PUT", `${paid.path}/transfers/${id}`, { paid: true });
  await mark(paid.transfers[0]!);
  await settled("離開", "G2");
  await env.DB.prepare("UPDATE chat_groups SET active = 0 WHERE group_id = 'G2'").run();
  line.pushStatus = 429;
  await pushReminders(env, at("2099-03-04T20:00"));
  expect(line.pushes).toHaveLength(1);
  expect(JSON.stringify(line.pushes[0])).toContain("還有 1 筆沒付");
  await mark(paid.transfers[1]!);
  await pushReminders(env, at("2099-03-04T20:10"));
  expect(line.pushes).toHaveLength(1);
  await settled("很久以前");
  await pushReminders(env, at("2099-03-20T20:00"));
  expect(line.pushes).toHaveLength(1);
});

it("改回記帳中不提醒，重新結算後從頭算", async () => {
  const { id, host, path } = await settled();
  expect(await chat(at("2099-03-04T12:00"))).toContain("待繳提醒");
  await host("POST", `${path}/reopen`);
  await env.DB.prepare("DELETE FROM group_notices").run();
  expect(await chat(at("2099-03-11T12:00"))).toBe("[]");
  await host("POST", `${path}/settle`);
  await settledAt(id, at("2099-03-12T10:00"));
  await env.DB.prepare("DELETE FROM group_notices").run();
  expect(await chat(at("2099-03-15T11:59"))).toBe("[]");
  expect(await chat(at("2099-03-15T12:00"))).toContain("待繳提醒");
});

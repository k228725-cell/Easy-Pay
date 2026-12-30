import { beforeEach, expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";
import { loadBills } from "../src/domain/bill";
import { parseTaipei } from "../src/time";
import { env, groupMessage, line, login, openEvent, reset, say, webhook } from "./helpers";

beforeEach(reset);

type Api = Awaited<ReturnType<typeof login>>;

/** 小安主揪一場 2020 年 5 月的活動，joins 是報名的人 */
async function past(title: string, when: string, joins: string[], over: object = {}, groupId = "G1") {
  const id = await openEvent({ title, ...over }, groupId);
  for (const user of joins) await say(user, `報名 ${id}`, groupId);
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, parseTaipei(when)).run();
  return id;
}
async function bill(host: Api, id: number, amount: number, settle = true) {
  const { people } = (await host("POST", `/events/${id}/bill`)).body;
  await host("POST", `/events/${id}/bill/expenses`, { title: "場地", amount, payerId: people[0].id, split: "everyone", shares: [] });
  if (settle) await host("POST", `/events/${id}/bill/settle`);
}
const report = async (user: string, month = "2020-05") => (await (await login(user))("GET", `/report?month=${month}`)).body;

it("統計場次與花費；記帳中的另外列", async () => {
  const host = await login("Ua");
  await bill(host, await past("羽球", "2020-05-02T19:00", ["Ua", "Ub"], { tags: ["羽球", "戶外"] }), 300);
  await bill(host, await past("羽球二", "2020-05-09T19:00", ["Ua", "Ub"], { tags: ["羽球"] }), 500);
  await bill(host, await past("唱歌", "2020-05-16T19:00", ["Ua", "Ub", "Uc"], { tags: ["KTV"] }), 900, false);
  await past("散步", "2020-05-20T19:00", ["Ub"]);

  const a = await report("Ua");
  expect(a).toMatchObject({ month: "2020-05", prev: "2020-04", next: "2020-06", joined: 3, hosted: 4, spent: 400, pending: 300 });
  expect(a.events.map((e: any) => [e.title, e.joined, e.spent, e.total, e.bill])).toEqual([
    ["散步", false, null, null, "none"], ["唱歌", true, 300, 900, "open"], ["羽球二", true, 250, 500, "settled"], ["羽球", true, 150, 300, "settled"],
  ]);
  const b = await report("Ub");
  expect(b).toMatchObject({ joined: 4, hosted: 0, spent: 400, pending: 300 });
  // 只算第一個標籤；沒標籤的排最後，加起來等於總數
  expect(b.tags.map((t: any) => [t.tag?.name ?? null, t.count, t.spent])).toEqual([["羽球", 2, 400], ["KTV", 1, 0], [null, 1, 0]]);
});

it("不是主揪就看不到全場花費，也不外洩 LINE userId", async () => {
  await bill(await login("Ua"), await past("羽球", "2020-05-02T19:00", ["Ua", "Ub", "Uc"]), 3333);
  const b = await report("Ub");
  expect(b.events[0]).toMatchObject({ host: false, spent: 1111, total: null, canBill: true });
  expect(JSON.stringify(b)).not.toMatch(/3333|小成|"U[abc]"|"G1"/);
  await say("Ud", "說明");
  expect(await report("Ud")).toMatchObject({ joined: 0, spent: 0, events: [], tags: [] });
});

it("出席以帳上名單為準：沒來的不算，臨時到場的算", async () => {
  const host = await login("Ua");
  const id = await past("羽球", "2020-05-02T19:00", ["Ua", "Ub"]);
  await say("Uc", "說明");
  const { people, candidates } = (await host("POST", `/events/${id}/bill`)).body;
  await host("DELETE", `/events/${id}/bill/people/${people.find((p: any) => p.name === "小寶").id}`);
  await host("POST", `/events/${id}/bill/people`, { key: candidates.find((c: any) => c.name === "小成").key });
  expect(await report("Ub")).toMatchObject({ joined: 0, spent: 0 });
  expect(await report("Uc")).toMatchObject({ joined: 1 });
});

it("月份用台北時間切；未開始、取消、候補的不算", async () => {
  await past("月初", "2020-05-01T00:00", ["Ub"]);
  await past("月底", "2020-05-31T23:59", ["Ub"]);
  await past("六月", "2020-06-01T00:00", ["Ub"]);
  await past("額滿", "2020-05-10T10:00", ["Ua", "Ub"], { capacity: "1" });
  const cancelled = await openEvent({ title: "取消" });
  await (await login("Ua"))("POST", `/events/${cancelled}/cancel`);
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(cancelled, parseTaipei("2020-05-05T10:00")).run();
  await openEvent({ title: "未來" });
  await say("Ub", `報名 ${cancelled + 1}`);
  expect((await report("Ub")).events.map((e: any) => e.title)).toEqual(["月底", "月初"]);
  expect((await report("Ub", "2099-01")).events).toEqual([]);
  expect((await (await login("Ub"))("GET", "/report?month=2020-13")).status).toBe(400);
});

it("離開群組後，上了帳的活動和花費還在", async () => {
  await bill(await login("Ua"), await past("羽球", "2020-05-02T19:00", ["Ua", "Ub"]), 300);
  await past("沒開帳", "2020-05-03T19:00", ["Ub"]);
  await webhook([{ ...groupMessage("Ub", ""), type: "memberLeft", left: { members: [{ userId: "Ub" }] } }]);
  const b = await report("Ub");
  expect(b).toMatchObject({ joined: 1, spent: 150 });
  expect(b.events.map((e: any) => e.title)).toEqual(["羽球"]);
});

it("一次讀多場的帳，各場不會混在一起", async () => {
  const host = await login("Ua");
  const a = await past("一", "2020-05-02T19:00", ["Ua", "Ub"]);
  const b = await past("二", "2020-05-03T19:00", ["Ua", "Uc"]);
  await bill(host, a, 100);
  await bill(host, b, 200);
  const bills = await loadBills(env.DB, [a, b, 9999]);
  expect([...bills.keys()].sort()).toEqual([a, b]);
  expect(bills.get(a)!.people.map((p) => p.name)).toEqual(["小安", "小寶"]);
  expect(bills.get(b)!).toMatchObject({ eventId: b, expenses: [{ amount: 200 }], transfers: [{ amount: 100 }] });
  expect((await loadBills(env.DB, [])).size).toBe(0);
});

it("月報指令不顯示金額，只給連結", async () => {
  expect(parseCommand("月報")).toEqual({ type: "report" });
  expect(parseCommand("看月報")).toBeNull();
  expect(JSON.stringify(await say("Ua", "月報"))).toContain("p=report");
  const before = line.replies.length;
  await webhook([{ ...groupMessage("Ua", "月報"), source: { type: "user", userId: "Ua" } }]);
  expect(JSON.stringify(line.replies[before])).toContain("p=report");
});

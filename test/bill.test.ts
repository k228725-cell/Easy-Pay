import { beforeEach, expect, it } from "vitest";
import { changeBill, loadBill } from "../src/domain/bill";
import { env, form, groupMessage, line, login, openEvent, reset, say, webhook } from "./helpers";

beforeEach(reset);

type Api = Awaited<ReturnType<typeof login>>;
const start = (id: number) => env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, Date.now() - 1000).run();

/** 小安主揪；小安、小寶、小成報名後活動開始並開帳 */
async function openBill(joins: [string, string][] = [["Ua", ""], ["Ub", ""], ["Uc", ""]]) {
  const id = await openEvent();
  for (const [user, extra] of joins) await say(user, `報名 ${id}${extra}`);
  await start(id);
  const host = await login("Ua");
  const res = await host("POST", `/events/${id}/bill`);
  expect(res.status).toBe(200);
  const pid = (name: string, book = res.body) => book.people.find((p: any) => p.name === name).id as number;
  return { id, host, path: `/events/${id}/bill`, pid, book: res.body };
}
const expense = (api: Api, path: string, over: object) =>
  api("POST", `${path}/expenses`, { title: "場地", amount: "300", split: "everyone", shares: [], ...over });
const flows = (book: any) => book.transfers.map((t: any) => `${t.from}>${t.to}:${t.amount}:${t.status}`);

it("活動開始後主揪才能開帳，並帶入確定參加的人", async () => {
  const id = await openEvent({ capacity: "3" });
  await say("Ua", `報名 ${id}`);
  await say("Ub", `報名 ${id} +1`);
  await say("Uc", `報名 ${id}`); // 候補
  const host = await login("Ua");
  expect((await host("POST", `/events/${id}/bill`)).status).toBe(409);
  await start(id);
  expect((await host("GET", `/events/${id}/bill`)).body).toMatchObject({ state: "none", started: true });
  const { body } = await host("POST", `/events/${id}/bill`);
  expect(body.people.map((p: any) => [p.name, p.guests])).toEqual([["小安", 0], ["小寶", 1]]);
  expect(body.candidates.map((c: any) => c.name)).toEqual(["小成"]);
});

it("重複開帳不會把移除的人加回來", async () => {
  const { host, path, pid } = await openBill();
  await host("DELETE", `${path}/people/${pid("小成")}`);
  expect((await host("POST", path)).body.people).toHaveLength(2);
});

it("四種分攤方式，帶朋友的人算好幾份", async () => {
  const { host, path, pid } = await openBill([["Ua", ""], ["Ub", " +1"], ["Uc", ""]]);
  const [a, b, c] = [pid("小安"), pid("小寶"), pid("小成")];
  await expense(host, path, { amount: "400", payerId: a });
  await expense(host, path, { amount: "300", payerId: a, split: "equal", shares: [[b], [c]] });
  await expense(host, path, { amount: "100", payerId: b, split: "shares", shares: [[a, 3], [c, 1]] });
  const { body } = await expense(host, path, { amount: "50", payerId: c, split: "fixed", shares: [[a, 20], [b, 30]] });
  expect(body.total).toBe(850);
  expect(body.people.map((p: any) => [p.name, p.paid, p.owed])).toEqual([["小安", 700, 195], ["小寶", 100, 430], ["小成", 50, 225]]);
});

it("結算、付款、收款，並鎖定金額", async () => {
  const { id, host, path, pid } = await openBill();
  expect((await host("POST", `${path}/settle`)).status).toBe(400);
  await expense(host, path, { payerId: pid("小安") });
  const { body } = await host("POST", `${path}/settle`);
  expect(body.state).toBe("settled");
  expect(flows(body)).toEqual(["小寶>小安:100:unpaid", "小成>小安:100:unpaid"]);
  // 鎖定
  for (const [method, sub, data] of [
    ["POST", "/expenses", { title: "x", amount: "1", payerId: pid("小安"), split: "everyone" }], ["PUT", `/expenses/${body.expenses[0].id}`, {}],
    ["DELETE", `/expenses/${body.expenses[0].id}`], ["POST", "/people", { name: "阿明" }], ["PUT", `/people/${pid("小寶")}`, { guests: 1 }],
    ["DELETE", `/people/${pid("小寶")}`], ["POST", "/settle"],
  ] as [string, string, object?][]) {
    expect((await host(method, path + sub, data)).status, `${method} ${sub}`).toBe(409);
  }
  const bao = await login("Ub");
  const t = body.transfers[0].id;
  expect((await bao("PUT", `${path}/transfers/${t}`, { received: true })).status).toBe(403);
  expect((await bao("PUT", `${path}/transfers/${t}`, { paid: true })).body.transfers[0].status).toBe("paid");
  expect((await host("PUT", `${path}/transfers/${t}`, { received: true })).body.transfers[0].status).toBe("received");
  expect((await bao("PUT", `${path}/transfers/${t}`, { paid: false })).status).toBe(409);
  expect((await bao("GET", "/me/dues")).body.dues).toEqual([]);
  expect((await host("GET", "/me/dues")).body.dues).toMatchObject([{ eventId: id, other: "小成", amount: 100, iPay: false, status: "unpaid" }]);
});

it("成員只看得到自己的金額，也不能改帳", async () => {
  const { id, host, path, pid } = await openBill();
  await expense(host, path, { title: "場地", amount: "301", payerId: pid("小安") });
  await expense(host, path, { title: "小成的飲料", amount: "77", payerId: pid("小安"), split: "equal", shares: [[pid("小成")]] });
  const { body: settled } = await host("POST", `${path}/settle`);
  const bao = await login("Ub");
  const { body } = await bao("GET", path);
  expect(body.mine).toEqual({ guests: 0, paid: 0, owed: 100, items: [{ title: "場地", amount: 100 }], advances: [] });
  expect(flows(body)).toEqual(["小寶>小安:100:unpaid"]);
  for (const key of ["people", "expenses", "total", "candidates"]) expect(body).not.toHaveProperty(key);
  expect(JSON.stringify(body)).not.toMatch(/301|77|小成|"U[abc]"/);
  expect(JSON.stringify(settled)).not.toMatch(/"U[abc]"/);
  for (const sub of ["/settle", "/reopen", "/expenses", "/people"]) expect((await bao("POST", path + sub, {})).status).toBe(403);
  // 別人的款項當作不存在
  const other = settled.transfers.find((t: any) => t.from === "小成").id;
  expect((await bao("PUT", `${path}/transfers/${other}`, { paid: true })).status).toBe(404);
  // 同群組但沒參加的人
  await say("Ud", "說明");
  const outsider = await login("Ud");
  expect((await outsider("GET", path)).status).toBe(404);
  expect((await outsider("GET", `/events/${id}`)).body.canBill).toBe(false);
  expect((await bao("GET", `/events/${id}`)).body.canBill).toBe(true);
});

it("改回記帳中會保留付過的錢，重新結算只算差額，多付的退回", async () => {
  const { host, path, pid } = await openBill();
  const added = await expense(host, path, { amount: "300", payerId: pid("小安") });
  const first = (await host("POST", `${path}/settle`)).body;
  await (await login("Ub"))("PUT", `${path}/transfers/${first.transfers[0].id}`, { paid: true });
  const reopened = (await host("POST", `${path}/reopen`)).body;
  expect(reopened.state).toBe("open");
  expect(flows(reopened)).toEqual(["小寶>小安:100:paid"]);
  // 改帳期間不能標記，也不算待繳
  expect((await host("PUT", `${path}/transfers/${first.transfers[0].id}`, { received: true })).status).toBe(409);
  expect((await host("GET", "/me/dues")).body.dues).toEqual([]);
  // 付過錢的人不能從名單移除
  expect((await host("DELETE", `${path}/people/${pid("小寶")}`)).body.error).toContain("付款紀錄");

  const expensePath = `${path}/expenses/${added.body.expenses[0].id}`;
  await host("PUT", expensePath, { title: "場地", amount: "360", payerId: pid("小安"), split: "everyone" });
  expect(flows((await host("POST", `${path}/settle`)).body)).toEqual(["小寶>小安:100:paid", "小成>小安:120:unpaid", "小寶>小安:20:unpaid"]);
  await host("POST", `${path}/reopen`);
  await host("PUT", expensePath, { title: "場地", amount: "240", payerId: pid("小安"), split: "everyone" });
  expect(flows((await host("POST", `${path}/settle`)).body)).toEqual(["小寶>小安:100:paid", "小成>小安:60:unpaid", "小成>小寶:20:unpaid"]);
});

it("名單：加群組成員、加沒有 LINE 的人、改朋友人數、擋掉還在用的人", async () => {
  const { host, path, pid, book } = await openBill([["Ua", ""], ["Ub", ""]]);
  await say("Uc", "說明");
  const { candidates } = (await host("GET", path)).body;
  expect(candidates.map((c: any) => c.name)).toEqual(["小成"]);
  expect((await host("POST", `${path}/people`, { key: candidates[0].key })).body.people).toHaveLength(3);
  expect((await host("POST", `${path}/people`, { key: candidates[0].key })).status).toBe(400);
  expect((await host("POST", `${path}/people`, { key: 999 })).status).toBe(400);
  const added = (await host("POST", `${path}/people`, { name: "阿明" })).body;
  expect((await host("POST", `${path}/people`, { name: "阿明" })).status).toBe(400);
  expect((await host("PUT", `${path}/people/${pid("小寶")}`, { guests: 11 })).status).toBe(400);
  await host("PUT", `${path}/people/${pid("小寶")}`, { guests: 1 });
  await expense(host, path, { amount: "500", payerId: pid("阿明", added) });
  expect((await host("DELETE", `${path}/people/${pid("阿明", added)}`)).body.error).toContain("場地");
  const { body } = await host("POST", `${path}/settle`);
  expect(flows(body)).toEqual(["小寶>阿明:200:unpaid", "小安>阿明:100:unpaid", "小成>阿明:100:unpaid"]);
  // 沒有 LINE 的人由主揪代為確認
  expect((await host("PUT", `${path}/transfers/${body.transfers[0].id}`, { received: true })).status).toBe(200);
  expect(book.people).toHaveLength(2);
});

it("同時按兩次結算，款項不會重複", async () => {
  const { host, path, pid } = await openBill();
  await expense(host, path, { payerId: pid("小安") });
  const results = await Promise.all([1, 2, 3].map(() => host("POST", `${path}/settle`)));
  expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  expect((await host("GET", path)).body.transfers).toHaveLength(2);
});

it("讀取後帳被改過，舊畫面的修改整批取消", async () => {
  const { id, host, path, pid } = await openBill();
  const stale = (await loadBill(env.DB, id))!;
  await expense(host, path, { payerId: pid("小安") });
  expect(await changeBill(env.DB, stale, [env.DB.prepare("DELETE FROM expenses")])).toBe(false);
  expect((await host("GET", path)).body.expenses).toHaveLength(1);
});

it("開帳後不能取消活動，也不能改到未來", async () => {
  const { id, host } = await openBill();
  expect((await host("GET", `/events/${id}`)).body).toMatchObject({ canEdit: true, canCancel: false });
  expect((await host("POST", `/events/${id}/cancel`)).status).toBe(409);
  expect((await host("PUT", `/events/${id}`, form())).status).toBe(409);
});

it("離開群組後仍看得到自己的帳與待繳", async () => {
  const { id, host, path, pid } = await openBill();
  await expense(host, path, { payerId: pid("小安") });
  await host("POST", `${path}/settle`);
  await webhook([{ ...groupMessage("Ub", ""), type: "memberLeft", left: { members: [{ userId: "Ub" }] } }]);
  const bao = await login("Ub");
  expect((await bao("GET", `/events/${id}`)).status).toBe(404);
  expect((await bao("GET", path)).body.mine.owed).toBe(100);
  expect((await bao("GET", "/me/dues")).body.dues).toMatchObject([{ other: "小安", amount: 100, iPay: true }]);
  expect((await bao("GET", "/me/events")).body.past).toMatchObject([{ id, host: false, canBill: true, bill: "settled" }]);
});

it("我的活動列出最近結束的活動", async () => {
  const id = await openEvent();
  await say("Ub", `報名 ${id}`);
  await say("Ud", "說明");
  await start(id);
  const past = async (user: string) => (await (await login(user))("GET", "/me/events")).body.past;
  expect(await past("Ua")).toMatchObject([{ id, host: true, canBill: true, bill: "none" }]);
  expect(await past("Ub")).toMatchObject([{ id, host: false, canBill: false, bill: "none" }]);
  expect(await past("Ud")).toEqual([]);
});

it("群組裡不顯示金額，私訊才有；結算會通知群組", async () => {
  const { id, host, path, pid } = await openBill();
  await expense(host, path, { amount: "3333", payerId: pid("小安") });
  await host("POST", `${path}/settle`);
  const replies = await say("Ub", "我的待繳");
  expect(JSON.stringify(replies)).toContain("結算好了");
  expect(JSON.stringify(replies)).not.toMatch(/1,?111/);
  expect(JSON.stringify(await say("Ub", `拆帳 ${id}`))).toContain(`p=bill&e=${id}`);
  const before = line.replies.length;
  await webhook([{ ...groupMessage("Ub", "我的待繳"), source: { type: "user", userId: "Ub" } }]);
  expect(JSON.stringify(line.replies[before])).toContain("要付 1 筆，共 1,111 元");
});

it("還沒開始的活動不能用指令拆帳；別的群組看不到", async () => {
  const id = await openEvent();
  expect((await say("Ua", `拆帳 ${id}`))[0].text).toContain("活動開始後才能拆帳");
  expect((await say("Ua", `拆帳 ${id}`, "G2"))[0].text).toContain("找不到這個活動");
});

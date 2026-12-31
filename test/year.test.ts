import { beforeEach, expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";
import { parseTaipei } from "../src/time";
import { env, groupLink, groupMessage, line, login, openEvent, reset, say, webhook } from "./helpers";

beforeEach(reset);

type Api = Awaited<ReturnType<typeof login>>;

/** 小安主揪一場已經開始的活動，joins 是報名的人 */
async function past(title: string, when: string, joins: string[], over: object = {}, groupId = "G1") {
  const id = await openEvent({ title, ...over }, groupId);
  for (const user of joins) {
    const [name, guests] = user.split("+");
    await say(name!, `報名 ${id}${guests ? ` +${guests}` : ""}`, groupId);
  }
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, parseTaipei(when)).run();
  return id;
}
async function bill(host: Api, id: number, amount: number, settle = true) {
  const { people } = (await host("POST", `/events/${id}/bill`)).body;
  await host("POST", `/events/${id}/bill/expenses`, { title: "場地", amount, payerId: people[0].id, split: "everyone", shares: [] });
  if (settle) await host("POST", `/events/${id}/bill/settle`);
}
const yearly = async (user: string, year = "2020") => (await (await login(user))("GET", `/report/year?year=${year}`)).body;
const recap = async (user: string, year = "2020", g?: string) => (await login(user))("GET", `/recap?year=${year}&g=${g ?? (await groupLink())}`);

it("個人年報：每月場次與花費加起來等於全年，年份用台北時間切", async () => {
  const host = await login("Ua");
  await bill(host, await past("元旦", "2020-01-01T00:00", ["Ua", "Ub"], { tags: ["爬山"] }), 200);
  await bill(host, await past("羽球", "2020-05-02T19:00", ["Ua", "Ub"], { tags: ["羽球"] }), 300);
  await bill(host, await past("記帳中", "2020-05-09T19:00", ["Ua", "Ub"]), 100, false);
  await past("跨年", "2020-12-31T23:59", ["Ub"]);
  await past("前一年", "2019-12-31T23:59", ["Ub"]);
  await past("後一年", "2021-01-01T00:00", ["Ub"]);

  const b = await yearly("Ub");
  expect(b).toMatchObject({ year: "2020", prev: "2019", next: "2021", joined: 4, hosted: 0, spent: 250, pending: 50 });
  expect(b.months).toHaveLength(12);
  expect(b.months.filter((m: any) => m.joined)).toEqual([
    { month: "2020-01", joined: 1, spent: 100 }, { month: "2020-05", joined: 2, spent: 150 }, { month: "2020-12", joined: 1, spent: 0 },
  ]);
  expect(await yearly("Ua")).toMatchObject({ joined: 3, hosted: 4 });
  for (const bad of ["20", "abcd", "2020-01", "0000", "9999"]) expect((await (await login("Ua"))("GET", `/report/year?year=${bad}`)).status).toBe(400);
});

it("年報列出自己的群組，附上的代碼可以打開群組回顧，不外洩 LINE ID", async () => {
  await past("羽球", "2020-05-02T19:00", ["Ub"]);
  const b = await yearly("Ub");
  expect(b.groups.map((g: any) => g.name)).toEqual(["羽球團"]);
  expect(JSON.stringify(b)).not.toMatch(/"U[abc]"|"G1"/);
  expect((await recap("Ub", "2020", b.groups[0].g)).body).toMatchObject({ name: "羽球團", count: 1 });
  await webhook([{ ...groupMessage("Ub", ""), type: "memberLeft", left: { members: [{ userId: "Ub" }] } }]);
  expect((await yearly("Ub")).groups).toEqual([]);
});

it("群組回顧：場次、人次、排名與類別，完全不含金額", async () => {
  await bill(await login("Ua"), await past("羽球", "2020-05-02T19:00", ["Ua", "Ub+2"], { tags: ["羽球"] }), 7777);
  await past("羽球二", "2020-05-09T19:00", ["Ub", "Uc"], { tags: ["羽球", "戶外"] });
  await past("唱歌", "2020-08-01T19:00", ["Ub"], { tags: ["KTV"] });
  await past("沒人來", "2020-09-01T19:00", []);
  await past("別群組", "2020-05-03T19:00", ["Ua"], {}, "G2");

  const { body } = await recap("Uc");
  expect(body).toMatchObject({ count: 3, visits: 7, mine: 1, biggest: { title: "羽球", headcount: 4 }, months: [0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0] });
  expect(body.attendees).toEqual([
    { name: "小寶", count: 3, rank: 1, me: false }, { name: "小安", count: 1, rank: 2, me: false }, { name: "小成", count: 1, rank: 2, me: true },
  ]);
  expect(body.hosts).toEqual([{ name: "小安", count: 3, rank: 1, me: false }]);
  expect(body.tags.map((t: any) => [t.tag?.name, t.count])).toEqual([["羽球", 2], ["KTV", 1]]);
  expect(JSON.stringify(body)).not.toMatch(/7777|spent|amount|"U[abc]"|"G1"|別群組|沒人來/);
});

it("開過帳的以帳上名單為準；沒用 LINE 的人算人次但不排名", async () => {
  const host = await login("Ua");
  const id = await past("羽球", "2020-05-02T19:00", ["Ua", "Ub"]);
  const { people } = (await host("POST", `/events/${id}/bill`)).body;
  await host("DELETE", `/events/${id}/bill/people/${people.find((p: any) => p.name === "小寶").id}`);
  await host("POST", `/events/${id}/bill/people`, { name: "路人" });
  const { body } = await recap("Ub");
  expect(body).toMatchObject({ count: 1, visits: 2, mine: 0 });
  expect(body.attendees.map((p: any) => p.name)).toEqual(["小安"]);
});

it("不在群組裡、代碼過期或亂填，都看不到回顧", async () => {
  await past("羽球", "2020-05-02T19:00", ["Ua"]);
  const g = await groupLink();
  line.members.delete("Uc");
  line.members.set("Ux", "外人");
  const outsider = await login("Ux");
  line.members.delete("Ux");
  expect((await outsider("GET", `/recap?year=2020&g=${g}`)).status).toBe(403);
  expect((await recap("Ua", "2020", "x.y")).status).toBe(403);
  expect((await recap("Ua", "2020", await groupLink("G1", Date.now() - 1))).status).toBe(403);
  expect((await recap("Ua", "20x0")).status).toBe(400);
});

it("年報、年度回顧指令只給連結；私訊的年度回顧改開個人年報", async () => {
  expect(parseCommand("年報")).toEqual({ type: "year" });
  expect(parseCommand("年度回顧")).toEqual({ type: "recap" });
  expect(JSON.stringify(await say("Ua", "年報"))).toContain("p=year");
  expect(JSON.stringify(await say("Ua", "年度回顧"))).toMatch(/p=recap&g=/);
  for (const text of ["年報", "年度回顧"]) {
    const before = line.replies.length;
    await webhook([{ ...groupMessage("Ua", text), source: { type: "user", userId: "Ua" } }]);
    expect(JSON.stringify(line.replies[before])).toContain("p=year");
  }
});

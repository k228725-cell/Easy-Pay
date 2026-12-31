import { beforeEach, expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";
import { parseTaipei, sameTimeNextWeek, toTaipeiInput } from "../src/time";
import { DAY, env, login, openEvent, reset, say } from "./helpers";

beforeEach(reset);

it("日期帶之後最近的同一個星期幾，至少晚一週", () => {
  const next = (from: string, now: string) => toTaipeiInput(sameTimeNextWeek(parseTaipei(from)!, parseTaipei(now)!));
  expect(next("2026-12-30T19:30", "2026-12-31T10:00")).toBe("2027-01-06T19:30");
  // 還沒開始的活動也是往後一週
  expect(next("2027-01-06T19:30", "2026-12-31T10:00")).toBe("2027-01-13T19:30");
  // 剛好滿一週時，要晚於現在
  expect(next("2026-12-24T19:30", "2026-12-31T19:29")).toBe("2026-12-31T19:30");
  expect(next("2026-12-24T19:30", "2026-12-31T19:30")).toBe("2027-01-07T19:30");
  expect(next("2026-01-01T19:30", "2026-12-31T10:00")).toBe("2026-12-31T19:30");
});

it("其他成員也能照舊活動再開一團，成為新主揪，報名名單不帶過去", async () => {
  const id = await openEvent({ capacity: "8", fee: "0", note: "帶水", tags: ["羽球", "運動"] });
  await say("Ua", `報名 ${id}`);
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, Date.now() - DAY).run();
  await say("Ub", "說明");
  const api = await login("Ub");
  const { status, body } = await api("GET", `/events/${id}/repeat`);
  expect(status).toBe(200);
  expect(body).toMatchObject({ name: "羽球團", title: "羽球", location: "三重體育館", capacity: 8, fee: 0, note: "帶水" });
  expect(body.tags.map((t: any) => t.name)).toEqual(["羽球", "運動"]);
  expect(JSON.stringify(body)).not.toMatch(/"(U[ab]|G1)"/);
  // 照表單的格式原封不動送出
  const created = await api("POST", "/events", { ...body, capacity: "8", fee: "0", tags: body.tags.map((t: any) => t.name) });
  expect(created.status).toBe(201);
  const copy = (await api("GET", `/events/${created.body.id}`)).body;
  expect(copy).toMatchObject({ title: "羽球", startsAt: body.startsAt, host: "小寶", headcount: 0, mine: null, canEdit: true, started: false, fee: 0 });
  expect(copy.tags).toEqual(body.tags);
});

it("群組外的人不能用", async () => {
  const id = await openEvent();
  expect((await (await login("Ud"))("GET", `/events/${id}/repeat`)).status).toBe(404);
  expect((await (await login("Ua"))("GET", "/events/999/repeat")).status).toBe(404);
});

it("再開 12 給填好的表單連結；取消的也能再開，別的群組的不行", async () => {
  expect(parseCommand("再開 12")).toEqual({ type: "repeat", id: 12 });
  expect(parseCommand("再開")).toBeNull();
  expect(parseCommand("再開 12 +1")).toBeNull();
  const id = await openEvent();
  const card = JSON.stringify(await say("Ub", `再開 ${id}`));
  expect(card).toContain("再開一團：羽球");
  expect(card).toMatch(new RegExp(`p=new&from=${id}&g=`));
  await (await login("Ua"))("POST", `/events/${id}/cancel`);
  expect(JSON.stringify(await say("Ub", `再開 ${id}`))).toContain("再開一團：羽球");
  expect(JSON.stringify(await say("Ub", `再開 ${id}`, "G2"))).toContain("找不到這個活動");
});

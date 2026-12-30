import { beforeEach, expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";
import { formatTaipei, monthInfo, parseTaipei, toTaipeiInput } from "../src/time";
import { env, groupMessage, line, login, openEvent, reset, say, webhook } from "./helpers";

beforeEach(reset);

const calendar = async (user: string, month = "2099-01") => (await login(user))("GET", `/calendar?month=${month}`);
const titles = async (user: string, month?: string) => (await calendar(user, month)).body.events.map((e: any) => e.title);

it("月份資料：天數、第一天星期幾、跨年、閏年", () => {
  expect(monthInfo("2027-01")).toEqual({
    start: parseTaipei("2027-01-01T00:00"), end: parseTaipei("2027-02-01T00:00"), prev: "2026-12", next: "2027-02", firstWeekday: 5, days: 31,
  });
  expect(monthInfo("2028-02")).toMatchObject({ days: 29, firstWeekday: 2, prev: "2028-01", next: "2028-03" });
  expect(monthInfo("2027-02")).toMatchObject({ days: 28, next: "2027-03" });
  expect(monthInfo("2026-12")).toMatchObject({ prev: "2026-11", next: "2027-01" });
  for (const bad of ["2027-13", "2027-00", "2027-1", "", "x", "2027-01-01", "9999-12"]) expect(monthInfo(bad), bad).toBeNull();
});

it("連續 40 年每個月的天數和星期都接得上", () => {
  let month = "2020-01";
  let weekday = monthInfo(month)!.firstWeekday;
  for (let i = 0; i < 480; i++) {
    const info = monthInfo(month)!;
    const [y, m] = month.split("-").map(Number) as [number, number];
    expect(info.days, month).toBe(new Date(Date.UTC(y, m, 0)).getUTCDate());
    expect(info.firstWeekday, month).toBe(weekday);
    expect(monthInfo(info.next)!.prev).toBe(month);
    weekday = (weekday + info.days) % 7;
    month = info.next;
  }
});

it("月初和月底用台北時間分月", async () => {
  await openEvent({ title: "月初", startsAt: "2099-01-01T00:00" });
  await openEvent({ title: "月底", startsAt: "2099-01-31T23:59" });
  await openEvent({ title: "下個月", startsAt: "2099-02-01T00:00" });
  const { body } = await calendar("Ua");
  expect(body.events.map((e: any) => [e.title, e.day])).toEqual([["月初", 1], ["月底", 31]]);
  expect(await titles("Ua", "2099-02")).toEqual(["下個月"]);
  expect(await titles("Ua", "2098-12")).toEqual([]);
});

it("標出已報名、候補、沒報名，取消報名後恢復", async () => {
  const id = await openEvent({ capacity: "1" });
  await say("Ub", `報名 ${id}`);
  await say("Uc", `報名 ${id}`);
  const first = async (user: string) => (await calendar(user)).body.events[0];
  expect(await first("Ua")).toMatchObject({ id, host: true, mine: null, headcount: 1, capacity: 1, group: "羽球團", started: false });
  expect(await first("Ub")).toMatchObject({ host: false, mine: "going" });
  expect(await first("Uc")).toMatchObject({ mine: "waitlist" });
  await say("Uc", `取消 ${id}`);
  expect(await first("Uc")).toMatchObject({ mine: null });
  expect(JSON.stringify((await calendar("Ub")).body)).not.toMatch(/"U[abc]"|"G1"/);
});

it("只看得到自己群組的活動；取消的活動不列出", async () => {
  await openEvent({ title: "一團" });
  await openEvent({ title: "二團", startsAt: "2099-01-04T10:00" }, "G2");
  const cancelled = await openEvent({ title: "取消的" });
  await (await login("Ua"))("POST", `/events/${cancelled}/cancel`);
  await say("Ub", "行事曆", "G1");
  expect(await titles("Ua")).toEqual(["一團", "二團"]);
  expect(await titles("Ub")).toEqual(["一團"]);
  expect(await titles("Uc")).toEqual([]);
  // 離開群組就看不到
  await webhook([{ ...groupMessage("Ub", ""), type: "memberLeft", left: { members: [{ userId: "Ub" }] } }]);
  expect(await titles("Ub")).toEqual([]);
  // BOT 被移出群組
  await webhook([{ ...groupMessage(undefined, "", "G2"), type: "leave" }]);
  expect(await titles("Ua")).toEqual(["一團"]);
});

it("沒指定月份就給台北的這個月，已結束的活動也在", async () => {
  const id = await openEvent();
  const now = Date.now();
  const startsAt = Math.max(monthInfo(toTaipeiInput(now).slice(0, 7))!.start, now - 60_000);
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, startsAt).run();
  const { body } = await (await login("Ua"))("GET", "/calendar");
  expect(body.month).toBe(body.today.slice(0, 7));
  expect(formatTaipei(now, now)).toContain(`/${Number(body.today.slice(8))}（`);
  expect(body.events).toMatchObject([{ id, started: true, day: Number(toTaipeiInput(startsAt).slice(8, 10)) }]);
  expect((await calendar("Ua", "2099-13")).status).toBe(400);
});

it("行事曆指令：群組連結帶群組代碼，私訊不帶", async () => {
  expect(parseCommand("行事曆")).toEqual({ type: "calendar" });
  expect(parseCommand("行事曆在哪")).toBeNull();
  expect(JSON.stringify(await say("Ua", "行事曆"))).toMatch(/p=calendar&g=/);
  const before = line.replies.length;
  await webhook([{ ...groupMessage("Ua", "行事曆"), source: { type: "user", userId: "Ua" } }]);
  expect(JSON.stringify(line.replies[before])).toMatch(/p=calendar"/);
});

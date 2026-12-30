import { beforeEach, expect, it } from "vitest";
import { parseTags } from "../src/domain/tags";
import { env, form, groupLink, login, openEvent, reset, say } from "./helpers";

beforeEach(reset);

const names = (tags: any[]) => tags.map((t) => t.name);

it("檢查標籤：去掉 # 和空白、全形轉半形、不分大小寫去重複", () => {
  expect(parseTags(["#羽球", " ＫＴＶ ", "ktv", "", "桌  遊"])).toEqual(["羽球", "KTV", "桌 遊"]);
  expect(parseTags(undefined)).toBeNull();
  expect(parseTags([])).toEqual([]);
  expect(parseTags(["一", "二", "三", "四"])).toBe("一場活動最多 3 個標籤");
  expect(parseTags(["十一個字的標籤太長了啦"])).toBe("標籤最多 10 個字");
  for (const bad of ["羽球", null, [1], {}]) expect(parseTags(bad)).toBe("標籤格式不正確");
});

it("開團加標籤，順序不變；同名標籤共用一個顏色", async () => {
  const a = await openEvent({ tags: ["羽球", "戶外"] });
  const b = await openEvent({ tags: ["戶外", "KTV"] });
  const none = await openEvent();
  const api = await login("Ua");
  const get = async (id: number) => (await api("GET", `/events/${id}`)).body.tags;
  const [first, second] = [await get(a), await get(b)];
  expect(names(first)).toEqual(["羽球", "戶外"]);
  expect(names(second)).toEqual(["戶外", "KTV"]);
  expect(first[1]).toEqual(second[0]);
  expect(new Set([first[0].color, first[1].color, second[1].color]).size).toBe(3);
  expect(await get(none)).toEqual([]);
});

it("修改標籤；沒送標籤欄位時保持原樣；存檔失敗時標籤不變", async () => {
  const id = await openEvent({ tags: ["羽球"], capacity: "5" });
  await say("Ub", `報名 ${id} +1`);
  const api = await login("Ua");
  const put = async (over: object) => api("PUT", `/events/${id}`, form(over));
  expect(names((await put({ tags: ["唱歌", "羽球"] })).body.tags)).toEqual(["唱歌", "羽球"]);
  expect(names((await put({ title: "改名" })).body.tags)).toEqual(["唱歌", "羽球"]);
  expect((await put({ tags: ["失敗"], capacity: "1" })).status).toBe(409);
  expect((await put({ tags: ["1", "2", "3", "4"] })).status).toBe(400);
  expect(names((await api("GET", `/events/${id}`)).body.tags)).toEqual(["唱歌", "羽球"]);
  expect((await put({ tags: [] })).body.tags).toEqual([]);
  const other = await login("Ub");
  expect((await other("PUT", `/events/${id}`, form({ tags: ["亂改"] }))).status).toBe(403);
});

it("已開始和已開帳的活動，主揪還是能改標籤", async () => {
  const id = await openEvent();
  await say("Ua", `報名 ${id}`);
  await env.DB.prepare("UPDATE events SET starts_at = 1000020000 WHERE id = ?1").bind(id).run();
  const api = await login("Ua");
  await api("POST", `/events/${id}/bill`);
  const { startsAt } = (await api("GET", `/events/${id}`)).body;
  const res = await api("PUT", `/events/${id}`, form({ startsAt, tags: ["回憶"] }));
  expect(res.status).toBe(200);
  expect(names(res.body.tags)).toEqual(["回憶"]);
});

it("建議標籤只列自己群組用過的，常用的在前面", async () => {
  await openEvent({ tags: ["戶外", "羽球"] });
  const id = await openEvent({ tags: ["羽球"] });
  await openEvent({ tags: ["別團的"] }, "G2");
  const api = await login("Ua");
  expect(names((await api("POST", "/group", { g: await groupLink("G1") })).body.tags)).toEqual(["羽球", "戶外"]);
  expect(names((await api("GET", `/events/${id}`)).body.groupTags)).toEqual(["羽球", "戶外"]);
  await say("Ub", "說明");
  expect((await (await login("Ub"))("GET", `/events/${id}`)).body.groupTags).toEqual([]);
});

it("行事曆、我的活動和報名卡片都帶標籤", async () => {
  const id = await openEvent({ tags: ["羽球", "戶外"] });
  await say("Ua", `報名 ${id}`);
  const api = await login("Ua");
  expect(names((await api("GET", "/calendar?month=2099-01")).body.events[0].tags)).toEqual(["羽球", "戶外"]);
  expect(names((await api("GET", "/me/events")).body.events[0].tags)).toEqual(["羽球", "戶外"]);
  expect(JSON.stringify(await say("Ua", `活動 ${id}`))).toContain("羽球、戶外");
  await env.DB.prepare("UPDATE events SET starts_at = ?2 WHERE id = ?1").bind(id, Date.now() - 1000).run();
  expect(names((await api("GET", "/me/events")).body.past[0].tags)).toEqual(["羽球", "戶外"]);
});

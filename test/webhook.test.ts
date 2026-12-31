import { beforeEach, expect, it } from "vitest";
import worker from "../src/index";
import { DAY, env, groupMessage, line, lineSignature, login, openEvent, request, reset, say, webhook } from "./helpers";

beforeEach(reset);

const postback = async (body: string, signature?: string) =>
  request("/webhook", { method: "POST", body, headers: signature ? { "x-line-signature": signature } : {} });

it("拒絕錯誤或缺少的簽章", async () => {
  const body = JSON.stringify({ events: [groupMessage("Ua", "說明")] });
  expect((await postback(body)).status).toBe(401);
  expect((await postback(body, await lineSignature(body, "wrong"))).status).toBe(401);
  expect((await postback(`${body} `, await lineSignature(body))).status).toBe(401);
  expect(line.replies).toHaveLength(0);
  expect((await postback(body, await lineSignature(body))).status).toBe(200);
  expect(line.replies).toHaveLength(1);
});

it("LINE 後台的 Verify 按鈕（空事件）回 200", async () => expect((await webhook([])).status).toBe(200));

it("重送的事件只處理一次", async () => {
  const event = groupMessage("Ua", "說明");
  await webhook([event]);
  await webhook([event]);
  expect(line.replies).toHaveLength(1);
});

it("一般聊天不回應，也不留下說話的人", async () => {
  expect(await say("Ua", "今天晚餐吃什麼")).toEqual([]);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first("n")).toBe(0);
});

it("群組報名、候補、取消後自動遞補", async () => {
  const id = await openEvent({ capacity: "2" });
  expect((await say("Ua", `報名 ${id}`))[0].text).toContain("小安 報名成功");
  expect((await say("Ub", `報名 ${id}`))[0].text).toContain("2/2 人");
  expect((await say("Uc", `報名 ${id}`))[0].text).toContain("小成 排候補");
  const left = (await say("Ua", `取消 ${id}`))[0].text;
  expect(left).toContain("候補遞補成功：小成");
  const roster = (await say("Ub", `名單 ${id}`))[0].text;
  expect(roster).toContain("1. 小寶\n2. 小成");
  expect(roster).not.toContain("小安");
});

it("已報名的人再按「我要去」不會把朋友弄丟", async () => {
  const id = await openEvent();
  await say("Ua", `報名 ${id} +2`);
  const again = (await say("Ua", `報名 ${id}`))[0].text;
  expect(again).toContain("已經報名過");
  expect(again).toContain("目前 3 人");
});

it("卡片按鈕送出的是 BOT 看得懂的文字指令", async () => {
  const id = await openEvent();
  const [card] = await say("Ub", "活動");
  const buttons = JSON.stringify(card).match(/"text":"(報名|取消) [^"]+"/g);
  expect(buttons).toEqual([`"text":"報名 ${id}"`, `"text":"報名 ${id} +1"`, `"text":"取消 ${id}"`]);
});

it("說明選單的每個按鈕都是有效指令，進群組時也會附上", async () => {
  await webhook([{ ...groupMessage(undefined, ""), type: "join" }]);
  const [welcome] = line.replies[0]!.messages;
  const [help] = await say("Ua", "說明");
  for (const card of [welcome, help]) {
    const commands = [...JSON.stringify(card).matchAll(/"type":"message","label":"[^"]+","text":"([^"]+)"/g)].map((m) => m[1]!);
    expect(commands).toEqual(["開團", "活動", "行事曆", "我的活動", "拆帳", "我的待繳", "月報", "年度回顧"]);
  }
  for (const command of ["開團", "活動", "行事曆", "我的活動", "拆帳", "我的待繳", "月報", "年度回顧"]) expect(await say("Ua", command)).toHaveLength(1);
});

it("看不到也不能報名別的群組的活動", async () => {
  const id = await openEvent({}, "G2");
  expect((await say("Ub", `報名 ${id}`, "G1"))[0].text).toContain("找不到");
  expect((await say("Ub", `名單 ${id}`, "G1"))[0].text).toContain("找不到");
});

it("自訂名字優先顯示", async () => {
  const id = await openEvent();
  await say("Ub", "叫我 寶哥");
  expect((await say("Ub", `報名 ${id}`))[0].text).toContain("寶哥 報名成功");
});

it("網頁上造成的遞補，等群組有人說話時免費帶出，而且只通知一次", async () => {
  const id = await openEvent({ capacity: "1" });
  await say("Ua", `報名 ${id}`);
  await say("Ub", `報名 ${id}`);
  await (await login("Ua"))("DELETE", `/events/${id}/signup`);

  line.failReply = true;
  await say("Uc", "哈囉");
  line.failReply = false;
  expect((await say("Uc", "哈囉"))[0].text).toContain("候補遞補成功：小寶");
  expect(await say("Uc", "哈囉")).toEqual([]);
});

it("私訊「我的活動」只列自己的；離開群組後就看不到", async () => {
  const id = await openEvent();
  await say("Ub", `報名 ${id}`);
  const dm = async (userId: string) => {
    line.replies = [];
    await webhook([{ ...groupMessage(userId, "我的活動"), source: { type: "user", userId } }]);
    return JSON.stringify(line.replies[0]!.messages);
  };
  expect(await dm("Ub")).toContain("羽球");
  expect(await dm("Uc")).toContain("沒有報名任何活動");
  await webhook([{ ...groupMessage(undefined, ""), type: "memberLeft", left: { members: [{ userId: "Ub" }] } }]);
  expect(await dm("Ub")).toContain("沒有報名任何活動");
});

it("每日排程只清掉過期的去重紀錄", async () => {
  const add = (id: string, at: number) => env.DB.prepare("INSERT INTO webhook_events VALUES (?1, ?2)").bind(id, at).run();
  await add("old", Date.now() - 8 * DAY);
  await add("new", Date.now() - DAY);
  await worker.scheduled({}, env);
  const { results } = await env.DB.prepare("SELECT event_id FROM webhook_events").all();
  expect(results).toEqual([{ event_id: "new" }]);
});

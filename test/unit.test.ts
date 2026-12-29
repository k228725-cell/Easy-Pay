import { expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";
import { readToken, signToken } from "../src/crypto";
import { parseEventInput } from "../src/domain/events";
import { formatTaipei, parseTaipei, toTaipeiInput } from "../src/time";
import { form } from "./helpers";

it("台北時間跨日換算正確", () => {
  const ms = parseTaipei("2027-01-01T07:30")!;
  expect(new Date(ms).toISOString()).toBe("2026-12-31T23:30:00.000Z");
  expect(toTaipeiInput(ms)).toBe("2027-01-01T07:30");
  expect(formatTaipei(ms, ms)).toBe("1/1（五）07:30");
  expect(formatTaipei(ms, Date.parse("2026-12-30T00:00Z"))).toBe("2027/1/1（五）07:30");
});

it.each(["2027-02-30T10:00", "2027-01-01T25:00", "明天", ""])("拒絕不存在的時間 %s", (v) => expect(parseTaipei(v)).toBeNull());

it("解析指令，接受全形與省略空白", () => {
  expect(parseCommand("報名 12")).toEqual({ type: "join", id: 12, guests: null });
  expect(parseCommand("報名１２　＋２")).toEqual({ type: "join", id: 12, guests: 2 });
  expect(parseCommand("取消 #12")).toEqual({ type: "leave", id: 12 });
  expect(parseCommand("叫我 小明")).toEqual({ type: "nickname", name: "小明" });
});

it.each(["這個活動好玩嗎", "報名", "取消吧", "我要報名 12", "取消 12 +1", "叫我起床"])("平常聊天不算指令：%s", (v) => expect(parseCommand(v)).toBeNull());

it("簽章代碼：過期、竄改、種類不符都無效", async () => {
  const token = await signToken("s", "group", "G1", 100);
  expect(await readToken("s", "group", token, 50)).toBe("G1");
  expect(await readToken("s", "group", token, 100)).toBeNull();
  expect(await readToken("s", "session", token, 50)).toBeNull();
  expect(await readToken("other", "group", token, 50)).toBeNull();
  const forged = btoa(JSON.stringify(["group", "G2", 100])).replaceAll("=", "");
  expect(await readToken("s", "group", `${forged}.${token.split(".")[1]}`, 50)).toBeNull();
  expect(await readToken("s", "group", "garbage", 50)).toBeNull();
});

it("密鑰沒設定時直接失敗，不會接受任何簽章", async () => {
  await expect(signToken("", "group", "G1", 100)).rejects.toThrow();
});

it("檢查活動表單", () => {
  expect(parseEventInput(form())).toMatchObject({ title: "羽球", capacity: null, fee: null, note: null });
  expect(parseEventInput(form({ capacity: "8", fee: "0" }))).toMatchObject({ capacity: 8, fee: 0 });
  for (const bad of [{ title: " " }, { capacity: "0" }, { capacity: "1.5" }, { fee: "-1" }, { fee: "abc" }, { startsAt: "" }]) {
    expect(parseEventInput(form(bad))).toBeTypeOf("string");
  }
});

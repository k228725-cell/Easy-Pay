import { expect, it } from "vitest";
import { parseCommand } from "../src/commands/parse";
import { parseExpense, type Person } from "../src/domain/bill";
import { divide, planPayments } from "../src/domain/split";

const sum = (list: Iterable<number>) => [...list].reduce((a, b) => a + b, 0);

it("除不盡時照順序多分 1 元，加總等於原金額", () => {
  expect([...divide(100, [[1, 1], [2, 1], [3, 1]]).values()]).toEqual([34, 33, 33]);
  expect([...divide(100, [[1, 1], [2, 2]]).values()]).toEqual([33, 67]);
  expect([...divide(2, [[1, 1], [2, 1], [3, 1]]).values()]).toEqual([1, 1, 0]);
});

it("相同金額先配對，減少轉帳次數", () => {
  const net = new Map([[1, 500], [2, 300], [3, -300], [4, -500]]);
  expect(planPayments(net)).toEqual([{ from: 3, to: 2, amount: 300 }, { from: 4, to: 1, amount: 500 }]);
  expect(planPayments(new Map([[1, 0], [2, 0]]))).toEqual([]);
});

it("隨機帳目：分攤加總不變，轉帳後全部歸零，筆數不超過人數減一", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 500; round++) {
    const people = Array.from({ length: 2 + random(12) }, (_, i) => i + 1);
    const net = new Map(people.map((id) => [id, 0]));
    for (let i = 0; i < 1 + random(6); i++) {
      const amount = 1 + random(1_000_000);
      const shares = divide(amount, people.map((id) => [id, 1 + random(5)]));
      expect(sum(shares.values())).toBe(amount);
      const payer = people[random(people.length)]!;
      net.set(payer, net.get(payer)! + amount);
      for (const [id, share] of shares) net.set(id, net.get(id)! - share);
    }
    const payments = planPayments(net);
    expect(payments.length).toBeLessThan(people.length);
    for (const p of payments) {
      expect(p.amount).toBeGreaterThan(0);
      net.set(p.from, net.get(p.from)! + p.amount);
      net.set(p.to, net.get(p.to)! - p.amount);
    }
    expect([...net.values()].every((n) => n === 0)).toBe(true);
  }
});

it("檢查費用表單", () => {
  const people: Person[] = [1, 2].map((id) => ({ id, user_id: null, name: `P${id}`, guests: 0 }));
  const ok = { title: "場地", amount: "100", payerId: 1, split: "fixed", shares: [[2, 40], [1, 60]] };
  expect(parseExpense(ok, people)).toEqual({ title: "場地", amount: 100, payer_id: 1, split: "fixed", shares: [[1, 60], [2, 40]] });
  expect(parseExpense({ ...ok, shares: [[1, 60]] }, people)).toBe("指定金額還少 40 元");
  expect(parseExpense({ ...ok, shares: [[1, 60], [2, 50]] }, people)).toBe("指定金額多了 10 元");
  for (const bad of [
    { title: " " }, { amount: "" }, { amount: "0" }, { amount: "1.5" }, { amount: "abc" }, { amount: "1000001" }, { payerId: 9 }, { split: "x" },
    { shares: [[9, 100]] }, { shares: [[1, 50], [1, 50]] }, { shares: [[1, -10], [2, 110]] }, { shares: [] }, { shares: "x" }, { shares: [null] },
    { split: "shares", shares: [[1, 100]] }, { split: "shares", shares: [[1, 0.5]] },
  ]) {
    expect(parseExpense({ ...ok, ...bad }, people), JSON.stringify(bad)).toBeTypeOf("string");
  }
});

it("拆帳指令", () => {
  expect(parseCommand("拆帳 12")).toEqual({ type: "bill", id: 12 });
  expect(parseCommand("拆帳")).toEqual({ type: "bills" });
  expect(parseCommand("我的待繳")).toEqual({ type: "dues" });
  expect(parseCommand("拆帳好麻煩")).toBeNull();
  expect(parseCommand("拆帳 12 +1")).toBeNull();
});

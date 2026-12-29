/**
 * 依權重分攤整數金額，加總一定等於原金額。
 * 除不盡時，餘數大的先多分 1 元，一樣大就照名單順序：100 元 3 人是 34、33、33。
 */
export function divide(amount: number, parts: [id: number, weight: number][]): Map<number, number> {
  const total = parts.reduce((sum, [, weight]) => sum + weight, 0);
  const rows = parts.map(([id, weight]) => ({
    id, base: Math.floor((amount * weight) / total), rest: (amount * weight) % total,
  }));
  let left = amount - rows.reduce((sum, r) => sum + r.base, 0);
  for (const r of [...rows].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    r.base++;
    left--;
  }
  return new Map(rows.map((r) => [r.id, r.base]));
}

export interface Payment {
  from: number;
  to: number;
  amount: number;
}

/**
 * 把每人的淨額（正的是該收、負的是該付）變成轉帳清單。
 * 先配對金額剛好相同的，再由欠最多的付給該收最多的；最多只會有「人數 − 1」筆。
 */
export function planPayments(net: Map<number, number>): Payment[] {
  const side = (sign: 1 | -1) =>
    [...net].filter(([, n]) => n * sign > 0).map(([id, n]) => ({ id, left: n * sign }));
  const debtors = side(-1);
  const creditors = side(1);
  const payments: Payment[] = [];
  const pay = (d: { id: number; left: number }, c: { id: number; left: number }) => {
    const amount = Math.min(d.left, c.left);
    d.left -= amount;
    c.left -= amount;
    payments.push({ from: d.id, to: c.id, amount });
  };
  for (const d of debtors) {
    const same = creditors.find((c) => c.left === d.left);
    if (same) pay(d, same);
  }
  const most = (list: { id: number; left: number }[]) => list.reduce((a, b) => (b.left > a.left ? b : a));
  while (debtors.some((d) => d.left) && creditors.some((c) => c.left)) pay(most(debtors), most(creditors));
  return payments;
}

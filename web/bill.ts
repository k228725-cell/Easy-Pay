import { avatar, stamp } from "./ticket";
import { call, type Child, errorLine, field, h, money, notice, run, show } from "./ui";

type Split = "everyone" | "equal" | "shares" | "fixed";
type Status = "unpaid" | "paid" | "received";

interface Transfer {
  id: number; from: string; to: string; amount: number; status: Status; iPay: boolean; iReceive: boolean;
}
interface Person {
  id: number; name: string; guests: number; paid: number; owed: number;
}
interface Expense {
  id: number; title: string; amount: number; payerId: number; split: Split; shares: [number, number][];
}
interface Bill {
  id: number; title: string; when: string; host: string; isHost: boolean; state: "none" | "open" | "settled";
  // 還沒開帳
  started?: boolean; headcount?: number;
  // 開帳後
  mine?: {
    guests: number; paid: number; owed: number;
    items: { title: string; amount: number }[]; advances: { title: string; amount: number }[];
  };
  transfers?: Transfer[];
}
interface HostBill extends Bill {
  transfers: Transfer[]; maxGuests: number; total: number; people: Person[]; expenses: Expense[];
  candidates: { key: number; name: string }[];
}
export interface Due {
  id: number; eventId: number; title: string; when: string; amount: number; other: string; iPay: boolean; status: Status;
}

const SPLIT_LABEL: Record<Split, string> = {
  everyone: "所有人均分", equal: "選幾個人均分", shares: "按份數", fixed: "指定每人金額",
};

const withGuests = (p: { name: string; guests: number }) => (p.guests ? `${p.name}（+${p.guests}）` : p.name);
/** 左邊文字、右邊金額的一列 */
const line = (label: Child, value: string, note?: string | null) =>
  h("div", { className: "line" }, h("div", {}, label, note ? h("p", { className: "muted small" }, note) : null), h("span", { className: "num" }, value));

export async function billPage(id: number) {
  render(await call<Bill>("GET", `/events/${id}/bill`));
}

function render(b: Bill, message?: string) {
  const error = errorLine();
  /** 送出修改後，用伺服器回傳的最新內容重畫 */
  const act = (button: HTMLButtonElement, method: string, path: string, body?: unknown, done?: string) =>
    run(button, error, async () => render(await call<Bill>(method, `/events/${b.id}/bill${path}`, body), done));

  const state = b.state === "settled" ? "金額已鎖定" : b.state === "open" ? "記帳中，金額還會變" : "還沒開始拆帳";
  show(
    notice(message),
    h("div", { className: "head" },
      h("p", { className: "muted" }, b.when), h("h1", {}, b.title), h("p", { className: "muted" }, state),
      b.state === "settled" ? stamp("已結算", "green") : b.state === "open" ? stamp("記帳中", "blue") : null),
    error,
    ...(b.state === "none" ? startCard(b, act) : b.isHost ? hostCards(b as HostBill, act) : memberCards(b, act)),
    b.isHost && b.started !== false && h("a", { className: "button", href: `?p=new&from=${b.id}` }, "再開一團"),
  );
}

type Act = (button: HTMLButtonElement, method: string, path: string, body?: unknown, done?: string) => Promise<void>;

function startCard(b: Bill, act: Act): Child[] {
  if (!b.started) return [h("p", { className: "card" }, "活動開始後才能拆帳。")];
  const start = h("button", { type: "button", className: "primary" }, "開始拆帳");
  start.onclick = () => act(start, "POST", "");
  return [h("div", { className: "card" },
    h("p", {}, b.headcount ? `會帶入已報名的 ${b.headcount} 人，之後可以增減。` : "目前沒有人報名，開始後可以自己加人。"),
    h("p", { className: "muted" }, "開始後，這場活動就不能取消，也不能把時間改到未來。"), start)];
}

function transferCard(b: Bill, act: Act): Child {
  const list = b.transfers ?? [];
  // 改帳期間只會留下付過的紀錄
  if (b.state === "open") {
    return list.length > 0 && h("div", { className: "card" }, h("h2", {}, "之前付過的"),
      h("p", { className: "muted small" }, "重新結算時會自動扣掉。"),
      ...list.map((t) => line(`${t.from} 付給 ${t.to}`, money(t.amount))));
  }
  return h("div", { className: "card" }, h("h2", {}, b.isHost ? "誰該付誰" : "我的款項"),
    ...(list.length ? list.map((t) => transferRow(t, b.isHost, act)) : [h("p", { className: "muted" }, "沒有需要轉帳的款項。")]));
}

const statusLine = (t: { status: Status }) => h("p", { className: `status ${t.status}` }, statusText(t));
const statusText = (t: { status: Status }) => (t.status === "received" ? "已收款" : t.status === "paid" ? "已付款，等對方確認" : "還沒付款");

function transferRow(t: Transfer, isHost: boolean, act: Act) {
  const button = (label: string, body: object, primary = false) => {
    const el = h("button", { type: "button", className: primary ? "primary" : "" }, label);
    el.onclick = () => act(el, "PUT", `/transfers/${t.id}`, body);
    return el;
  };
  const buttons: HTMLElement[] = [];
  if (t.status !== "received" && (isHost || t.iPay)) {
    buttons.push(t.status === "unpaid" ? button("已付款", { paid: true }, t.iPay) : button("還沒付", { paid: false }));
  }
  if (isHost || t.iReceive) {
    buttons.push(t.status === "received" ? button("取消收款", { received: false }) : button("已收款", { received: true }, t.iReceive));
  }
  return h("div", { className: "item" },
    h("div", { className: "line" },
      h("div", { className: "who" }, avatar(t.iPay ? t.to : t.from),
        h("div", {}, h("strong", {}, `${t.iPay ? "我" : t.from}付給${t.iReceive ? "我" : ` ${t.to}`}`), statusLine(t))),
      h("span", { className: "num" }, money(t.amount))),
    buttons.length ? h("div", { className: "actions" }, ...buttons) : null);
}

function mineCard(b: Bill): Child {
  const m = b.mine;
  if (!m) return null;
  return h("div", { className: "receipt" }, h("h2", {}, "我的明細"),
    m.guests ? h("p", { className: "muted small" }, `含你帶的 ${m.guests} 位朋友`) : null,
    ...m.items.map((i) => line(i.title, money(i.amount))),
    h("div", { className: "sum" }, line("我的花費", money(m.owed)),
      ...m.advances.map((a) => line(`我先付：${a.title}`, `−${money(a.amount)}`))));
}

const memberCards = (b: Bill, act: Act): Child[] => [
  transferCard(b, act), mineCard(b),
  h("p", { className: "muted small" }, `只看得到自己的金額。有問題請找主揪 ${b.host}。`),
];

function hostCards(b: HostBill, act: Act): Child[] {
  const open = b.state === "open";
  const names = new Map(b.people.map((p) => [p.id, p.name]));
  const describe = (e: Expense) => {
    const who = e.split === "everyone" ? "所有人均分"
      : e.shares.map(([id, value]) => names.get(id) + (e.split === "shares" ? ` ${value} 份` : e.split === "fixed" ? ` ${value.toLocaleString("en-US")}` : "")).join("、");
    return `${names.get(e.payerId)} 先付・${who}`;
  };

  const settle = h("button", { type: "button", className: "primary" }, "結算");
  settle.onclick = () => {
    if (confirm("確定結算？結算後金額會鎖定，並通知群組。")) void act(settle, "POST", "/settle");
  };
  const reopen = h("button", { type: "button" }, "改回記帳中");
  reopen.onclick = () => {
    if (confirm("確定改回記帳中？還沒付款的會重新計算，已付款的紀錄會保留。")) void act(reopen, "POST", "/reopen");
  };

  return [
    transferCard(b, act),
    h("div", { className: "receipt" },
      h("div", { className: "total" }, h("p", { className: "muted" }, "全場花費"), h("strong", {}, money(b.total))),
      ...(b.expenses.length
        ? b.expenses.map((e) => {
            const row = line(e.title, money(e.amount), describe(e));
            return open ? h("button", { type: "button", className: "rowbutton", onclick: () => expenseForm(b, e) }, row) : row;
          })
        : [h("p", { className: "muted" }, "還沒有費用。")]),
      open && h("button", { type: "button", className: b.expenses.length ? "" : "primary", disabled: !b.people.length, onclick: () => expenseForm(b) }, "記一筆")),
    h("div", { className: "card" }, h("h2", {}, `名單　${b.people.reduce((sum, p) => sum + 1 + p.guests, 0)} 人`),
      ...b.people.map((p) => h("div", { className: "line" },
        h("div", { className: "who" }, avatar(p.name), h("div", {}, withGuests(p), p.paid ? h("p", { className: "muted small" }, `先付了 ${money(p.paid)}`) : null)),
        h("span", { className: "num" }, money(p.owed)))),
      open && h("button", { type: "button", onclick: () => peoplePage(b) }, "修改名單")),
    open ? b.expenses.length > 0 && settle : reopen,
  ];
}

function peoplePage(b: HostBill) {
  const error = errorLine();
  const act = (button: HTMLButtonElement, method: string, path: string, body?: unknown) =>
    run(button, error, async () => peoplePage(await call<HostBill>(method, `/events/${b.id}/bill/people${path}`, body)));

  const row = (p: Person) => {
    const minus = h("button", { type: "button", ariaLabel: `${p.name} 少帶一位`, disabled: p.guests <= 0 }, "−");
    const plus = h("button", { type: "button", ariaLabel: `${p.name} 多帶一位`, disabled: p.guests >= b.maxGuests }, "+");
    minus.onclick = () => act(minus, "PUT", `/${p.id}`, { guests: p.guests - 1 });
    plus.onclick = () => act(plus, "PUT", `/${p.id}`, { guests: p.guests + 1 });
    const remove = h("button", { type: "button", className: "danger" }, "沒來，移除");
    remove.onclick = () => act(remove, "DELETE", `/${p.id}`);
    return h("div", { className: "item" }, h("div", { className: "who" }, avatar(p.name), h("strong", {}, p.name)),
      h("div", { className: "stepper" }, minus, h("output", {}, p.guests ? `帶 ${p.guests} 位朋友` : "只有自己"), plus), remove);
  };

  const pick = h("select", {}, ...b.candidates.map((c) => h("option", { value: String(c.key) }, c.name)));
  const addMember = h("button", { type: "button" }, "加入");
  addMember.onclick = () => act(addMember, "POST", "", { key: Number(pick.value) });
  const name = h("input", { maxLength: 20, autocomplete: "off" });
  const addName = h("button", { type: "button" }, "加入");
  addName.onclick = () => act(addName, "POST", "", { name: name.value });

  show(
    h("h1", {}, "修改名單"),
    h("p", { className: "muted" }, "以實際到場的人為準。朋友的份會算在帶他來的人身上。"),
    error,
    h("div", { className: "card" }, ...(b.people.length ? b.people.map(row) : [h("p", { className: "muted" }, "名單還沒有人。")])),
    h("div", { className: "card" }, h("h2", {}, "臨時到場的人"),
      b.candidates.length > 0 && h("div", { className: "add" }, field("群組裡的人", pick), addMember),
      h("div", { className: "add" }, field("沒有用 LINE 的人", name), addName),
      h("p", { className: "muted small" }, "沒有用 LINE 的人看不到自己的帳，由你代替標記付款。")),
    h("button", { type: "button", className: "primary", onclick: () => render(b) }, "完成"),
  );
}

function expenseForm(b: HostBill, e?: Expense) {
  const error = errorLine();
  const title = h("input", { maxLength: 40, value: e?.title ?? "", autocomplete: "off", placeholder: "例如：場地費" });
  const amount = h("input", { inputMode: "numeric", value: e ? String(e.amount) : "", autocomplete: "off" });
  const mePerson = b.people.find((p) => p.name === b.host);
  const payer = h("select", {}, ...b.people.map((p) => h("option", { value: String(p.id) }, p.name)));
  payer.value = String(e?.payerId ?? mePerson?.id ?? b.people[0]!.id);
  const split = h("select", {}, ...(Object.keys(SPLIT_LABEL) as Split[]).map((s) => h("option", { value: s }, SPLIT_LABEL[s])));
  split.value = e?.split ?? "everyone";

  const saved = new Map(e?.shares ?? []);
  const checks = b.people.map((p) => h("input", { type: "checkbox", checked: e?.split === "equal" ? saved.has(p.id) : true }));
  const portions = b.people.map((p) => h("input", { inputMode: "numeric", autocomplete: "off", value: String(e?.split === "shares" ? saved.get(p.id) ?? 0 : 1 + p.guests) }));
  const amounts = b.people.map((p) => h("input", { inputMode: "numeric", autocomplete: "off", placeholder: "0", value: String((e?.split === "fixed" && saved.get(p.id)) || "") }));
  const rows = h("div", { className: "people" });
  const hint = h("p", { className: "muted small", role: "status" });

  const showHint = () => {
    const rest = Number(amount.value) - amounts.reduce((sum, el) => sum + (Number(el.value) || 0), 0);
    hint.textContent = split.value === "fixed"
      ? !Number.isFinite(rest) ? "金額請填數字" : rest === 0 ? "金額剛好分完" : rest > 0 ? `還少 ${money(rest)}` : `多了 ${money(-rest)}`
      : split.value === "shares" ? "不用分攤的人填 0。" : "帶朋友的人會算好幾份。除不盡時，多的 1 元依名單順序分攤。";
  };
  const showRows = () => {
    const controls = split.value === "equal" ? checks : split.value === "shares" ? portions : split.value === "fixed" ? amounts : null;
    rows.replaceChildren(...(controls ? b.people.map((p, i) => h("label", { className: "inline" }, h("span", {}, withGuests(p)), controls[i]!)) : []));
    showHint();
  };
  split.onchange = showRows;
  amount.oninput = showHint;
  for (const el of amounts) el.oninput = showHint;
  showRows();

  const shares = (): [number, number][] => {
    if (split.value === "equal") return b.people.flatMap((p, i) => (checks[i]!.checked ? [[p.id, 1] as [number, number]] : []));
    if (split.value === "everyone") return [];
    const controls = split.value === "shares" ? portions : amounts;
    // 空白和 0 代表不用分攤；其他不合理的內容交給伺服器回報
    return b.people.flatMap((p, i) => (Number(controls[i]!.value || 0) === 0 ? [] : [[p.id, Number(controls[i]!.value)] as [number, number]]));
  };
  const path = `/events/${b.id}/bill/expenses${e ? `/${e.id}` : ""}`;
  const save = h("button", { type: "submit", className: "primary" }, "儲存");
  const remove = h("button", { type: "button", className: "danger" }, "刪除這筆");
  remove.onclick = () => {
    if (confirm(`確定刪除「${e!.title}」？`)) void run(remove, error, async () => render(await call<Bill>("DELETE", path), "已刪除。"));
  };
  const form = h("form", { className: "card", noValidate: true },
    field("項目", title), h("div", { className: "two" }, field("金額（元）", amount), field("誰先付", payer)),
    field("怎麼分", split), rows, hint, error, save,
    h("button", { type: "button", onclick: () => render(b) }, "返回"), e ? remove : null);
  form.onsubmit = (event) => {
    event.preventDefault();
    void run(save, error, async () => render(
      await call<Bill>(e ? "PUT" : "POST", path, { title: title.value, amount: amount.value, payerId: Number(payer.value), split: split.value, shares: shares() }),
      "已儲存。",
    ));
  };
  show(h("h1", {}, e ? "修改費用" : "記一筆"), form);
}

export async function duesPage() {
  const { dues } = await call<{ dues: Due[] }>("GET", "/me/dues");
  const section = (heading: string, list: Due[]) => list.length > 0 && h("div", { className: "receipt" },
    h("div", { className: "total" }, h("h2", {}, heading), h("strong", {}, money(list.reduce((sum, d) => sum + d.amount, 0)))),
    ...list.map((d) => h("a", { className: "rowlink", href: `?p=bill&e=${d.eventId}` },
      h("div", { className: "line" },
        h("div", { className: "who" }, avatar(d.other),
          h("div", {}, h("strong", {}, d.iPay ? `付給 ${d.other}` : `跟 ${d.other} 收`), h("p", { className: "muted small" }, d.title), h("p", { className: "muted small" }, d.when), statusLine(d))),
        h("span", { className: "num" }, money(d.amount))))));
  show(
    h("h1", {}, "我的待繳"),
    dues.length === 0 && h("div", { className: "card" }, h("h2", {}, "都結清了"), h("p", { className: "muted" }, "目前沒有要付或要收的錢。")),
    section("要付", dues.filter((d) => d.iPay && d.status === "unpaid")),
    section("已付，等對方確認", dues.filter((d) => d.iPay && d.status === "paid")),
    section("要收", dues.filter((d) => !d.iPay)),
    dues.length > 0 && h("p", { className: "muted small" }, "只有你自己看得到。點一筆可以標記付款或收款。"),
  );
}

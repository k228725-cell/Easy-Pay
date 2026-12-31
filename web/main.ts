import { billPage, type Due, duesPage } from "./bill";
import { calendarPage } from "./calendar";
import { reportPage } from "./report";
import { type Tag, tagPicker, tagRow } from "./tags";
import { avatar, dateParts, signupStamp, stamp, ticket } from "./ticket";
import { recapPage, yearPage } from "./year";
import { call, errorLine, field, h, leavePage, money, notice, run, show, signIn } from "./ui";

interface Liff {
  init(config: { liffId: string }): Promise<void>;
  isLoggedIn(): boolean;
  login(options: { redirectUri: string }): void;
  getIDToken(): string | null;
  getContext(): { type: string } | null;
  sendMessages(messages: { type: "text"; text: string }[]): Promise<void>;
  closeWindow(): void;
}
declare const liff: Liff;

interface EventDetail {
  id: number; title: string; when: string; startsAt: string; location: string | null; capacity: number | null;
  fee: number | null; note: string | null; host: string; headcount: number; waiting: number;
  cancelled: boolean; started: boolean; canEdit: boolean; canCancel: boolean; canBill: boolean; maxGuests: number;
  mine: { guests: number; status: "going" | "waitlist" } | null;
  people: { name: string; status: "going" | "waitlist" }[];
  tags: Tag[]; groupTags: Tag[];
}
interface MyEvent {
  id: number; title: string; startsAt: string; location: string | null; group: string | null;
  status: "going" | "waitlist"; guests: number; tags: Tag[];
}
interface PastEvent {
  id: number; title: string; startsAt: string; host: boolean; canBill: boolean; bill: "none" | "open" | "settled"; tags: Tag[];
}

/** 從群組打開時，代替使用者在群組送出指令，讓 BOT 用免費回覆貼出卡片 */
async function postToChat(message: string): Promise<boolean> {
  if (liff.getContext()?.type !== "group") return false;
  try {
    await liff.sendMessages([{ type: "text", text: message }]);
    return true;
  } catch {
    return false;
  }
}

function eventForm(heading: string, submitLabel: string, initial: Partial<EventDetail>, submit: (data: object) => Promise<void>, back?: () => void, intro?: string) {
  const input = (name: string, props: Partial<HTMLInputElement>) => {
    const el = h("input");
    Object.assign(el, { name, autocomplete: "off", ...props });
    return el;
  };
  const tags = tagPicker(initial.tags ?? [], initial.groupTags ?? []);
  const error = errorLine();
  const button = h("button", { className: "primary", type: "submit" }, submitLabel);
  const form = h("form", { className: "card", noValidate: true },
    field("活動名稱", input("title", { maxLength: 40, value: initial.title ?? "" })),
    field("時間", input("startsAt", { type: "datetime-local", value: initial.startsAt ?? "" })),
    field("地點", input("location", { maxLength: 100, value: initial.location ?? "" }), "選填"),
    h("div", { className: "two" },
      field("人數上限", input("capacity", { inputMode: "numeric", placeholder: "不限", value: String(initial.capacity ?? "") })),
      field("每人約（元）", input("fee", { inputMode: "numeric", placeholder: "未定", value: String(initial.fee ?? "") }))),
    tags.element,
    field("備註", h("textarea", { name: "note", maxLength: 500, value: initial.note ?? "" }), "選填"),
    error, button,
    back ? h("button", { type: "button", onclick: back }, "返回") : null);
  form.onsubmit = (e) => {
    e.preventDefault();
    void run(button, error, () => submit({ ...Object.fromEntries(new FormData(form)), tags: tags.value() }));
  };
  show(h("h1", {}, heading), notice(intro), form);
}

/** 建立活動。post = 這個頁面是從活動所在的群組打開的，可以直接貼出報名卡片 */
async function createEvent(data: object, g: string, post: boolean) {
  const { id } = await call<{ id: number }>("POST", "/events", { ...data, g });
  if (post && (await postToChat(`活動 ${id}`))) return liff.closeWindow();
  renderEvent(await call<EventDetail>("GET", `/events/${id}`), `活動建立好了！回群組輸入「活動 ${id}」，大家就能報名。`);
}

async function newEventPage(g: string) {
  const group = await call<{ name: string; tags: Tag[] }>("POST", "/group", { g });
  eventForm(`在「${group.name}」開團`, "建立活動", { groupTags: group.tags }, (data) => createEvent(data, g, true));
}

/** 再開一團：照舊活動填好表單，日期先帶之後的同一個星期幾 */
async function repeatPage(from: number, g: string) {
  if (g) await call("POST", "/group", { g });
  const { name, g: group, ...old } = await call<Partial<EventDetail> & { name: string; g: string }>("GET", `/events/${from}/repeat`);
  const d = dateParts(old.startsAt!);
  // 沒有 g 就不是從這個群組的卡片進來的，貼出去可能貼錯群組
  eventForm(`在「${name}」再開一團`, "建立活動", old, (data) => createEvent(data, group, !!g), () => {
    history.replaceState(null, "", `?p=event&e=${from}${g && `&g=${encodeURIComponent(g)}`}`);
    void open();
  }, `內容照「${old.title}」填好了，日期先帶 ${d.month}/${d.day}（${d.weekday}），請確認後再建立。`);
}

function renderEvent(e: EventDetail, message?: string, pressed = false) {
  const error = errorLine();
  const d = dateParts(e.startsAt);
  const act = (button: HTMLButtonElement, method: string, path: string, body?: unknown, done?: string) =>
    run(button, error, async () => {
      const next = await call<EventDetail>(method, `/events/${e.id}${path}`, body);
      // 剛報名才播放蓋章
      renderEvent(next, done, !e.mine && !!next.mine);
    });
  const names = (status: "going" | "waitlist") => e.people.filter((p) => p.status === status).map((p) => h("li", {}, avatar(p.name), p.name));

  const open = !e.cancelled && !e.started;
  let guests = e.mine?.guests ?? 0;
  const count = h("output", {}, "");
  const minus = h("button", { type: "button", ariaLabel: "少帶一位" }, "−");
  const plus = h("button", { type: "button", ariaLabel: "多帶一位" }, "+");
  const save = h("button", { type: "button", className: "primary" }, e.mine ? "更新人數" : "我要去");
  const setGuests = (n: number) => {
    guests = n;
    count.textContent = n ? `帶 ${n} 位朋友` : "只有我";
    minus.disabled = n <= 0;
    plus.disabled = n >= e.maxGuests;
    save.disabled = e.mine !== null && e.mine.guests === n;
  };
  minus.onclick = () => setGuests(guests - 1);
  plus.onclick = () => setGuests(guests + 1);
  save.onclick = () => act(save, "PUT", "/signup", { guests });
  setGuests(guests);
  const leave = h("button", { type: "button", className: "danger" }, "取消報名");
  leave.onclick = () => act(leave, "DELETE", "/signup", undefined, "已取消報名。");

  const cancel = h("button", { type: "button", className: "danger" }, "取消活動");
  cancel.onclick = () => {
    if (confirm(`確定取消「${e.title}」？取消後無法復原。`)) void act(cancel, "POST", "/cancel");
  };
  const edit = () => eventForm("修改活動", "儲存", e, async (data) => {
    renderEvent(await call<EventDetail>("PUT", `/events/${e.id}`, data), "已儲存。");
  }, () => renderEvent(e));

  // 從群組卡片進來的，帶著群組代碼，開好團才能直接貼回群組
  const from = new URLSearchParams(location.search);
  const g = from.get("p") === "event" && from.get("e") === String(e.id) ? from.get("g") : null;
  const again = (!open || e.canEdit) && h("a", { className: "button", href: `?${new URLSearchParams({ p: "new", from: String(e.id), ...(g && { g }) })}` }, "再開一團");

  const mark = e.cancelled ? stamp("已取消", "blue") : signupStamp(e.mine?.status, pressed);
  const going = names("going");
  const waiting = names("waitlist");
  const left = e.capacity === null ? "" : e.headcount >= e.capacity ? "，額滿" : `，還有 ${e.capacity - e.headcount} 個名額`;
  const color = e.tags[0] ? ` c${e.tags[0].color}` : "";
  const facts: [string, string | null][] = [
    ["地點", e.location],
    ["費用", e.fee === null ? null : e.fee ? `每人約 ${money(e.fee)}` : "免費"],
    ["主揪", e.host],
    ["備註", e.note],
  ];

  show(
    notice(message),
    h("div", { className: `pass${color}${open ? "" : " over"}` },
      h("div", { className: "pass-date" },
        h("p", {}, `${d.year} 年　${d.weekday}`), h("p", {}, e.cancelled ? "" : e.started ? "已開始" : d.countdown ?? ""),
        h("strong", {}, `${d.month}/${d.day}`), h("strong", { className: "pass-time" }, d.time)),
      h("div", { className: "pass-tear" }),
      h("div", { className: "pass-body" },
        h("div", { className: "head" }, h("h1", {}, e.title), h("p", { className: "muted small" }, `活動編號 ${e.id}`), tagRow(e.tags), mark),
        h("dl", {}, ...facts.flatMap(([label, value]) => (value ? [h("dt", {}, label), h("dd", {}, value)] : []))))),
    error,
    e.canBill && h("a", { className: "button primary", href: `?p=bill&e=${e.id}` }, "拆帳"),
    open && e.mine?.status === "waitlist" && h("p", { className: "muted" }, "你在候補名單，有空位會自動遞補。"),
    open && h("div", { className: "card" }, h("div", { className: "stepper" }, minus, count, plus), save, e.mine ? leave : null),
    h("div", { className: `card${color}` },
      h("h2", {}, `${e.headcount} 人參加${left}`),
      e.capacity !== null && meter(e.headcount, e.capacity),
      going.length ? h("ol", { className: "crowd" }, ...going) : h("p", { className: "muted" }, open ? "還沒有人報名，當第一個吧。" : "沒有人報名。"),
      waiting.length > 0 && h("h2", {}, `候補 ${e.waiting} 人`),
      waiting.length > 0 && h("ol", { className: "crowd" }, ...waiting)),
    e.canEdit && h("div", { className: "two" }, h("button", { type: "button", onclick: edit }, "修改活動"), e.canCancel && cancel),
    again,
  );
}

function meter(count: number, capacity: number) {
  const bar = h("span");
  bar.style.width = `${Math.min(100, (count / capacity) * 100)}%`;
  return h("div", { className: "meter", ariaHidden: "true" }, bar);
}

async function myEventsPage() {
  const [{ events, past }, { dues }] = await Promise.all([
    call<{ events: MyEvent[]; past: PastEvent[] }>("GET", "/me/events"),
    call<{ dues: Due[] }>("GET", "/me/dues"),
  ]);
  const billLabel = (e: PastEvent) =>
    e.bill === "settled" ? "" : e.bill === "open" ? "記帳中，金額還會變" : e.host ? "還沒拆帳，點進去開始" : "還沒拆帳";
  const reminder = (label: string, tone: string, list: Due[]) =>
    list.length > 0 && h("a", { className: `notice${tone}`, href: "?p=dues" },
      h("span", {}, `${label} ${list.length} 筆`), h("strong", { className: "num" }, money(list.reduce((sum, d) => sum + d.amount, 0))));
  show(
    h("h1", {}, "我的活動"),
    reminder("要付", "", dues.filter((d) => d.iPay && d.status === "unpaid")),
    reminder("要收", " in", dues.filter((d) => !d.iPay)),
    h("div", { className: "list" }, ...(events.length
      ? events.map((e) => ticket(e, `?p=event&e=${e.id}`, {
          stamp: signupStamp(e.status),
          lines: [[e.location, e.group].filter(Boolean).join("　"), e.guests ? `帶 ${e.guests} 位朋友` : null],
        }))
      : [h("div", { className: "card" }, h("h2", {}, "接下來沒有活動"), h("p", { className: "muted" }, "到群組輸入「活動」看看近期有哪些，或輸入「開團」自己揪一場。"))])),
    past.length > 0 && h("h2", { className: "section" }, "最近 90 天"),
    h("div", { className: "list" }, ...past.map((e) => ticket(e, `?p=${e.canBill ? "bill" : "event"}&e=${e.id}`, {
      past: true,
      stamp: e.bill === "settled" ? stamp("已結算", "green") : null,
      lines: [e.host ? "你是主揪" : null, billLabel(e)],
    }))),
  );
}

async function start() {
  const { liffId } = await call<{ liffId: string }>("GET", "/config");
  if (typeof liff === "undefined") throw new Error("連不上 LINE，請檢查網路後再試。");
  await liff.init({ liffId });
  if (!liff.isLoggedIn()) return liff.login({ redirectUri: location.href });
  signIn((await call<{ token: string }>("POST", "/session", { idToken: liff.getIDToken() })).token);

  // 頁面之間不重新載入，不用每次重新登入 LINE
  document.addEventListener("click", (e) => {
    const link = (e.target as Element).closest("a");
    const href = link?.getAttribute("href");
    if (!href?.startsWith("?") || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    history.pushState(null, "", href);
    void open();
  });
  addEventListener("popstate", () => void open());
  await open();
}

const tabs = document.getElementById("tabs")!;

/** 依網址畫出頁面 */
async function open() {
  leavePage();
  const params = new URLSearchParams(location.search);
  const page = params.get("p") ?? "mine";
  tabs.hidden = page === "new";
  // 年報和群組回顧都從月報進去
  const section = page === "year" || page === "recap" ? "report" : page;
  for (const tab of tabs.querySelectorAll("a")) tab.ariaCurrent = tab.getAttribute("href") === `?p=${section}` ? "page" : null;
  await route(page, params).catch(failed);
}

async function route(page: string, params: URLSearchParams) {
  const g = params.get("g") ?? "";
  const eventId = Number(params.get("e"));
  if (page === "new") {
    const from = Number(params.get("from"));
    return from ? repeatPage(from, g) : newEventPage(g);
  }
  if (page === "event" && eventId) {
    // 第一次從群組連結進來的人，先確認群組身分
    if (g) await call("POST", "/group", { g });
    return renderEvent(await call<EventDetail>("GET", `/events/${eventId}`));
  }
  if (page === "calendar") {
    // 連結過期也沒關係，還是可以看自己其他群組的活動
    if (g) await call("POST", "/group", { g }).catch(() => {});
    return calendarPage(params.get("m"), Number(params.get("d")));
  }
  if (page === "report") return reportPage(params.get("m"));
  if (page === "year") return yearPage(params.get("y"));
  if (page === "recap") return recapPage(params.get("y"), g);
  if (page === "bill" && eventId) return billPage(eventId);
  if (page === "dues") return duesPage();
  return myEventsPage();
}

const failed = (e: Error) => show(h("h1", {}, "打不開這個頁面"), h("p", {}, e.message));

start().catch(failed);

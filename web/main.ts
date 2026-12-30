import { billPage, duesPage } from "./bill";
import { calendarPage } from "./calendar";
import { type Tag, tagPicker, tagRow } from "./tags";
import { call, errorLine, field, h, run, show, signIn } from "./ui";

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
  id: number; title: string; when: string; location: string | null; group: string | null;
  status: "going" | "waitlist"; guests: number; tags: Tag[];
}
interface PastEvent {
  id: number; title: string; when: string; host: boolean; canBill: boolean; bill: "none" | "open" | "settled"; tags: Tag[];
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

function eventForm(heading: string, submitLabel: string, initial: Partial<EventDetail>, submit: (data: object) => Promise<void>, back?: () => void) {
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
  show(h("h1", {}, heading), form);
}

async function newEventPage(g: string) {
  const group = await call<{ name: string; tags: Tag[] }>("POST", "/group", { g });
  eventForm(`在「${group.name}」開團`, "建立活動", { groupTags: group.tags }, async (data) => {
    const { id } = await call<{ id: number }>("POST", "/events", { ...data, g });
    if (await postToChat(`活動 ${id}`)) return liff.closeWindow();
    renderEvent(await call<EventDetail>("GET", `/events/${id}`), `活動建立好了！回群組輸入「活動 ${id}」，大家就能報名。`);
  });
}

function renderEvent(e: EventDetail, message?: string) {
  const error = errorLine();
  const act = (button: HTMLButtonElement, method: string, path: string, body?: unknown, done?: string) =>
    run(button, error, async () => renderEvent(await call<EventDetail>(method, `/events/${e.id}${path}`, body), done));
  const names = (status: "going" | "waitlist") => e.people.filter((p) => p.status === status).map((p) => h("li", {}, p.name));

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

  const status = e.cancelled ? "活動已取消" : e.started ? "活動已開始"
    : e.mine?.status === "going" ? "你已報名" : e.mine ? "你在候補名單，有空位會自動遞補" : null;
  const going = names("going");
  const waiting = names("waitlist");
  const capacity = e.capacity === null ? "" : `/${e.capacity}`;

  show(
    h("div", {}, h("p", { className: "muted" }, `#${e.id}`), h("h1", {}, e.title), status && h("p", { className: "muted" }, status), tagRow(e.tags)),
    message ? h("p", { className: "card", role: "status" }, message) : null,
    h("div", { className: "card" }, h("dl", {},
      h("dt", {}, "時間"), h("dd", {}, e.when),
      ...(e.location ? [h("dt", {}, "地點"), h("dd", {}, e.location)] : []),
      ...(e.fee !== null ? [h("dt", {}, "費用"), h("dd", {}, e.fee ? `每人約 ${e.fee.toLocaleString()} 元` : "免費")] : []),
      h("dt", {}, "主揪"), h("dd", {}, e.host),
      ...(e.note ? [h("dt", {}, "備註"), h("dd", {}, e.note)] : []))),
    error,
    e.canBill && h("a", { className: "button primary", href: `?p=bill&e=${e.id}` }, "拆帳"),
    open && h("div", { className: "card" }, h("div", { className: "stepper" }, minus, count, plus), save, e.mine ? leave : null),
    h("div", { className: "card" },
      h("div", {}, h("h2", {}, `參加 ${e.headcount}${capacity} 人`), going.length ? h("ol", {}, ...going) : h("p", { className: "muted" }, "還沒有人報名")),
      waiting.length > 0 && h("div", {}, h("h2", {}, `候補 ${e.waiting} 人`), h("ol", {}, ...waiting))),
    e.canEdit && h("div", { className: "two" }, h("button", { type: "button", onclick: edit }, "修改活動"), e.canCancel && cancel),
  );
}

async function myEventsPage() {
  const { events, past } = await call<{ events: MyEvent[]; past: PastEvent[] }>("GET", "/me/events");
  const billLabel = (e: PastEvent) =>
    e.bill === "settled" ? "已結算" : e.bill === "open" ? "記帳中" : e.host ? "還沒拆帳，點進去開始" : "還沒拆帳";
  show(
    h("h1", {}, "我的活動"),
    ...(events.length
      ? events.map((e) => h("a", { className: "card", href: `?p=event&e=${e.id}` },
          h("h2", {}, e.title),
          h("p", {}, e.when),
          h("p", { className: "muted" }, [e.location, e.group].filter(Boolean).join("・")),
          h("p", { className: "muted" }, (e.status === "going" ? "已報名" : "候補中") + (e.guests ? `，帶 ${e.guests} 位朋友` : "")),
          tagRow(e.tags)))
      : [h("p", { className: "muted" }, "你目前沒有報名任何活動。到群組輸入「活動」看看近期有哪些。")]),
    h("div", { className: "two" },
      h("a", { className: "button", href: "?p=calendar" }, "行事曆"),
      h("a", { className: "button", href: "?p=dues" }, "我的待繳")),
    past.length > 0 && h("h2", { className: "section" }, "最近 90 天"),
    ...past.map((e) => h("a", { className: "card", href: `?p=${e.canBill ? "bill" : "event"}&e=${e.id}` },
      h("h2", {}, e.title),
      h("p", {}, e.when),
      h("p", { className: "muted" }, (e.host ? "你是主揪・" : "") + billLabel(e)),
      tagRow(e.tags))),
  );
}

async function start() {
  const { liffId } = await call<{ liffId: string }>("GET", "/config");
  if (typeof liff === "undefined") throw new Error("連不上 LINE，請檢查網路後再試。");
  await liff.init({ liffId });
  if (!liff.isLoggedIn()) return liff.login({ redirectUri: location.href });
  signIn((await call<{ token: string }>("POST", "/session", { idToken: liff.getIDToken() })).token);

  // LIFF 初始化完成後，網址才會帶上原本的參數
  const params = new URLSearchParams(location.search);
  const g = params.get("g") ?? "";
  const eventId = Number(params.get("e"));
  if (params.get("p") === "new") return newEventPage(g);
  if (params.get("p") === "event" && eventId) {
    // 第一次從群組連結進來的人，先確認群組身分
    if (g) await call("POST", "/group", { g });
    return renderEvent(await call<EventDetail>("GET", `/events/${eventId}`));
  }
  if (params.get("p") === "calendar") {
    // 連結過期也沒關係，還是可以看自己其他群組的活動
    if (g) await call("POST", "/group", { g }).catch(() => {});
    return calendarPage(params.get("m"), Number(params.get("d")));
  }
  if (params.get("p") === "bill" && eventId) return billPage(eventId);
  if (params.get("p") === "dues") return duesPage();
  return myEventsPage();
}

start().catch((e: Error) => show(h("h1", {}, "打不開這個頁面"), h("p", {}, e.message)));

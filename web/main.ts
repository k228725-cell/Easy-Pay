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
  cancelled: boolean; started: boolean; canEdit: boolean; maxGuests: number;
  mine: { guests: number; status: "going" | "waitlist" } | null;
  people: { name: string; status: "going" | "waitlist" }[];
}
interface MyEvent {
  id: number; title: string; when: string; location: string | null; group: string | null;
  status: "going" | "waitlist"; guests: number;
}

const app = document.getElementById("app")!;
let session = "";

type Child = Node | string | null | false;
/** 建立元素。文字一律走 textContent，使用者輸入的內容不會被當成 HTML。 */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...present(children));
  return el;
}

const present = (children: Child[]) => children.filter((c): c is Node | string => c !== null && c !== false);

const show = (...children: Child[]) => {
  app.replaceChildren(...present(children));
  scrollTo(0, 0);
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(session && { Authorization: `Bearer ${session}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }).catch(() => {
    throw new Error("連不上網路，請檢查連線後再試。");
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? "系統忙碌中，請稍後再試。");
  return data as T;
}

const errorLine = () => h("p", { className: "error", role: "alert", hidden: true });

/** 執行期間鎖住按鈕，避免連點送出兩次；失敗時顯示原因 */
async function run(button: HTMLButtonElement, error: HTMLElement, task: () => Promise<void>) {
  button.disabled = true;
  error.hidden = true;
  try {
    await task();
  } catch (e) {
    error.textContent = (e as Error).message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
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
  const field = (label: string, control: HTMLElement, hint?: string) =>
    h("label", {}, h("span", {}, label, hint ? h("span", { className: "hint" }, `　${hint}`) : null), control);
  const error = errorLine();
  const button = h("button", { className: "primary", type: "submit" }, submitLabel);
  const form = h("form", { className: "card", noValidate: true },
    field("活動名稱", input("title", { maxLength: 40, value: initial.title ?? "" })),
    field("時間", input("startsAt", { type: "datetime-local", value: initial.startsAt ?? "" })),
    field("地點", input("location", { maxLength: 100, value: initial.location ?? "" }), "選填"),
    h("div", { className: "two" },
      field("人數上限", input("capacity", { inputMode: "numeric", placeholder: "不限", value: String(initial.capacity ?? "") })),
      field("每人約（元）", input("fee", { inputMode: "numeric", placeholder: "未定", value: String(initial.fee ?? "") }))),
    field("備註", h("textarea", { name: "note", maxLength: 500, value: initial.note ?? "" }), "選填"),
    error, button,
    back ? h("button", { type: "button", onclick: back }, "返回") : null);
  form.onsubmit = (e) => {
    e.preventDefault();
    void run(button, error, () => submit(Object.fromEntries(new FormData(form))));
  };
  show(h("h1", {}, heading), form);
}

async function newEventPage(g: string) {
  const group = await call<{ name: string }>("POST", "/group", { g });
  eventForm(`在「${group.name}」開團`, "建立活動", {}, async (data) => {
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
    h("div", {}, h("p", { className: "muted" }, `#${e.id}`), h("h1", {}, e.title), status && h("p", { className: "muted" }, status)),
    message ? h("p", { className: "card", role: "status" }, message) : null,
    h("div", { className: "card" }, h("dl", {},
      h("dt", {}, "時間"), h("dd", {}, e.when),
      ...(e.location ? [h("dt", {}, "地點"), h("dd", {}, e.location)] : []),
      ...(e.fee !== null ? [h("dt", {}, "費用"), h("dd", {}, e.fee ? `每人約 ${e.fee.toLocaleString()} 元` : "免費")] : []),
      h("dt", {}, "主揪"), h("dd", {}, e.host),
      ...(e.note ? [h("dt", {}, "備註"), h("dd", {}, e.note)] : []))),
    error,
    open && h("div", { className: "card" }, h("div", { className: "stepper" }, minus, count, plus), save, e.mine ? leave : null),
    h("div", { className: "card" },
      h("div", {}, h("h2", {}, `參加 ${e.headcount}${capacity} 人`), going.length ? h("ol", {}, ...going) : h("p", { className: "muted" }, "還沒有人報名")),
      waiting.length > 0 && h("div", {}, h("h2", {}, `候補 ${e.waiting} 人`), h("ol", {}, ...waiting))),
    e.canEdit && h("div", { className: "two" }, h("button", { type: "button", onclick: edit }, "修改活動"), cancel),
  );
}

async function myEventsPage() {
  const { events } = await call<{ events: MyEvent[] }>("GET", "/me/events");
  show(
    h("h1", {}, "我的活動"),
    ...(events.length
      ? events.map((e) => h("a", { className: "card", href: `?p=event&e=${e.id}` },
          h("h2", {}, e.title),
          h("p", {}, e.when),
          h("p", { className: "muted" }, [e.location, e.group].filter(Boolean).join("・")),
          h("p", { className: "muted" }, (e.status === "going" ? "已報名" : "候補中") + (e.guests ? `，帶 ${e.guests} 位朋友` : ""))))
      : [h("p", { className: "muted" }, "你目前沒有報名任何活動。到群組輸入「活動」看看近期有哪些。")]),
  );
}

async function start() {
  const { liffId } = await call<{ liffId: string }>("GET", "/config");
  if (typeof liff === "undefined") throw new Error("連不上 LINE，請檢查網路後再試。");
  await liff.init({ liffId });
  if (!liff.isLoggedIn()) return liff.login({ redirectUri: location.href });
  session = (await call<{ token: string }>("POST", "/session", { idToken: liff.getIDToken() })).token;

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
  return myEventsPage();
}

start().catch((e: Error) => show(h("h1", {}, "打不開這個頁面"), h("p", {}, e.message)));

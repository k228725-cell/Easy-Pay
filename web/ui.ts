const app = document.getElementById("app")!;
let session = "";
/** 換頁就加 1，用來丟掉上一頁還沒回來的資料 */
let visit = 0;
export const signIn = (token: string) => void (session = token);

export type Child = Node | string | null | false;
/** 建立元素。文字一律走 textContent，使用者輸入的內容不會被當成 HTML。 */
export function h<K extends keyof HTMLElementTagNameMap>(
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

export function leavePage() {
  visit++;
  app.ariaBusy = "true";
}

export const show = (...children: Child[]) => {
  app.ariaBusy = "false";
  app.replaceChildren(...present(children));
  scrollTo(0, 0);
};

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const from = visit;
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(session && { Authorization: `Bearer ${session}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }).catch(() => {
    if (from !== visit) return new Promise<never>(() => {});
    throw new Error("連不上網路，請檢查連線後再試。");
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  // 使用者已經換頁：不再往下執行，才不會蓋掉新的畫面
  if (from !== visit) return new Promise(() => {});
  if (!res.ok) throw new Error(data.error ?? "系統忙碌中，請稍後再試。");
  return data as T;
}

export const errorLine = () => h("p", { className: "error", role: "alert", hidden: true });

/** 執行期間鎖住按鈕，避免連點送出兩次；失敗時顯示原因 */
export async function run(button: HTMLButtonElement, error: HTMLElement, task: () => Promise<void>) {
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

export const field = (label: string, control: HTMLElement, hint?: string) =>
  h("label", {}, h("span", {}, label, hint ? h("span", { className: "hint" }, `　${hint}`) : null), control);

export const notice = (message?: string) => (message ? h("p", { className: "message", role: "status" }, message) : null);

export const money = (n: number) => `${n.toLocaleString("en-US")} 元`;

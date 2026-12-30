import { type Child, h } from "./ui";

export interface Tag { name: string; color: number }

const MAX_TAGS = 3;

export const dot = (tag: Tag | undefined, mine = true) => h("span", { className: `dot${mine ? " mine" : ""}${tag ? ` c${tag.color}` : ""}` });

export const tagRow = (tags: Tag[]): Child =>
  tags.length > 0 && h("div", { className: "tags" }, ...tags.map((t) => h("span", { className: "tag" }, dot(t), t.name)));

/** 表單的標籤欄位：點選群組用過的標籤，或輸入新的。 */
export function tagPicker(initial: Tag[], suggestions: Tag[]) {
  const key = (name: string) => name.normalize("NFKC").replace(/^[#\s]+/, "").trim().toLowerCase();
  const options = new Map<string, Tag | { name: string }>([...initial, ...suggestions].map((t) => [key(t.name), t]));
  // 用加入的順序存，第一個標籤決定行事曆的顏色
  const chosen = new Set(initial.map((t) => key(t.name)));

  const chips = h("div", { className: "tags" });
  const input = h("input", { maxLength: 10, autocomplete: "off", placeholder: "例如：羽球", ariaLabel: "新標籤" });
  const add = h("button", { type: "button" }, "加入");
  const draw = () => {
    const full = chosen.size >= MAX_TAGS;
    chips.replaceChildren(...[...options].map(([k, tag]) => {
      const on = chosen.has(k);
      return h("button", {
        type: "button", className: "tag", ariaPressed: String(on), disabled: full && !on,
        onclick: () => {
          if (!chosen.delete(k)) chosen.add(k);
          draw();
          ([...chips.children][[...options.keys()].indexOf(k)] as HTMLElement).focus();
        },
      }, "color" in tag ? dot(tag) : null, tag.name);
    }));
    chips.hidden = options.size === 0;
    input.disabled = add.disabled = full;
  };
  const commit = () => {
    const name = input.value.trim().replace(/^#+\s*/, "");
    const k = key(name);
    if (!k || chosen.size >= MAX_TAGS) return;
    if (!options.has(k)) options.set(k, { name });
    chosen.add(k);
    input.value = "";
    draw();
  };
  add.onclick = () => {
    commit();
    if (!input.disabled) input.focus();
  };
  input.onkeydown = (e) => {
    // 注音選字時的 Enter 不算
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    commit();
  };
  draw();

  return {
    element: h("div", { className: "field", role: "group", ariaLabel: "標籤" },
      h("span", {}, "標籤", h("span", { className: "hint" }, `　選填，最多 ${MAX_TAGS} 個；行事曆用第一個的顏色`)),
      chips, h("div", { className: "add" }, input, add)),
    /** 打了字但沒按加入的，也一起算進去 */
    value: () => {
      commit();
      return [...chosen].map((k) => options.get(k)!.name);
    },
  };
}

export type Command =
  | { type: "help" | "new" | "list" | "mine" }
  | { type: "show" | "roster" | "leave"; id: number }
  | { type: "join"; id: number; guests: number | null }
  | { type: "nickname"; name: string };

/**
 * 整句完全符合才算指令，群組平常聊天提到「活動」「報名」不會誤觸。
 * 全形的「＋」、數字和空白會先轉成半形。
 */
export function parseCommand(raw: string): Command | null {
  const input = raw.normalize("NFKC").trim();
  switch (input) {
    case "說明": return { type: "help" };
    case "開團": return { type: "new" };
    case "活動": return { type: "list" };
    case "我的活動": return { type: "mine" };
  }
  const nickname = /^叫我\s+(\S.{0,19})$/.exec(input);
  if (nickname) return { type: "nickname", name: nickname[1]!.trim() };

  const match = /^(活動|名單|報名|取消)\s*#?(\d{1,9})(?:\s*\+\s*(\d{1,3}))?$/.exec(input);
  if (!match) return null;
  const id = Number(match[2]);
  const guests = match[3] === undefined ? null : Number(match[3]);
  if (match[1] === "報名") return { type: "join", id, guests };
  if (guests !== null) return null;
  return { type: match[1] === "活動" ? "show" : match[1] === "名單" ? "roster" : "leave", id };
}

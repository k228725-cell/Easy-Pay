const encoder = new TextEncoder();

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  // 空字串代表密鑰沒設定好，此時任何人都能偽造簽章，必須直接擋下
  if (!secret) throw new Error("signing secret is not configured");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const toBase64Url = (bytes: Uint8Array) =>
  toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fromBase64Url = (text: string) => fromBase64(text.replaceAll("-", "+").replaceAll("_", "/"));

/** 驗證 LINE webhook 的 x-line-signature */
export async function verifyLineSignature(secret: string, body: string, signature: string | undefined) {
  const given = signature ? fromBase64(signature) : null;
  if (!given) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), given, encoder.encode(body));
}

export type TokenKind = "group" | "session";

/** 產生有期限的簽章代碼。kind 會一起簽進去，群組代碼不能拿來當登入憑證用。 */
export async function signToken(secret: string, kind: TokenKind, subject: string, expiresAt: number) {
  const payload = toBase64Url(encoder.encode(JSON.stringify([kind, subject, expiresAt])));
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(mac))}`;
}

/** 驗證成功回傳 subject，偽造、過期或種類不符回傳 null */
export async function readToken(secret: string, kind: TokenKind, token: string, now: number) {
  const [payload, mac, ...rest] = token.split(".");
  if (!payload || !mac || rest.length) return null;
  const given = fromBase64Url(mac);
  if (!given) return null;
  if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), given, encoder.encode(payload)))) return null;
  const [tokenKind, subject, expiresAt] = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)!)) as [string, string, number];
  return tokenKind === kind && expiresAt > now ? subject : null;
}

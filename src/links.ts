import { signToken } from "./crypto";
import type { Env } from "./env";

const GROUP_LINK_TTL = 30 * 24 * 60 * 60 * 1000;

export const groupToken = (env: Env, groupId: string, now: number) =>
  signToken(env.SIGNING_SECRET, "group", groupId, now + GROUP_LINK_TTL);

export function liffUrl(env: Env, params: Record<string, string>) {
  return `https://liff.line.me/${env.LIFF_ID}?${new URLSearchParams(params)}`;
}

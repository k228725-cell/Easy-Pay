import type { Context } from "hono";
import type { Env } from "../env";

export type App = { Bindings: Env; Variables: { userId: string } };
export type Ctx = Context<App>;

export const fail = (c: Ctx, status: 400 | 401 | 403 | 404 | 409, error: string) => c.json({ error }, status);

export async function body(c: Ctx): Promise<Record<string, unknown>> {
  const value: unknown = await c.req.json().catch(() => null);
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

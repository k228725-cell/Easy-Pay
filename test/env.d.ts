import type { Env } from "../src/env";

declare global {
  namespace Cloudflare {
    interface Env extends EnvForTest {}
  }
}
interface EnvForTest extends Env {
  TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
}

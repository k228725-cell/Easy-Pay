import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2026-08-01",
        d1Databases: ["DB"],
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("migrations"),
          LINE_CHANNEL_SECRET: "test-channel-secret",
          LINE_CHANNEL_ACCESS_TOKEN: "test-access-token",
          LINE_LOGIN_CHANNEL_ID: "1234567890",
          LIFF_ID: "1234567890-testliff",
          SIGNING_SECRET: "test-signing-secret",
        },
      },
    }),
  ],
  test: { include: ["test/**/*.test.ts"] },
}));

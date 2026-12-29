// 部署用的入口：index.ts 的 webhook 與 API，加上建置好的網頁。
import page from "../dist/web/index.html";
import type { Env } from "./env";
import worker from "./index";

export default {
  ...worker,
  fetch(request, env, ctx) {
    if (request.method === "GET" && new URL(request.url).pathname === "/") {
      return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
    }
    return worker.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

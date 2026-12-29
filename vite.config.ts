import { defineConfig, type Plugin } from "vite";

/** 把 JS 和 CSS 併進 index.html，整個網頁就是一個檔案，可以跟著 Worker 一起部署 */
const inlineAssets: Plugin = {
  name: "inline-assets",
  enforce: "post",
  generateBundle(_options, bundle) {
    const html = bundle["index.html"];
    if (html?.type !== "asset") throw new Error("index.html missing from build");
    let page = String(html.source);
    for (const [file, item] of Object.entries(bundle)) {
      if (item === html) continue;
      const [tag, replacement] = item.type === "chunk"
        ? [new RegExp(`<script[^>]*src="[^"]*${file}"[^>]*></script>`), `<script type="module">${item.code.replaceAll("</script", "<\\/script")}</script>`]
        : [new RegExp(`<link[^>]*href="[^"]*${file}"[^>]*>`), `<style>${item.source}</style>`];
      if (!tag.test(page)) throw new Error(`${file} is not referenced by index.html`);
      page = page.replace(tag, () => replacement);
      delete bundle[file];
    }
    html.source = page;
  },
};

export default defineConfig({
  root: "web",
  plugins: [inlineAssets],
  build: { outDir: "../dist/web", emptyOutDir: true },
});

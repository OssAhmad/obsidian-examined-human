import esbuild from "esbuild";
import process from "process";
import { builtinModules } from "module";
import { fileURLToPath } from "url";
import { readFileSync } from "fs";

const prod = process.argv[2] === "production";

// Normalize line endings for embedded SQL assets so Windows and Linux
// checkouts produce identical main.js release artifacts.
const normalizeSqlLineEndings = {
  name: "eh-normalize-sql",
  setup(build) {
    build.onLoad({ filter: /\.sql$/ }, (args) => ({
      contents: readFileSync(args.path, "utf8").replaceAll("\r\n", "\n"),
      loader: "text",
    }));
  },
};

// Bundle the isolated browser worker into main.js. The plugin deployment
// remains limited to main.js, manifest.json and styles.css.
const analyticsWorker = {
  name: "eh-analytics-worker",
  setup(build) {
    build.onResolve({ filter: /^eh:analytics-worker$/ }, () => ({ path: "analytics-worker", namespace: "eh-worker" }));
    build.onLoad({ filter: /.*/, namespace: "eh-worker" }, async () => {
      const worker = await esbuild.build({
        entryPoints: [fileURLToPath(new URL("src/analytics/worker.ts", import.meta.url))],
        bundle: true, write: false, platform: "browser", format: "iife", target: "es2018",
        minify: prod, logLevel: "silent",
      });
      return { contents: `export default ${JSON.stringify(worker.outputFiles[0].text)};`, loader: "js",
        watchFiles: [fileURLToPath(new URL("src/analytics/worker.ts", import.meta.url)), fileURLToPath(new URL("src/analytics/query.ts", import.meta.url)), fileURLToPath(new URL("src/analytics/types.ts", import.meta.url))] };
    });
  },
};

const context = await esbuild.context({
  entryPoints: [fileURLToPath(new URL("src/main.ts", import.meta.url))],
  bundle: true,
  plugins: [normalizeSqlLineEndings, analyticsWorker],
  external: [
    "obsidian",
    "electron",
    "node:*",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules,
  ],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  banner: {
    js: `/*! Bundled third-party notices\n${readFileSync(new URL("./THIRD_PARTY_NOTICES.md", import.meta.url), "utf8").replaceAll("\r\n", "\n").replaceAll("*/", "* /")}\n*/`,
  },
  loader: {
    ".wasm": "binary",
    ".sql": "text",
  },
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}

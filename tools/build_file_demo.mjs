import { readFile, writeFile } from "node:fs/promises";

// file:// では ES モジュールの読み込みが止められる。試し用だけ同じ画面を 1 本にまとめる。
const folder = new URL("../assets/js/", import.meta.url);
const names = ["model.js", "sync.js", "demo.js", "main.js"];
const scripts = await Promise.all(names.map(async (name) => {
  const source = await readFile(new URL(name, folder), "utf8");
  return source.replace(/^import \{[^\n]+\} from "[^"]+";\r?\n/gm, "")
    .replace(/^export \{[^\n]+\};\r?\n/gm, "").replace(/^export /gm, "").trim();
}));
const banner = "// 自動生成。元の JS を直したら node tools/build_file_demo.mjs を実行する。";
await writeFile(new URL("file-demo.js", folder), `${banner}\n(() => {\n"use strict";\n\n${scripts.join("\n\n")}\n})();\n`);

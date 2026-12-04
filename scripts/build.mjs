import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const output = "dist/domarchia.user.js";
const header = await readFile("scripts/header.txt", "utf8").then(text => text.replaceAll("\r\n", "\n"));
const { outputFiles } = await build({
  entryPoints: ["src/main.js"], bundle: true, format: "iife", target: "es2020",
  minify: false, charset: "utf8", legalComments: "inline", write: false,
  banner: { js: header.trimEnd() + '\n"use strict";' }
});
const generated = Buffer.from(outputFiles[0].contents);
const checking = process.argv.includes("--check");
const bytes = checking ? await readFile(output) : generated;
if (bytes.length >= 1800000 || !bytes.equals(generated) ||
    !bytes.toString("utf8").startsWith("// ==UserScript==\n") ||
    !bytes.toString("utf8").includes('// ==/UserScript==\n"use strict";')) {
  throw new Error("产物过大、头部无效或与当前未压缩构建不一致");
}
if (!checking) {
  await mkdir("dist", { recursive: true });
  await writeFile(output, bytes);
}
console.log(output, bytes.length, "bytes");

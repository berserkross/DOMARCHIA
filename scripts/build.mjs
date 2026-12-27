import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { editions, headerFor } from "./editions.mjs";

const source = await readFile("scripts/header.txt", "utf8");
const checking = process.argv.includes("--check");
if (!checking) await mkdir("dist", { recursive: true });

for (const edition of editions) {
  const header = headerFor(edition, source);
  const { outputFiles, metafile } = await build({
    entryPoints: [edition.entry], bundle: true, format: "iife", target: "es2020", metafile: true,
    minify: false, charset: "utf8", legalComments: "inline", write: false,
    banner: { js: header + '\n"use strict";' }
  });
  const generated = Buffer.from(outputFiles[0].contents);
  const bytes = checking ? await readFile(edition.output) : generated;
  if (bytes.length >= 1800000 || !bytes.equals(generated) ||
      !bytes.toString("utf8").startsWith("// ==UserScript==\n") ||
      !bytes.toString("utf8").includes('// ==/UserScript==\n"use strict";')) {
    throw new Error(edition.output + " 过大、头部无效或与当前未压缩构建不一致");
  }
  if (edition.local && (!/^\/\/ @noframes$/m.test(header) ||
      Object.keys(metafile.inputs).some(file => /\/(frames|frame-agent|frame-collect)\.js$/.test(file)) ||
      /\b(postMessage|MessageChannel|contentWindow)\b/.test(bytes.toString("utf8")))) {
    throw new Error("无代理版缺少 @noframes 或包含跨窗口通信代码");
  }
  if (!checking) await writeFile(edition.output, bytes);
  console.log(edition.output, bytes.length, "bytes");
}

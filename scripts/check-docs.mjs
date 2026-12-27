// 校验 README 与仓库是否一致：版本号、安装链接、路径、命令、测试数、产物上限。
// 任何一处漂移都返回非零退出码，CI 会因此失败。
import { execFileSync } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { editions, headerFor } from "./editions.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const at = path => join(root, path);
const failures = [];
const checks = [];
const ok = message => checks.push(message);
const fail = message => failures.push(message);

const readme = await readFile(at("README.md"), "utf8");
const header = await readFile(at("scripts/header.txt"), "utf8");
const build = await readFile(at("scripts/build.mjs"), "utf8");
const pkg = JSON.parse(await readFile(at("package.json"), "utf8"));

// 大小写精确的存在性检查：Windows 本地不敏感、CI 的 Ubuntu 敏感，
// 这里逐级比对目录项，让本地就能发现只在 CI 失败的问题。
const listingCache = new Map();
async function entries(directory) {
  if (!listingCache.has(directory)) {
    listingCache.set(directory, await readdir(directory).catch(() => null));
  }
  return listingCache.get(directory);
}
async function existsExact(relative) {
  const parts = relative.split(/[\\/]+/).filter(part => part && part !== ".");
  let current = root;
  for (const part of parts) {
    const names = await entries(current);
    if (!names || !names.includes(part)) return false;
    current = join(current, part);
  }
  return true;
}

// 1. 名称与版本：README 首行、header、package.json 三者一致
const firstLine = readme.split(/\r?\n/, 1)[0];
const readmeTitle = firstLine.match(/^#\s+(.+?)\s*·\s*v(\S+)$/);
const headerName = header.match(/@name\s+(\S+)/)?.[1];
const headerVersion = header.match(/@version\s+(\S+)/)?.[1];
if (!readmeTitle) {
  fail("README 首行不是「# 名称 · vX.Y.Z」格式");
} else {
  const [, name, version] = readmeTitle;
  if (name !== headerName) fail(`README 标题名称 ${name} ≠ header @name ${headerName}`);
  if (version !== headerVersion) fail(`README 标题版本 v${version} ≠ header @version ${headerVersion}`);
  if (version !== pkg.version) fail(`README 标题版本 v${version} ≠ package.json ${pkg.version}`);
  if (headerVersion !== pkg.version) fail(`header @version ${headerVersion} ≠ package.json ${pkg.version}`);
}
if (failures.length === 0) ok(`版本 ${pkg.version}：README / header / package.json 一致`);

// 2. 产物路径、文件存在与大小上限
for (const edition of editions) {
  const distFile = edition.output;
  const distStat = await stat(at(distFile)).catch(() => null);
  if (!distStat) {
    fail(`产物 ${distFile} 不存在`);
    continue;
  }
  const generated = await readFile(at(distFile), "utf8");
  if (!generated.startsWith(headerFor(edition, header) + "\n")) fail(`产物 ${distFile} 的元数据不一致`);
  if (!readme.includes(edition.name)) fail(`README 未标明 ${edition.name}`);
  if (!readme.includes(`(${distFile})`) && !readme.includes(`\`${distFile}\``)) {
    fail(`README 未引用产物 ${distFile}`);
  }
}
const limit = build.match(/bytes\.length >= (\d+)/)?.[1];
if (!limit) {
  fail("scripts/build.mjs 里找不到产物上限常量");
} else {
  const formatted = Number(limit).toLocaleString("en-US");
  if (!readme.includes(`${formatted} 字节`)) fail(`README 未声明「${formatted} 字节」的产物上限`);
  else ok(`产物上限 ${formatted} 字节与构建脚本一致`);
}

// 3. 一键安装链接：README、git remote、package.json 三处必须指向同一个仓库
const gitRemote = (() => {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
})();
const fromRemote = gitRemote.match(/github\.com[/:]([^/]+)\/(.+?)(?:\.git)?$/);
const fromPackage = (pkg.repository?.url ?? "").match(/github\.com[/:]([^/]+)\/(.+?)(?:\.git)?$/);
if (!fromRemote) fail("无法从 git remote origin 解析 GitHub 仓库");
if (!fromPackage) fail("package.json 缺少 repository.url");
if (fromRemote && fromPackage && fromRemote[2] !== fromPackage[2]) {
  fail(`package.json repository (${fromPackage[2]}) ≠ git remote (${fromRemote[2]})`);
}
if (fromRemote) for (const { output: distFile } of editions) {
  const expected = `https://raw.githubusercontent.com/${fromRemote[1]}/${fromRemote[2]}/main/${distFile}`;
  if (!readme.includes(expected)) fail(`README 安装链接不是 ${expected}`);
  else ok(`安装链接指向 ${expected}`);
}

// 4. Markdown 相对链接与锚点
function slug(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
}
const headings = new Set(
  [...readme.matchAll(/^#{1,6}\s+(.+)$/gm)].map(match => slug(match[1]))
);
const linkTargets = [...readme.matchAll(/\]\(([^)]+)\)/g)]
  .map(match => match[1].replace(/^<|>$/g, "").trim().split(/\s+"/)[0])
  .filter(target => !/^(https?:|mailto:)/.test(target));
const brokenLinks = [];
for (const target of new Set(linkTargets)) {
  if (target.startsWith("#")) {
    if (!headings.has(decodeURIComponent(target.slice(1)))) brokenLinks.push(target);
    continue;
  }
  const path = target.split("#")[0];
  if (path && !(await existsExact(path))) brokenLinks.push(target);
}
for (const target of brokenLinks) fail(`README 链接无法解析：${target}`);
if (linkTargets.length) ok(`${new Set(linkTargets).size} 个相对链接与锚点全部可解析`);

// 5. 行内代码里的仓库路径（允许 ./ 前缀与 :行号 后缀）
const inlinePaths = new Set(
  [...readme.matchAll(/`(\.?\/?(?:src|scripts|tests|docs|ADR|dist|artifacts)\/[^`\s]*)`/g)]
    .map(match => match[1].replace(/:\d+(?::\d+)?$/, "").replace(/[，。、,.;]+$/, "").replace(/\/$/, ""))
    .filter(Boolean)
);
const missingPaths = [];
for (const path of inlinePaths) {
  if (!(await existsExact(path))) missingPaths.push(path);
}
for (const path of missingPaths) fail(`README 提到的仓库路径不存在：${path}`);
if (inlinePaths.size) ok(`${inlinePaths.size} 个行内路径全部存在（大小写精确）`);

// 6. pnpm 子命令必须已定义（支持 pnpm run X；install/add/dlx/exec 不检查）
const ignored = new Set(["install", "i", "add", "dlx", "exec", "why", "list"]);
const pnpmTasks = new Set(
  [...readme.matchAll(/pnpm\s+(?:run\s+)?([a-z][\w:-]*)/g)]
    .map(match => match[1])
    .filter(task => !ignored.has(task))
);
const declared = Object.keys(pkg.scripts ?? {});
const unknownTasks = [...pnpmTasks].filter(task => !declared.includes(task));
for (const task of unknownTasks) fail(`README 使用了未定义的 pnpm 脚本：${task}`);
if (pnpmTasks.size && !unknownTasks.length) ok(`pnpm 脚本 ${[...pnpmTasks].join(", ")} 均已定义`);

// 7. 测试数量：README 的「N 项测试」必须等于 tests/ 里的用例定义数
const testFiles = (await readdir(at("tests"))).filter(file => file.endsWith(".test.js"));
let testCount = 0;
for (const file of testFiles) {
  const source = await readFile(at(`tests/${file}`), "utf8");
  testCount += [...source.matchAll(/^\s*(?:test|it)(?:\.(?:only|skip|todo|concurrent))?\(/gm)].length;
}
const statedTests = readme.match(/(\d+)\s*(?:项|个)测试/);
if (!statedTests) {
  fail("README 未声明测试数量（「N 项测试」），check:docs 无法守护");
} else if (Number(statedTests[1]) !== testCount) {
  fail(`README 声明 ${statedTests[1]} 项测试，tests/ 实际有 ${testCount} 项`);
} else {
  ok(`测试数量 ${testCount} 项与 tests/ 一致`);
}

for (const message of checks) console.log(`ok   ${message}`);
for (const message of failures) console.error(`FAIL ${message}`);
if (failures.length) {
  console.error(`\ncheck:docs 失败：${failures.length} 处不一致`);
  process.exit(1);
}
console.log("\ncheck:docs 通过");

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createLocalSession } from "../src/core/local-session.js";
import { configStore } from "../src/core/config.js";

const doc = (frames = []) => ({
  URL: "https://top.example/watch",
  player: { localName: "video", duration: 70, paused: true, playbackRate: 1 },
  frames,
  querySelectorAll(selector) { return selector === "iframe" ? this.frames : [this.player]; }
});
const same = contentDocument => ({ contentDocument });
const session = (document, scope, blacklist = []) => createLocalSession(blacklist, { document }, scope);

test("无代理版独立安装，元数据与标准版的版本、权限一致，产物没有跨窗通信", async () => {
  const script = name => readFile(new URL("../dist/" + name + ".user.js", import.meta.url), "utf8");
  const standard = await script("domarchia"), local = await script("domarchia-noagent");
  assert.match(local, /^\/\/ @name +DOMARCHIA 无代理版$/m);
  assert.match(standard, /^\/\/ @name +DOMARCHIA$/m);
  assert.equal(local.match(/^\/\/ @noframes$/gm)?.length, 1);
  const shared = source => source.match(/^\/\/ @(?:grant|version|match|namespace|sandbox|inject-into|run-at) .+$/gm);
  assert.deepEqual(shared(local), shared(standard));
  assert.match(local, /\/\/ ==\/UserScript==\n"use strict";/);
  assert.doesNotMatch(local, /postMessage|MessageChannel|contentWindow|startFrameAgent|frame-collect\.js|core\/frames\.js/);
  assert.match(standard, /startFrameAgent/);
});

test("即使管理器忽略 @noframes，无代理版子页仍不注册监听、不读写存储", async () => {
  const source = await readFile(new URL("../dist/domarchia-noagent.user.js", import.meta.url), "utf8");
  for (const child of [true, false]) {
    const reads = [], events = [], errors = [], self = {};
    const win = { self, top: child ? {} : self, addEventListener: key => events.push(key) };
    vm.runInNewContext(source, {
      window: win, location: { href: "https://mail.google.com/" }, URL,
      GM_getValue: (key, fallback) => { reads.push(key); return fallback; },
      GM_setValue: () => errors.push("write"), console: { error: (...args) => errors.push(args) }
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(reads, child ? [] : ["domarchia.config"]);
    assert.deepEqual(events, []);
    assert.deepEqual(errors, []);
  }
});

test("无代理版直接访问同源子树，忽略跨源窗口和禁脚本沙箱", async () => {
  let touched = 0;
  const cross = {
    get contentDocument() { throw new Error("unreadable"); },
    get contentWindow() { touched++; }, get src() { touched++; }
  };
  const nested = doc(), child = doc([same(nested), cross]), blocked = doc();
  const root = doc([same(child), {
    ...same(blocked), hasAttribute: () => true, sandbox: { contains: () => false }
  }]);
  const { frames, localOnly } = session(root);
  assert.equal(localOnly, true);
  const { items, diagnostics } = await frames.list();
  assert.deepEqual(items.map(item => item.frame), [0, 1, 2]);
  assert.deepEqual(diagnostics.map(d => [d.path, d.state]), [["none", "inaccessible"], ["none", "unsupported"]]);
  assert.equal((await frames.rate(1.5, [items[2]])).count, 1);
  assert.deepEqual([root, child, nested].map(d => d.player.playbackRate), [1, 1, 1.5]);
  assert.equal((await frames.rate(2)).count, 3);
  assert.equal(blocked.player.playbackRate, 1);
  assert.equal(touched, 0);
});

test("无代理版不会把失效选择或空选择回退到全部播放器", async () => {
  const frame = same(doc()), root = doc([frame]);
  const { frames } = session(root);
  const { items } = await frames.list();
  frame.contentDocument = doc();
  const changed = await frames.rate(3, [items[1]]);
  assert.deepEqual([changed.count, changed.stale], [0, 1]);
  assert.match(changed.message, /失效/);
  assert.equal((await frames.rate(3, [])).count, 0);
  assert.equal(frame.contentDocument.player.playbackRate, 1);
  assert.equal(root.player.playbackRate, 1);
  await assert.rejects(frames.rate(4.1), /倍速参数无效/);
});

test("导入标准版的范围与黑名单仍限制同源媒体，备份不会启用代理", async () => {
  let value = { schemaVersion: 1, commands: [], blacklist: [] };
  const store = configStore([], async () => value, async (_, next) => { value = next; });
  const nested = doc(), root = doc([same(nested)]);
  for (const [mode, expected] of [["top", 1], ["filter", 1], ["all", 2]]) {
    const backup = { schemaVersion: 1, commands: [], blacklist: ["top.example"],
      mediaScope: { mode, exclude: ["https://example.org"] } };
    await store.restore(JSON.stringify(backup));
    const { blacklist, mediaScope } = await store.load();
    const local = session(root, mediaScope, blacklist);
    assert.deepEqual(await store.load(), backup);
    assert.equal((await local.frames.list()).items.length, expected);
    assert.equal((await local.frames.rate(2)).count, expected);
    assert.equal(local.send, undefined);
  }
  await assert.rejects(store.restore(JSON.stringify({ ...value, enableAgent: true })), /非法字段/);
});

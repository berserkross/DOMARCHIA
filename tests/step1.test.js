import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { createRegistry } from "../src/core/registry.js";
import { isBlocked } from "../src/core/blacklist.js";
import { writeValue, copyText } from "../src/core/shim/gm-api.js";

const defaults = { schemaVersion: 1, blacklist: [], commands: [] };
const definition = {
  id: "demo:rate", allowReference: true, handler() {}, capabilities: ["cookie"],
  parameters: { rate: { default: 1, validate: value => Number.isFinite(value) && value > 0 } }
};
const action = { id: "user:fast", kind: "action", actionId: definition.id, args: { rate: 2 } };
const compile = commands => createRegistry([definition], { ...defaults, commands });

test("动作继承风险，脚本保持文本，内置命令可停用", () => {
  const registry = compile([action, { id: "user:js", kind: "script", source: "throw 1" },
    { id: definition.id, kind: "builtin", enabled: false }]);
  assert.equal(registry.get(action.id).danger, true);
  assert.equal(registry.get("user:js").world, "sandbox");
  assert.equal(registry.get("user:js").danger, true);
  assert.equal(registry.get(definition.id).enabled, false);
  assert.equal(registry.get(definition.id).removable, false);
});

test("拒绝权限覆盖、非法引用、越界参数和重复 ID", () => {
  for (const change of [{ danger: false }, { builtIn: true }, { args: { rate: 0 } },
    { args: { typo: 1 } }, { actionId: "missing:id" }, { id: definition.id }]) {
    assert.throws(() => compile([{ ...action, ...change }]));
  }
  assert.throws(() => compile([action, action]));
});

test("域名边界与整条 URL glob", () => {
  assert.equal(isBlocked("https://sub.paypal.com/a", ["paypal.com"]), true);
  assert.equal(isBlocked("https://paypal.com.example/a", ["paypal.com"]), false);
  assert.equal(isBlocked("https://example.org/private/a", ["*://*/private/*"]), true);
});

test("现代 GM 写入、删除、复制不传回调", async () => {
  const calls = [];
  globalThis.GM = Object.fromEntries(["setValue", "deleteValue", "setClipboard"].map(
    key => [key, async (...args) => calls.push([key, ...args])]));
  try {
    await writeValue("key", 0);
    await writeValue("key", undefined);
    await copyText("ok");
    assert.deepEqual(calls, [["setValue", "key", 0], ["deleteValue", "key"], ["setClipboard", "ok"]]);
  } finally { delete globalThis.GM; }
});

test("正式产物在子 frame 跳过存储，顶层支持两种读取接口", async () => {
  const code = await readFile(new URL("../dist/domarchia.user.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /^\/\/\s*@noframes/m);
  assert.match(code, /^\/\/\s*@sandbox\s+DOM$/m);
  assert.match(code, /^\/\/\s*@inject-into\s+content$/m);
  for (const mode of ["frame", "stub", "legacy", "modern"]) {
    let reads = 0, nonces = 0;
    const errors = [];
    const listeners = [];
    const self = {};
    const getValue = (_key, fallback) => { reads++; return fallback; };
    const frame = mode === "frame" || mode === "stub";
    const window = { self, top: frame ? {} : self };
    if (mode !== "stub") Object.assign(window, {
      postMessage() { throw new Error("unexpected message"); },
      addEventListener(type) { listeners.push(type); }
    });
    vm.runInNewContext(code, {
      window, location: { href: "https://mail.google.com/" },
      crypto: { getRandomValues(bytes) { nonces++; return bytes; } },
      URL, console: { error: (...args) => errors.push(args) },
      ...(mode === "legacy" ? { GM_getValue: getValue } : { GM: { getValue } })
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, frame ? 0 : 1);
    assert.equal(nonces, 0);
    assert.deepEqual(listeners, mode === "frame" ? ["message"] : []);
    assert.deepEqual(errors, []);
  }
});

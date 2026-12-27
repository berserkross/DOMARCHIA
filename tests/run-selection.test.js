import test from "node:test";
import assert from "node:assert/strict";
import { configStore } from "../src/core/config.js";
import { parseLine, runSelection } from "../src/core/execute.js";

const script = { id: "user:sample", name: "我的命令", kind: "script", source: "return 1", world: "sandbox" };

async function page() {
  const calls = { reads: 0, ran: [], prompts: [], refreshed: [] };
  const definitions = [{ id: "test:action", name: "动作", allowReference: true, danger: true,
    handler: () => calls.ran.push("action") }];
  let value = { schemaVersion: 1, blacklist: [], commands: [script] };
  const store = configStore(definitions, async () => structuredClone(value), async (_, next) => { value = next; });
  const visible = await store.registry();
  const hooks = {
    active: () => true,
    registry: async () => { calls.reads++; return store.registry(); },
    refresh: latest => calls.refreshed.push(latest),
    confirm: info => { calls.prompts.push(info); return true; },
    runners: { sandbox: source => calls.ran.push(source), page: source => calls.ran.push(source) },
  };
  return { calls, hooks, store, visible, replaceCommand: next => { value.commands = next ? [next] : []; },
    run: (id = script.id) => runSelection(id, visible, {}, hooks) };
}

test("执行前拒绝被删除、停用、改名、改源码或换执行域的旧命令，不静默运行新版", async () => {
  for (const change of [null, { enabled: false }, { name: "新名字" }, { source: "return 2" }, { world: "page" }]) {
    const p = await page();
    p.replaceCommand(change && { ...script, ...change });
    await assert.rejects(p.run(), /本次未执行/);
    assert.equal(p.calls.refreshed.length, 1);
    assert.deepEqual(p.calls.prompts, []);
    assert.deepEqual(p.calls.ran, []);
  }
});

test("确认框已经打开时另一页删除或改写源码，许可不能沿用", async () => {
  for (const next of [null, { ...script, source: "return 2" }, { ...script, enabled: false }]) {
    const p = await page();
    p.hooks.confirm = info => {
      assert.equal(info.source, script.source);
      p.replaceCommand(next);
      return true;
    };
    await assert.rejects(p.run(), /本次未执行/);
    assert.equal(p.calls.reads, 2);
    assert.deepEqual(p.calls.ran, []);
  }
});

test("已隐藏的内置动作与确认期间被隐藏的动作均不调用处理器", async () => {
  for (const before of [true, false]) {
    const p = await page();
    const hide = () => p.replaceCommand({ id: "test:action", kind: "builtin", enabled: false });
    if (before) hide();
    p.hooks.confirm = () => { hide(); return true; };
    await assert.rejects(p.run("test:action"), /本次未执行/);
    assert.deepEqual(p.calls.ran, []);
  }
});

test("无关更改不影响已选择命令，手输代码只执行本次确认的源码", async () => {
  const p = await page();
  await p.store.blacklist(["other.invalid"], []);
  await p.run();
  assert.deepEqual(p.calls.ran, [script.source]);
  assert.equal(p.calls.reads, 2);
  await p.run(parseLine("eval:return 2", "page"));
  assert.equal(p.calls.reads, 2);
  assert.deepEqual(p.calls.ran, [script.source, "return 2"]);
  assert.deepEqual(p.calls.prompts.map(c => c.world), ["sandbox", "page"]);
});

test("取消、不再有效的窗口和存储失败均不放行，已展示的命令也不能跳过复核", async () => {
  const p = await page();
  p.hooks.confirm = () => false;
  assert.equal(await p.run(), "已取消");
  assert.equal(p.calls.reads, 1);
  let active = true;
  p.hooks.active = () => active;
  p.hooks.confirm = () => { active = false; return true; };
  assert.equal(await p.run(), "已取消");
  active = true;
  p.hooks.confirm = () => true;
  p.hooks.registry = async () => { active = false; return p.visible; };
  assert.equal(await p.run(), "已取消");
  active = true;
  p.hooks.registry = async () => { throw new Error("读取失败"); };
  await assert.rejects(p.run(), /读取失败/);
  assert.deepEqual(p.calls.ran, []);
});

test("普通动作只在运行前读取一次，已变更的按钮参数不得沿用", async () => {
  const id = "user:rate";
  const rates = [];
  const builtin = { id: "test:rate", allowReference: true, handler: ({ rate }) => rates.push(rate),
    parameters: { rate: { default: 1, validate: Number.isFinite } } };
  const value = { schemaVersion: 1, blacklist: [], commands: [
    { id, kind: "action", actionId: builtin.id, args: { rate: 1.5 } },
  ] };
  const store = configStore([builtin], async () => structuredClone(value));
  const shown = await store.registry();
  let reads = 0;
  const hooks = { active: () => true, confirm: assert.fail, refresh() {},
    registry: () => { reads++; return store.registry(); } };
  await runSelection(id, shown, { rate: 2 }, hooks);
  assert.equal(reads, 1);
  value.commands[0].args.rate = 3;
  await assert.rejects(runSelection(id, shown, { rate: 2 }, hooks), /本次未执行/);
  assert.deepEqual(rates, [2]);
});

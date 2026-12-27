import test from "node:test";
import assert from "node:assert/strict";
import { configStore } from "../src/core/config.js";
import { definitions } from "../src/commands/builtin.js";
import { blocksEverySite, isBlocked } from "../src/core/blacklist.js";

const href = "https://app.example.org/watch";
const rate = { id: "user:speed", kind: "action", actionId: "media:rate", args: { rate: 1.5 } };
const script = { id: "user:code", kind: "script", name: "示例", source: "throw Error('不能执行')" };
const original = {
  schemaVersion: 1, commands: [rate, script, { id: "media:list", kind: "builtin", enabled: false }],
  blacklist: ["old.example"], mediaScope: { mode: "filter", exclude: ["video.example.org"] },
};
const next = {
  schemaVersion: 1,
  commands: [{ ...script, world: "page", enabled: false },
    { id: "community:show", kind: "action", name: "测试", actionId: "dom:revealPassword" }],
  blacklist: ["example.org"],
};
const input = JSON.stringify(next);

function fixture() {
  const db = { value: structuredClone(original), writes: 0 };
  db.store = configStore(definitions, async () => db.value, async (_, value) => {
    if (db.fail) throw new Error("存储失败");
    db.writes++;
    db.value = value;
  });
  return db;
}

test("恢复预览按 ID 区分增改删与内置还原，不暴露源码、不写入或执行", async () => {
  const db = fixture();
  const { summary, original: backup } = await db.store.previewRestore(input, href);
  assert.deepEqual(JSON.parse(backup()), original);
  assert.equal(summary.changed, true);
  assert.deepEqual(summary.commands.map(c => [c.change, c.id]), [
    ["edit", script.id], ["add", "community:show"], ["remove", rate.id], ["reset", "media:list"],
  ]);
  assert.equal(summary.commands[0].enabled, false);
  assert.deepEqual(summary.commands[0].fields, ["world", "enabled"]);
  assert.equal(summary.commands[1].danger, true);
  assert.equal(summary.scripts, 1);
  assert.equal(summary.pageScripts, 1);
  assert.equal(summary.sensitiveActions, 1);
  assert.equal(summary.blocked, true);
  assert.equal(summary.blocksEverySite, false);
  assert.deepEqual(summary.blacklist.added, ["example.org"]);
  assert.deepEqual(summary.blacklist.removed, ["old.example"]);
  assert.equal(summary.modeBefore, "filter");
  assert.equal(summary.modeAfter, "all");
  assert.equal(summary.legacy, true);
  assert.deepEqual(summary.exclude.removed, ["video.example.org"]);
  assert.ok(!JSON.stringify(summary).includes("不能执行"));
  assert.equal(db.writes, 0);
  assert.deepEqual(db.value, original);
});

test("同名脚本的源码变化和动作参数变化必须可辨认，预览详情不携带源码", async () => {
  const db = fixture();
  const updated = { ...original, commands: [
    { ...rate, args: { rate: 3 } }, { ...script, source: "return 'secret text'" },
    { id: "media:list", kind: "builtin", enabled: true, name: "列表" },
  ] };
  const { summary } = await db.store.previewRestore(JSON.stringify(updated), href);
  assert.deepEqual(summary.commands.map(c => c.fields), [["args"], ["source"], ["name", "enabled"]]);
  assert.ok(!JSON.stringify(summary).includes("secret text"));
  assert.deepEqual(db.value, original);
});

test("预览先拒绝非法备份、重复 ID、权限覆盖、越界参数和未知来源规则", async () => {
  const db = fixture();
  for (const raw of ["", "{", "null", ...[
    { ...next, commands: [script, script] }, { ...next, commands: [{ ...script, danger: false }] },
    { ...next, commands: [{ ...rate, args: { rate: 99 } }] },
    { ...next, mediaScope: { mode: "filter", exclude: ["https://example.org/a"] } },
    { ...next, schemaVersion: 2 }, { ...next, blacklist: [null] },
  ].map(value => JSON.stringify(value))]) {
    await assert.rejects(db.store.previewRestore(raw, href));
  }
  assert.equal(db.writes, 0);
  assert.deepEqual(db.value, original);
});

test("对象键序不影响预览，命令顺序、规则和执行域的修改可区分", async () => {
  const { store } = fixture();
  const shuffled = { blacklist: original.blacklist, schemaVersion: 1, mediaScope: original.mediaScope,
    commands: [{ args: rate.args, kind: rate.kind, id: rate.id, actionId: rate.actionId },
      ...original.commands.slice(1)] };
  const same = await store.previewRestore(JSON.stringify(shuffled), href);
  assert.equal(same.summary.changed, false);
  await assert.rejects(same.apply(JSON.stringify(shuffled)), /没有变化/);
  const rearranged = { ...shuffled, commands: [...shuffled.commands].reverse() };
  const { summary } = await store.previewRestore(JSON.stringify(rearranged), href);
  assert.equal(summary.changed, true);
  assert.equal(summary.orderChanged, true);
  assert.deepEqual(summary.commands, []);
});

test("确认只对应原文本与有效视图，输入变更、视图关闭及重复确认均不写入", async () => {
  const db = fixture();
  const edited = await db.store.previewRestore(input, href);
  await assert.rejects(edited.apply(input + " "), /重新预览/);
  const closed = await db.store.previewRestore(input, href);
  await assert.rejects(closed.apply(input, () => false), /重新预览/);
  assert.equal(db.writes, 0);
  const confirmed = await db.store.previewRestore(input, href);
  const results = await Promise.allSettled([confirmed.apply(input), confirmed.apply(input)]);
  assert.deepEqual(results.map(x => x.status), ["fulfilled", "rejected"]);
  assert.equal(results[0].value.get(script.id).danger, true);
  assert.deepEqual(db.value, next);
  assert.equal(db.writes, 1);
});

test("排队中的保存或其他标签页改动会使旧预览失效，保留最新内容", async () => {
  const db = fixture();
  const first = await db.store.previewRestore(input, href);
  const saved = db.store.blacklist(["new.example"]);
  await assert.rejects(first.apply(input), /配置已改变/);
  await saved;
  assert.equal(db.writes, 1);
  assert.deepEqual(db.value.blacklist, ["new.example"]);
  const second = await db.store.previewRestore(input, href);
  db.value.commands[0].args.rate = 3;
  await assert.rejects(second.apply(input), /配置已改变/);
  assert.equal(db.value.commands[0].args.rate, 3);
  assert.equal(db.writes, 1);
});

test("配置键序变化不会误报冲突，写入失败后仍可重新预览", async () => {
  const db = fixture();
  db.fail = true;
  const first = await db.store.previewRestore(input, href);
  await assert.rejects(first.apply(input), /存储失败/);
  assert.deepEqual(db.value, original);
  db.fail = false;
  const second = await db.store.previewRestore(input, href);
  db.value = Object.fromEntries(Object.entries(db.value).reverse());
  await second.apply(input);
  assert.deepEqual(db.value, next);
  assert.equal(db.writes, 1);
});

test("预览保留规则数量和差异，区分清空黑名单、仅顶层与旧版默认值", async () => {
  const { store } = fixture();
  const raw = JSON.stringify({
    ...original, blacklist: [], mediaScope: { mode: "top", exclude: ["example.com", "video.example.org"] },
  });
  const { summary } = await store.previewRestore(raw, href);
  assert.equal(summary.blocked, false);
  assert.equal(summary.blacklist.before, 1);
  assert.equal(summary.blacklist.after, 0);
  assert.equal(summary.legacy, false);
  assert.equal(summary.modeAfter, "top");
  assert.deepEqual(summary.exclude.added, ["example.com"]);
  assert.deepEqual(summary.exclude.removed, []);
  assert.equal(summary.scripts, 1);
  assert.equal(summary.pageScripts, 0);
});

test("全站屏蔽识别共用现有通配符含义，区分站点、路径、协议和全局规则", () => {
  const urls = ["https://example.org/", "http://localhost/", "https://app.example:8111/a?b=x#c",
    "http://127.0.0.1:18764/test", "https://[::1]/a/b"];
  for (const patterns of [["*"], ["*://*/*"], ["*://*"], ["hTTp*"], ["*//*/*"],
    ["http://*", "https://*/*"], ["**:/**/**/**"], ["http:*", "https://***"]]) {
    assert.equal(blocksEverySite(patterns), true, String(patterns));
    assert.ok(urls.every(url => isBlocked(url, patterns)), String(patterns));
  }
  for (const patterns of [[], ["*.org"], ["example.org"], ["https://*"], ["http://*"],
    ["*://*/"], ["*://*.example.org/*"], ["*://*/blocked"], ["*://*/*?*"],
    ["*://*/**/*"], ["*://*:*/**"], ["*://\u0000/*"]]) {
    assert.equal(blocksEverySite(patterns), false, String(patterns));
  }
});

test("恢复时区分仅命中当前地址和全站屏蔽，预览保留配置原样", async () => {
  const db = fixture();
  const all = { ...next, blacklist: ["http://*/*", "https://*"] };
  const plan = await db.store.previewRestore(JSON.stringify(all), href);
  assert.equal(plan.summary.blocked, true);
  assert.equal(plan.summary.blocksEverySite, true);
  assert.deepEqual(JSON.parse(plan.original()), original);
  assert.equal(db.writes, 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { configStore } from "../src/core/config.js";
import { createRegistry } from "../src/core/registry.js";

const builtins = [{
  id: "media:rate", name: "倍速", allowReference: true, handler() {},
  parameters: { rate: { default: 1, validate: n => typeof n === "number" && n > 0 } },
}];
const script = { kind: "script", id: "user:js", name: "示例", source: "void 1", group: "示例组", icon: "星" };
const action = { kind: "action", id: "user:speed", name: "速度", actionId: "media:rate", args: { rate: 2 } };
const initial = { schemaVersion: 1, blacklist: ["old.invalid"], commands: [script, action] };
const top = { mode: "top", exclude: [] };
const filter = { mode: "filter", exclude: ["player.invalid"] };

function setup() {
  const db = { data: structuredClone(initial), writes: 0 };
  const tab = () => configStore(builtins, async () => structuredClone(db.data), async (_, value) => {
    if (db.fail) throw new Error("写入失败");
    db.data = structuredClone(value);
    db.writes++;
  });
  return { db, a: tab(), b: tab(), visible: createRegistry(builtins, db.data) };
}
async function conflict(operation, db) {
  const before = structuredClone(db);
  await assert.rejects(operation, error => error.name === "EditConflict" && /未写入/.test(error.message));
  assert.deepEqual(db, before);
}

test("黑名单与媒体范围分开比较，旧备份未设置范围也受保护", async () => {
  const { a, b, db } = setup();
  await b.blacklist(["other.invalid"], initial.blacklist);
  await a.mediaScope(top, null);
  assert.deepEqual(db.data.blacklist, ["other.invalid"]);
  await conflict(a.blacklist(["*"], initial.blacklist), db);
  await conflict(b.mediaScope(filter, null), db);
  await b.mediaScope(filter, (await b.load()).mediaScope);
  assert.deepEqual(db.data.mediaScope, filter);
  assert.equal(db.writes, 3);
});

test("同名脚本已改源码、执行域或启用状态时，旧编辑与旧删除都不写入", async () => {
  for (const change of [{ source: "void 2" }, { world: "page" }, { enabled: false }]) {
    const { a, b, db, visible } = setup();
    const original = visible.get(script.id);
    await b.save({ id: script.id, ...change }, false, original);
    await conflict(a.save({ ...script, name: "旧草稿" }, false, original), db);
    await conflict(a.save(original, true, original), db);
    assert.equal(db.writes, 1);
  }
});

test("不复活已删除的命令，ID 被占用时不覆盖其他记录", async () => {
  const { db, a, b, visible } = setup();
  const original = visible.get(script.id);
  await b.save(original, true, original);
  await conflict(a.save(script, false, original), db);
  await conflict(a.save(original, true, original), db);
  await b.save({ ...action, id: script.id }, false, null);
  await conflict(a.save(script, false, null), db);
  await conflict(a.save(original, true, original), db);
  assert.equal(db.data.commands[1].kind, "action");
});

test("修改一个按钮保留原顺序、展示字段和其他按钮的最新参数", async () => {
  const { db, a, b, visible } = setup();
  await b.save({ id: action.id, args: { rate: 1.25 } }, false, visible.get(action.id));
  await a.save({ id: script.id, name: "新名字" }, false, visible.get(script.id));
  assert.deepEqual(db.data.commands, [{ ...script, name: "新名字" }, { ...action, args: { rate: 1.25 } }]);
  await conflict(a.save(action, false, visible.get(action.id)), db);
});

test("内置按钮隐藏与改名使用真实显示基线，重载后可继续修改", async () => {
  const { db, a, b, visible } = setup();
  const original = visible.get("media:rate");
  const hidden = { id: "media:rate", kind: "builtin", enabled: false };
  await b.save(hidden, false, original);
  await conflict(a.save({ ...hidden, enabled: true, name: "改名" }, false, original), db);
  const latest = (await a.registry()).get(original.id);
  assert.equal(latest.enabled, false);
  await a.save({ id: latest.id, name: "改名" }, false, latest);
  assert.deepEqual(db.data.commands.at(-1), { ...hidden, name: "改名" });
});

test("忽略字段顺序，区分规则重排，整份恢复不会让旧表单获得授权", async () => {
  const { db, a, b, visible } = setup();
  await b.restore(JSON.stringify({ ...initial, commands: [Object.fromEntries(Object.entries(script).reverse()), action],
    blacklist: ["a.invalid", "b.invalid"], mediaScope: filter }));
  await a.save({ id: script.id, name: "已改" }, false, visible.get(script.id));
  await a.mediaScope(top, { exclude: [...filter.exclude], mode: "filter" });
  await conflict(a.blacklist([], ["b.invalid", "a.invalid"]), db);
  await conflict(a.blacklist([], initial.blacklist), db);
});

test("在写入队列内复核基线，冲突和存储失败不阻塞后续修改", async () => {
  const { db, a } = setup();
  const first = a.blacklist(["one.invalid"], initial.blacklist);
  const second = a.blacklist(["two.invalid"], initial.blacklist);
  await first;
  await assert.rejects(second, { name: "EditConflict" });
  db.fail = true;
  await assert.rejects(a.blacklist([], ["one.invalid"]), /写入失败/);
  db.fail = false;
  await a.blacklist([], ["one.invalid"]);
  assert.deepEqual(db.data.blacklist, []);
  assert.equal(db.writes, 2);
});

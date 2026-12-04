import test from "node:test";
import assert from "node:assert/strict";
import { configStore } from "../src/core/config.js";
import { execute, parseLine } from "../src/core/execute.js";
import { createRegistry } from "../src/core/registry.js";

const script = { id: "user:probe", kind: "script", source: "return 37", name: "探针" };
const backup = { schemaVersion: 1, blacklist: ["example.org"], commands: [script] };
const registry = createRegistry([], backup);

test("完整导入先校验再写入，写入失败或拒绝导入后仍可继续保存", async () => {
  let saved = structuredClone(backup);
  let writes = 0;
  let fail = false;
  const store = configStore([], async () => saved, async (_, value) => {
    if (fail) throw Error("存储不可用");
    writes++;
    saved = value;
  });
  for (const invalid of ["{", { ...backup, schemaVersion: 2 }, { ...backup, blacklist: [null] },
    { ...backup, commands: [script, script] }, { ...backup, commands: [{ ...script, danger: false }] }]) {
    await assert.rejects(store.restore(typeof invalid === "string" ? invalid : JSON.stringify(invalid)));
    assert.deepEqual(saved, backup);
  }
  assert.equal(writes, 0);
  fail = true;
  await assert.rejects(store.blacklist([]), /存储不可用/);
  assert.deepEqual(saved, backup);
  fail = false;
  const restored = { ...backup, commands: [{ ...script, source: "throw Error('只存文本')", icon: "◎" }] };
  await store.restore(JSON.stringify(restored));
  assert.deepEqual(await store.load(), restored);
  await Promise.all([store.blacklist(["localhost"]), store.save({ id: script.id, name: "改名" })]);
  assert.deepEqual(saved.blacklist, ["localhost"]);
  assert.deepEqual(saved.commands[0], { ...restored.commands[0], name: "改名" });
});

test("GUI、导入按钮和 eval: 每次确认完整源码与域，取消时不进入执行器", async () => {
  for (const world of ["sandbox", "page"]) {
    const commands = createRegistry([], { ...backup, commands: [{ ...script, world }] });
    const calls = [];
    const runners = { [world]: source => calls.push(source) };
    for (const request of [script.id, parseLine("eval:" + script.source, world)]) {
      const seen = [];
      for (const allow of [false, true, false]) {
        const before = calls.length;
        await execute(request, commands, {}, {}, info => { seen.push(info); return allow; }, runners);
        assert.equal(calls.length, before + Number(allow));
      }
      assert.deepEqual(seen.map(({ source, world }) => [source, world]), Array(3).fill([script.source, world]));
    }
  }
  await assert.rejects(execute(parseLine("return 37", "sandbox"), registry), /eval:/);
  assert.throws(() => parseLine("eval:  ", "sandbox"));
  assert.equal(await execute(script.id, registry, {}, {}, () => true), 37);
});

test("引用敏感动作继承逐次确认，停用脚本经命令 ID 也无法执行", async () => {
  let runs = 0;
  const def = { id: "demo:test", allowReference: true, capabilities: ["cookie"], handler() { runs++; } };
  const id = "user:action";
  const commands = createRegistry([def], { ...backup, commands: [
    { kind: "action", id, actionId: def.id }, { ...script, enabled: false }] });
  for (const allow of [false, true, false]) await execute(id, commands, {}, {}, () => allow);
  assert.equal(runs, 1);
  await assert.rejects(execute(script.id, commands, {}, {}, () => true), /停用/);
});

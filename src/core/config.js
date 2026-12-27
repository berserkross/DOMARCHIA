import { createRegistry } from "./registry.js";
import { defaultBlacklist } from "./blacklist.js";
import { readValue, writeValue } from "./shim/gm-api.js";
import { describeRestore, snapshot } from "./restore-preview.js";

export class EditConflict extends Error {
  constructor(current) {
    super("已保存的内容发生变化，本次未写入。");
    this.name = "EditConflict";
    this.current = current;
  }
}

// UI editors pass null for an absent record (including legacy mediaScope).
// Only internal updates may omit the expected value.
function compareWith(expected) {
  const before = snapshot(expected);
  return current => {
    if (before !== undefined && before !== snapshot(current ?? null)) throw new EditConflict(current);
  };
}

export function configStore(definitions, read = readValue, write = writeValue) {
  const key = "domarchia.config";
  const defaults = { schemaVersion: 1, commands: [], blacklist: defaultBlacklist };
  let pending = Promise.resolve();
  async function load() {
    await pending;
    return read(key, defaults);
  }
  function update(transform) {
    const operation = pending.then(async () => {
      const next = transform(await read(key, defaults));
      const registry = createRegistry(definitions, next);
      await write(key, next);
      return registry;
    });
    pending = operation.catch(() => {});
    return operation;
  }
  function replace(field, value, expected) {
    const check = compareWith(expected);
    return update(config => {
      check(config[field]);
      return { ...config, [field]: value };
    });
  }

  async function previewRestore(text, href) {
    let next;
    try { next = JSON.parse(text); }
    catch { throw new TypeError("备份 JSON 格式不正确，请检查输入"); }
    const registry = createRegistry(definitions, next);
    const current = await load();
    const baseline = snapshot(current);
    const changed = baseline !== snapshot(next);
    let used = false;
    return {
      summary: { ...describeRestore(current, next, registry, href), changed },
      original: () => JSON.stringify(JSON.parse(baseline), null, 2),
      async apply(source, active = () => true) {
        if (used || source !== text) throw new Error("备份输入或确认已失效，请重新预览");
        used = true;
        if (!changed) throw new Error("配置没有变化");
        return update(latest => {
          if (!active()) throw new Error("已离开本次恢复，请重新预览");
          if (snapshot(latest) !== baseline) throw new Error("当前配置已改变，本次未写入，请重新预览");
          return next;
        });
      },
    };
  }
  return {
    load, previewRestore,
    registry: async () => createRegistry(definitions, await load()),
    save(record, remove, expected) {
      const check = compareWith(expected);
      return update(config => {
        if (expected !== undefined) check(createRegistry(definitions, config).get(record.id));
        const commands = config.commands.slice();
        const index = commands.findIndex(item => item.id === record.id);
        if (remove) {
          if (index !== -1) commands.splice(index, 1);
        } else if (index === -1) commands.push({ ...record });
        else commands[index] = { ...commands[index], ...record };
        return { ...config, commands };
      });
    },
    blacklist: (patterns, expected) => replace("blacklist", patterns, expected),
    mediaScope: (scope, expected) => replace("mediaScope", scope, expected),
    restore: text => update(() => JSON.parse(text))
  };
}

import { createRegistry } from "./registry.js";
import { defaultBlacklist } from "./blacklist.js";
import { readValue, writeValue } from "./shim/gm-api.js";
import { describeRestore, snapshot } from "./restore-preview.js";

export function configStore(definitions, read = readValue, write = writeValue) {
  const key = "domarchia.config";
  const defaults = { schemaVersion: 1, commands: [], blacklist: defaultBlacklist };
  const load = () => read(key, defaults);
  let pending = Promise.resolve();
  function update(transform) {
    const operation = pending.then(async () => {
      const next = transform(await load());
      const registry = createRegistry(definitions, next);
      await write(key, next);
      return registry;
    });
    pending = operation.catch(() => {});
    return operation;
  }

  async function previewRestore(text, href) {
    let next;
    try { next = JSON.parse(text); }
    catch { throw new TypeError("备份 JSON 格式不正确，请检查输入"); }
    const registry = createRegistry(definitions, next);
    await pending;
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
    save(record, remove) {
      return update(config => {
        const commands = config.commands.filter(item => item.id !== record.id);
        if (!remove) commands.push({ ...config.commands.find(item => item.id === record.id), ...record });
        return { ...config, commands };
      });
    },
    blacklist: patterns => update(config => ({ ...config, blacklist: patterns })),
    mediaScope: scope => update(config => ({ ...config, mediaScope: scope })),
    restore: text => update(() => JSON.parse(text))
  };
}

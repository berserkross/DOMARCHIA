import { createRegistry } from "./registry.js";
import { defaultBlacklist } from "./blacklist.js";
import { readValue, writeValue } from "./shim/gm-api.js";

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
  return {
    load,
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

import { isBlocked } from "./core/blacklist.js";
import { configStore } from "./core/config.js";
import { definitions as builtins } from "./commands/builtin.js";
import { mountPanel } from "./ui/panel.js";
import { createRegistry } from "./core/registry.js";

export async function startTop(createSession, definitions = builtins) {
  const store = configStore(definitions);
  const config = await store.load();
  const registry = createRegistry(definitions, config);
  if (isBlocked(location.href, config.blacklist)) return;
  mountPanel(registry, store, createSession(config.blacklist, window, config.mediaScope));
  return registry;
}

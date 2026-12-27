import { isBlocked } from "./core/blacklist.js";
import { configStore } from "./core/config.js";
import { definitions as builtins } from "./commands/builtin.js";
import { mountPanel } from "./ui/panel.js";
import { createRegistry } from "./core/registry.js";
import { startFrameAgent } from "./core/frame-agent.js";
import { createTopSession } from "./core/frames.js";

export async function start(definitions = builtins) {
  if (window.top !== window.self) return startFrameAgent(window);
  const store = configStore(definitions);
  const config = await store.load();
  const registry = createRegistry(definitions, config);
  if (isBlocked(location.href, config.blacklist)) return;
  mountPanel(registry, store, createTopSession(config.blacklist, window, config.mediaScope));
  return registry;
}

start().catch(error => console.error("DOMARCHIA 启动失败", error));

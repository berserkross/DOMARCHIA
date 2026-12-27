import { createLocalSession } from "./core/local-session.js";
import { startTop } from "./start-top.js";

// Managers should honor @noframes. Keep the runtime guard ahead of storage too.
if (window.top === window.self) {
  startTop(createLocalSession).catch(error => console.error("DOMARCHIA 启动失败", error));
}

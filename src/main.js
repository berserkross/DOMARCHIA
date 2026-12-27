import { startTop } from "./start-top.js";
import { startFrameAgent } from "./core/frame-agent.js";
import { createTopSession } from "./core/frames.js";

export async function start(definitions) {
  if (window.top !== window.self) return startFrameAgent(window);
  return startTop(createTopSession, definitions);
}

start().catch(error => console.error("DOMARCHIA 启动失败", error));

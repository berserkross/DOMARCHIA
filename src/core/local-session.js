import { createMediaIndex } from "./media.js";
import { mediaPolicy } from "./media-scope.js";
import { validRate } from "./media-protocol.js";

// No transport is provided to the document walker. Unreadable child
// documents supply a diagnostic only and never become message targets.
export function createLocalSession(blacklist, win = window, scope) {
  const policy = mediaPolicy(blacklist, scope);
  const index = createMediaIndex(policy);

  function describe(result, skipped) {
    const diagnostics = skipped.map(({ frame, state }) => ({ frame, path: "none", state }));
    if (result.stale) result.message += "；" + result.stale + " 个目标已失效，请刷新媒体列表";
    if (skipped.length) result.message += "；跳过 " + skipped.length + " 个 iframe";
    return { ...result, diagnostics };
  }

  function list() {
    const { local, remote } = index.scan(win.document);
    const items = index.list(local).sort((a, b) => a.frame - b.frame);
    return describe({ type: "media:list", items, message: "找到 " + items.length + " 个媒体元素" }, remote);
  }

  async function rate(value, targets) {
    if (!validRate(value)) throw new Error("倍速参数无效");
    const { local, remote } = index.scan(win.document);
    const { count, stale } = index.apply(local, value, targets?.map(item => item.id));
    return describe({ type: "media:rate", count, stale, message: "已调整 " + count + " 个媒体元素" }, remote);
  }

  return { frames: { list, rate }, mode: policy.mode, localOnly: true, targets: undefined };
}

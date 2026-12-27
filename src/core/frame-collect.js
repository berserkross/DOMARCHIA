import { cleanItems, validCounts } from "./media-protocol.js";

// send(source, reply) returns a path and a cleanup function. Each Promise
// settles once, so late, duplicate or out-of-order replies cannot add counts.
async function exchange(source, send, timeoutMs, schedule) {
  if (source.state) return { source, path: "none", state: source.state };
  let channel, timer;
  try {
    const reply = await new Promise(resolve => {
      channel = send(source, resolve);
      if (!channel) return resolve({ state: "unsupported" });
      timer = schedule(() => resolve({
        state: source.targetOrigin ? "unverified" : channel.path === "source" ? "timeout" : "no-agent"
      }), timeoutMs);
    });
    return { source, path: channel?.path ?? "none", reply, state: reply.state };
  } catch {
    return { source, path: "none", state: "unsupported" };
  } finally {
    if (schedule === setTimeout) clearTimeout(timer);
    channel?.cancel?.();
  }
}

const categories = {
  "no-agent": "noAgents", timeout: "timeouts", navigating: "navigating",
  unsupported: "unsupported", rejected: "rejected", unauthenticated: "unauthenticated",
  excluded: "excluded", unverified: "unverified"
};

async function aggregate(sources, send, timeoutMs, schedule, list) {
  const result = { rejected: [], noAgents: [], timeouts: [], unsupported: [], navigating: [] };
  Object.assign(result, list ? { items: [] } : { acked: [], mediaCount: 0, stale: 0 });
  if (!sources.length) return result;
  const rows = await Promise.all([...new Set(sources)].map(source => exchange(source, send, timeoutMs, schedule)));
  result.diagnostics = [];
  result.unauthenticated = [];
  result.excluded = [];
  result.unverified = [];
  for (const { source, path, reply, state } of rows) {
    const diagnostic = { frame: source.frame, path, state: state ?? "ack" };
    result.diagnostics.push(diagnostic);
    if (state) {
      result[categories[state]].push(source);
    } else if (reply.ok !== true) {
      diagnostic.code = reply.code;
      if (!list && reply.code === "stale") {
        diagnostic.state = "stale";
        result.stale += source.targets?.length ?? 1;
      } else {
        diagnostic.state = "rejected";
        result.rejected.push({ source, code: reply.code, count: 0 });
      }
    } else if (list) {
      const items = cleanItems(reply.items);
      if (!items) {
        diagnostic.state = "rejected";
        diagnostic.code = "bad-items";
        result.rejected.push({ source, code: "bad-items" });
        continue;
      }
      diagnostic.count = items.length;
      for (const item of items) result.items.push({ ...item, source, referrerOrigin: reply.referrerOrigin });
    } else if (!validCounts(reply) ||
        (source.targets && reply.count + reply.stale > source.targets.length)) {
      diagnostic.state = "rejected";
      diagnostic.code = "bad-count";
      result.rejected.push({ source, code: "bad-count", count: 0 });
    } else {
      diagnostic.count = reply.count;
      diagnostic.stale = reply.stale;
      if (reply.count === 0 && reply.stale > 0) diagnostic.state = "stale";
      else result.acked.push(source);
      result.mediaCount += reply.count;
      result.stale += reply.stale;
    }
  }
  return result;
}

export function collect(sources, send, timeoutMs = 800, schedule = setTimeout) {
  return aggregate(sources, send, timeoutMs, schedule, false);
}

export function collectList(sources, send, timeoutMs = 800, schedule = setTimeout) {
  return aggregate(sources, send, timeoutMs, schedule, true);
}

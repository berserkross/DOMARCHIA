import { httpOrigin } from "./media-protocol.js";

// Walk only documents directly readable from this world. Cross-origin leaves
// are contacts for the top session, never forwarding hops for an agent.
export function createMediaIndex(policy = { mode: "all" }) {
  const frameIds = new WeakMap();
  const mediaIds = new WeakMap();
  let nextFrame = 0, nextMedia = 0;

  function scan(root) {
    const local = [], remote = [], visited = new Set();
    function visit(doc, frame, depth, parentOrigin) {
      if (visited.has(doc)) return;
      visited.add(doc);
      local.push({ frame, doc, elements: Array.from(doc.querySelectorAll("video,audio")) });
      if (depth >= 8 || policy.mode === "top") return;
      for (const child of doc.querySelectorAll("iframe")) {
        if (!frameIds.has(child)) frameIds.set(child, ++nextFrame);
        const id = frameIds.get(child);
        // A manager can inject its own agent even where page scripts are
        // disabled. Respect the embedding document's explicit restriction.
        if (child.hasAttribute?.("sandbox") && !child.sandbox.contains("allow-scripts")) {
          remote.push({ frame: id, state: "unsupported" });
          continue;
        }
        let nested, win;
        try { win = child.contentWindow; } catch { /* detached */ }
        try { nested = child.contentDocument; } catch { /* cross-origin */ }
        if (!nested) {
          const source = { frame: id, win, state: win ? undefined : "unsupported" };
          if (win && policy.mode === "filter") {
            const opaque = child.hasAttribute?.("sandbox") && !child.sandbox.contains("allow-same-origin");
            const origin = opaque ? "" : httpOrigin(child.src);
            if (!origin) source.state = "unverified";
            else if (policy.excludes(origin)) source.state = "excluded";
            else source.targetOrigin = origin;
          }
          remote.push(source);
          continue;
        }
        if (nested.URL === "about:blank" &&
            (child.hasAttribute("srcdoc") || (child.src && child.src !== "about:blank"))) {
          remote.push({ frame: id, state: "navigating" });
          continue;
        }
        let origin;
        if (policy.mode === "filter") {
          origin = /^(about:blank|about:srcdoc)([?#]|$)/.test(nested.URL) ? parentOrigin : httpOrigin(nested.URL);
          if (!origin || policy.excludes(origin)) {
            remote.push({ frame: id, state: origin ? "excluded" : "unverified" });
            continue;
          }
        }
        visit(nested, id, depth + 1, origin);
      }
    }
    visit(root, 0, 0, policy.mode === "filter" ? httpOrigin(root.URL) : undefined);
    return { local, remote };
  }

  function list(groups) {
    const items = [];
    for (const { frame, doc, elements } of groups) {
      for (const element of elements) {
        let entry = mediaIds.get(element);
        if (!entry || entry.doc !== doc) {
          if (nextMedia >= 999999) continue;
          entry = { doc, id: "m" + ++nextMedia };
          mediaIds.set(element, entry);
        }
        const seconds = element.duration;
        items.push({
          frame, id: entry.id, kind: element.localName,
          durationSec: Number.isFinite(seconds) ? Math.max(0, Math.min(86400, Math.round(seconds))) : 0,
          paused: element.paused
        });
      }
    }
    return items;
  }

  // Resolve IDs against a fresh scan. Removed nodes are never retained or
  // replaced by a positional match, even after a same-origin navigation.
  function apply(groups, rate, targets) {
    const remaining = targets && new Set(targets);
    let count = 0;
    for (const { doc, elements } of groups) {
      for (const element of elements) {
        if (remaining) {
          const entry = mediaIds.get(element);
          if (entry?.doc !== doc || !remaining.delete(entry.id)) continue;
        }
        try {
          element.playbackRate = rate;
          if (element.playbackRate === rate) count++;
        } catch { /* one player may refuse this rate */ }
      }
    }
    return { count, stale: remaining?.size ?? 0 };
  }

  return { scan, list, apply };
}

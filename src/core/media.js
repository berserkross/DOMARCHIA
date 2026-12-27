// Walk only documents directly readable from this world. Cross-origin leaves
// are contacts for the top session, never forwarding hops for an agent.
export function createMediaIndex() {
  const frameIds = new WeakMap();
  const mediaIds = new WeakMap();
  let nextFrame = 0, nextMedia = 0;

  function scan(root) {
    const local = [], remote = [], visited = new Set();
    function visit(doc, frame, depth) {
      if (visited.has(doc)) return;
      visited.add(doc);
      local.push({ frame, doc, elements: Array.from(doc.querySelectorAll("video,audio")) });
      if (depth >= 8) return;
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
          remote.push({ frame: id, win, state: win ? undefined : "unsupported" });
          continue;
        }
        if (nested.URL === "about:blank" &&
            (child.hasAttribute("srcdoc") || (child.src && child.src !== "about:blank"))) {
          remote.push({ frame: id, state: "navigating" });
          continue;
        }
        visit(nested, id, depth + 1);
      }
    }
    visit(root, 0, 0);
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

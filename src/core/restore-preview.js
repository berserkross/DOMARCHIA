import { blocksEverySite, isBlocked } from "./blacklist.js";

// Managers may sort object keys when persisting JSON. Arrays, especially the
// command list, retain their order. Snapshot now, not when the user confirms.
export function snapshot(value) {
  return JSON.stringify(value, (_, item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
}

function rules(before, after) {
  const left = new Set(before), right = new Set(after);
  return {
    before: before.length, after: after.length,
    added: [...right].filter(rule => !left.has(rule)),
    removed: [...left].filter(rule => !right.has(rule)),
    changed: snapshot(before) !== snapshot(after),
  };
}

export function describeRestore(current, next, registry, href) {
  const before = new Map(current.commands.map(c => [c.id, c]));
  const after = new Map(next.commands.map(c => [c.id, c]));
  const commands = [];
  let scripts = 0, pageScripts = 0, sensitiveActions = 0;
  for (const record of next.commands) {
    const { id, kind, actionId } = record;
    const command = registry.get(id);
    if (kind === "script") {
      scripts++;
      if (command.world === "page") pageScripts++;
    } else if (kind === "action" && command.danger) sensitiveActions++;
    const previous = before.get(id);
    if (snapshot(previous) === snapshot(record)) continue;
    const change = previous || kind === "builtin" ? "edit" : "add";
    const fields = change === "edit" ?
      ["kind", "actionId", "args", "source", "world", "name", "enabled", "group", "icon"]
        .filter(key => snapshot(previous?.[key]) !== snapshot(record[key])) : [];
    commands.push({
      change, fields,
      id, kind, actionId, name: command.name, enabled: command.enabled,
      danger: command.danger, world: command.world,
    });
  }
  for (const { id, kind, name } of current.commands) {
    if (!after.has(id)) commands.push({ change: kind === "builtin" ? "reset" : "remove", id, kind, name });
  }
  const kept = [...before.keys()].filter(id => after.has(id));
  const orderChanged = [...after.keys()].filter(id => before.has(id)).some((id, i) => kept[i] !== id);
  return {
    commands, orderChanged, scripts, pageScripts, sensitiveActions,
    blacklist: rules(current.blacklist, next.blacklist),
    blocked: isBlocked(href, next.blacklist),
    blocksEverySite: blocksEverySite(next.blacklist),
    legacy: next.mediaScope === undefined,
    modeBefore: current.mediaScope?.mode ?? "all",
    modeAfter: next.mediaScope?.mode ?? "all",
    exclude: rules(current.mediaScope?.exclude ?? [], next.mediaScope?.exclude ?? []),
  };
}

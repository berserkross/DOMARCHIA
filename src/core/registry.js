import { validateMediaScope } from "./media-scope.js";

function requireValue(condition, message) {
  if (!condition) throw new TypeError(message);
}

function fields(record, allowed) {
  requireValue(record && typeof record === "object" && !Array.isArray(record), "需要对象");
  for (const key of Object.keys(record)) requireValue(allowed.includes(key), "非法字段 " + key);
}

const kinds = new Map([
  ["builtin", []], ["action", ["actionId", "args"]], ["script", ["source", "world"]]
]);
const display = ["name", "group", "icon", "enabled"];
const validId = value => typeof value === "string" && /^[\w-]+:[\w-]+$/.test(value);

export function createRegistry(definitions, config) {
  fields(config, ["schemaVersion", "commands", "blacklist", "mediaScope"]);
  validateMediaScope(config.mediaScope);
  requireValue(config.schemaVersion === 1 && Array.isArray(config.commands), "备份格式无效");
  requireValue(Array.isArray(config.blacklist) && config.blacklist.every(
    value => typeof value === "string" && value.trim().length > 0), "黑名单格式无效");

  const builtins = new Map();
  for (const definition of definitions) {
    requireValue(validId(definition.id) && !builtins.has(definition.id) &&
      typeof definition.handler === "function", "内置定义无效");
    const world = definition.world ?? "sandbox";
    requireValue(["sandbox", "page"].includes(world), "执行域无效");
    const sensitive = (definition.capabilities ?? []).some(value =>
      ["GM_xmlhttpRequest", "cookie", "localStorageExport"].includes(value));
    builtins.set(definition.id, { ...definition, world, builtIn: true, removable: false,
      enabled: true, danger: Boolean(definition.danger || sensitive || world === "page") });
  }
  const commands = new Map(builtins);
  const seen = new Set();
  for (const record of config.commands) {
    const extra = kinds.get(record?.kind);
    requireValue(extra && validId(record.id) && !seen.has(record.id), "未知种类或命令 ID 无效、重复");
    fields(record, ["id", "kind", ...display, ...extra]);
    seen.add(record.id);
    for (const key of display) {
      if (key in record) requireValue(typeof record[key] === (key === "enabled" ? "boolean" : "string"), "展示字段无效");
    }
    if (record.kind === "builtin") {
      requireValue(builtins.has(record.id), "未知内置命令");
      commands.set(record.id, { ...builtins.get(record.id), ...record });
      continue;
    }
    requireValue(!builtins.has(record.id), "内置 ID 冲突");
    const custom = { enabled: true, ...record, removable: true, builtIn: false };
    if (record.kind === "script") {
      const world = record.world === undefined ? "sandbox" : record.world;
      requireValue(typeof record.source === "string" && record.source.trim() &&
        ["sandbox", "page"].includes(world), "高级脚本格式无效");
      commands.set(record.id, { ...custom, world, danger: true });
    } else {
      const action = builtins.get(record.actionId);
      requireValue(action?.allowReference === true, "动作不允许引用");
      const args = record.args === undefined ? {} : record.args;
      fields(args, Object.keys(action.parameters ?? {}));
      const values = {};
      for (const [key, rule] of Object.entries(action.parameters ?? {})) {
        const value = Object.prototype.hasOwnProperty.call(args, key) ? args[key] : rule.default;
        requireValue(rule.validate(value), "参数无效 " + key);
        values[key] = value;
      }
      commands.set(record.id, { ...custom, args: values, world: action.world, danger: action.danger });
    }
  }
  return commands;
}

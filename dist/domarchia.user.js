// ==UserScript==
// @name         DOMARCHIA
// @namespace    DOMARCHIA
// @version      0.6.0
// @description  桌面网页控制台
// @license      Apache-2.0
// @match        *://*/*
// @sandbox      DOM
// @inject-into  content
// @run-at       document-end
// @grant        GM.getValue
// @grant        GM_getValue
// @grant        GM.setValue
// @grant        GM_setValue
// @grant        GM.setClipboard
// @grant        GM_setClipboard
// ==/UserScript==
"use strict";
(() => {
  // src/core/blacklist.js
  var defaultBlacklist = [
    "chrome://*",
    "about:*",
    "paypal.com",
    "alipay.com",
    "bankofchina.com",
    "hsbc.com.hk",
    "mail.google.com",
    "outlook.live.com"
  ];
  function globMatches(href, pattern) {
    const pieces = pattern.split(/\*+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp("^" + pieces.join(".*") + "$", "i").test(href);
  }
  function blocksEverySite(patterns) {
    const globs = patterns.filter((pattern) => pattern.includes("*") && !pattern.includes("\0") && pattern.replace(/\*/g, "").length <= "https:///".length);
    return ["http://\0/\0", "https://\0/\0"].every((shape) => globs.some((pattern) => globMatches(shape, pattern)));
  }
  function isBlocked(href, patterns) {
    const url = new URL(href);
    return patterns.some((pattern) => {
      if (/^[a-z0-9.-]+$/i.test(pattern)) {
        const domain = pattern.toLowerCase();
        return url.hostname === domain || url.hostname.endsWith("." + domain);
      }
      return globMatches(href, pattern);
    });
  }

  // src/core/media-scope.js
  function parseRule(value) {
    if (typeof value !== "string") return;
    const input = value.trim();
    if (!input || /[\s*@?#\\%]/.test(input)) return;
    const full = /^https?:\/\/[^/]+\/?$/i.test(input);
    if (full ? /:\/?$/.test(input) : /[:/]/.test(input)) return;
    try {
      const url = new URL(full ? input : "https://" + input);
      const hostname = url.hostname.replace(/\.$/, "");
      if (!hostname || hostname.split(".").includes("")) return;
      if (full) return { origin: url.origin };
      return { hostname };
    } catch {
    }
  }
  function validateMediaScope(scope) {
    if (scope === void 0) return;
    if (!scope || typeof scope !== "object" || Array.isArray(scope) || Object.keys(scope).some((key) => key !== "mode" && key !== "exclude") || !["all", "filter", "top"].includes(scope.mode) || !Array.isArray(scope.exclude)) {
      throw new TypeError("媒体范围设置无效");
    }
    for (const [i, value] of scope.exclude.entries()) {
      if (!parseRule(value)) throw new TypeError("iframe 排除项第 " + (i + 1) + " 条应为域名或完整来源");
    }
  }
  function mediaPolicy(blacklist, scope) {
    validateMediaScope(scope);
    const mode = scope?.mode ?? "all";
    if (mode !== "filter") return { mode };
    const rules2 = [...blacklist, ...scope.exclude].map(parseRule).filter(Boolean);
    return {
      mode,
      excludes(origin) {
        const hostname = new URL(origin).hostname.replace(/\.$/, "");
        return rules2.some((rule) => rule.origin ? rule.origin === origin : hostname === rule.hostname || hostname.endsWith("." + rule.hostname));
      }
    };
  }

  // src/core/registry.js
  function requireValue(condition, message) {
    if (!condition) throw new TypeError(message);
  }
  function fields(record, allowed) {
    requireValue(record && typeof record === "object" && !Array.isArray(record), "需要对象");
    for (const key of Object.keys(record)) requireValue(allowed.includes(key), "非法字段 " + key);
  }
  var kinds = /* @__PURE__ */ new Map([
    ["builtin", []],
    ["action", ["actionId", "args"]],
    ["script", ["source", "world"]]
  ]);
  var display = ["name", "group", "icon", "enabled"];
  var validId = (value) => typeof value === "string" && /^[\w-]+:[\w-]+$/.test(value);
  function createRegistry(definitions2, config) {
    fields(config, ["schemaVersion", "commands", "blacklist", "mediaScope"]);
    validateMediaScope(config.mediaScope);
    requireValue(config.schemaVersion === 1 && Array.isArray(config.commands), "备份格式无效");
    requireValue(Array.isArray(config.blacklist) && config.blacklist.every(
      (value) => typeof value === "string" && value.trim().length > 0
    ), "黑名单格式无效");
    const builtins = /* @__PURE__ */ new Map();
    for (const definition of definitions2) {
      requireValue(validId(definition.id) && !builtins.has(definition.id) && typeof definition.handler === "function", "内置定义无效");
      const world = definition.world ?? "sandbox";
      requireValue(["sandbox", "page"].includes(world), "执行域无效");
      const sensitive = (definition.capabilities ?? []).some((value) => ["GM_xmlhttpRequest", "cookie", "localStorageExport"].includes(value));
      builtins.set(definition.id, {
        ...definition,
        world,
        builtIn: true,
        removable: false,
        enabled: true,
        danger: Boolean(definition.danger || sensitive || world === "page")
      });
    }
    const commands = new Map(builtins);
    const seen = /* @__PURE__ */ new Set();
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
        const world = record.world === void 0 ? "sandbox" : record.world;
        requireValue(typeof record.source === "string" && record.source.trim() && ["sandbox", "page"].includes(world), "高级脚本格式无效");
        commands.set(record.id, { ...custom, world, danger: true });
      } else {
        const action = builtins.get(record.actionId);
        requireValue(action?.allowReference === true, "动作不允许引用");
        const args = record.args === void 0 ? {} : record.args;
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

  // src/core/shim/gm-api.js
  async function readValue(key, fallback) {
    if (typeof GM !== "undefined" && typeof GM.getValue === "function") {
      return GM.getValue(key, fallback);
    }
    if (typeof GM_getValue === "function") return GM_getValue(key, fallback);
    throw new Error("脚本管理器未提供 GM 存储读取接口");
  }
  async function writeValue(key, value) {
    if (value === void 0) {
      if (typeof GM !== "undefined" && typeof GM.deleteValue === "function") return GM.deleteValue(key);
      return GM_deleteValue(key);
    }
    if (typeof GM !== "undefined" && typeof GM.setValue === "function") return GM.setValue(key, value);
    return GM_setValue(key, value);
  }
  async function copyText(text) {
    if (typeof GM !== "undefined" && typeof GM.setClipboard === "function") return GM.setClipboard(text);
    return GM_setClipboard(text);
  }

  // src/core/restore-preview.js
  function snapshot(value) {
    return JSON.stringify(value, (_, item) => {
      if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
    });
  }
  function rules(before, after) {
    const left = new Set(before), right = new Set(after);
    return {
      before: before.length,
      after: after.length,
      added: [...right].filter((rule) => !left.has(rule)),
      removed: [...left].filter((rule) => !right.has(rule)),
      changed: snapshot(before) !== snapshot(after)
    };
  }
  function describeRestore(current, next, registry, href) {
    const before = new Map(current.commands.map((c) => [c.id, c]));
    const after = new Map(next.commands.map((c) => [c.id, c]));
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
      const fields2 = change === "edit" ? ["kind", "actionId", "args", "source", "world", "name", "enabled", "group", "icon"].filter((key) => snapshot(previous?.[key]) !== snapshot(record[key])) : [];
      commands.push({
        change,
        fields: fields2,
        id,
        kind,
        actionId,
        name: command.name,
        enabled: command.enabled,
        danger: command.danger,
        world: command.world
      });
    }
    for (const { id, kind, name } of current.commands) {
      if (!after.has(id)) commands.push({ change: kind === "builtin" ? "reset" : "remove", id, kind, name });
    }
    const kept = [...before.keys()].filter((id) => after.has(id));
    const orderChanged = [...after.keys()].filter((id) => before.has(id)).some((id, i) => kept[i] !== id);
    return {
      commands,
      orderChanged,
      scripts,
      pageScripts,
      sensitiveActions,
      blacklist: rules(current.blacklist, next.blacklist),
      blocked: isBlocked(href, next.blacklist),
      blocksEverySite: blocksEverySite(next.blacklist),
      legacy: next.mediaScope === void 0,
      modeBefore: current.mediaScope?.mode ?? "all",
      modeAfter: next.mediaScope?.mode ?? "all",
      exclude: rules(current.mediaScope?.exclude ?? [], next.mediaScope?.exclude ?? [])
    };
  }

  // src/core/config.js
  var EditConflict = class extends Error {
    constructor(current) {
      super("已保存的内容发生变化，本次未写入。");
      this.name = "EditConflict";
      this.current = current;
    }
  };
  function compareWith(expected) {
    const before = snapshot(expected);
    return (current) => {
      if (before !== void 0 && before !== snapshot(current ?? null)) throw new EditConflict(current);
    };
  }
  function configStore(definitions2, read = readValue, write = writeValue) {
    const key = "domarchia.config";
    const defaults = { schemaVersion: 1, commands: [], blacklist: defaultBlacklist };
    let pending = Promise.resolve();
    async function load() {
      await pending;
      return read(key, defaults);
    }
    function update(transform) {
      const operation = pending.then(async () => {
        const next = transform(await read(key, defaults));
        const registry = createRegistry(definitions2, next);
        await write(key, next);
        return registry;
      });
      pending = operation.catch(() => {
      });
      return operation;
    }
    function replace(field, value, expected) {
      const check = compareWith(expected);
      return update((config) => {
        check(config[field]);
        return { ...config, [field]: value };
      });
    }
    async function previewRestore(text, href) {
      let next;
      try {
        next = JSON.parse(text);
      } catch {
        throw new TypeError("备份 JSON 格式不正确，请检查输入");
      }
      const registry = createRegistry(definitions2, next);
      const current = await load();
      const baseline = snapshot(current);
      const changed = baseline !== snapshot(next);
      let used = false;
      return {
        summary: { ...describeRestore(current, next, registry, href), changed },
        original: () => JSON.stringify(JSON.parse(baseline), null, 2),
        async apply(source, active = () => true) {
          if (used || source !== text) throw new Error("备份输入或确认已失效，请重新预览");
          used = true;
          if (!changed) throw new Error("配置没有变化");
          return update((latest) => {
            if (!active()) throw new Error("已离开本次恢复，请重新预览");
            if (snapshot(latest) !== baseline) throw new Error("当前配置已改变，本次未写入，请重新预览");
            return next;
          });
        }
      };
    }
    return {
      load,
      previewRestore,
      registry: async () => createRegistry(definitions2, await load()),
      save(record, remove, expected) {
        const check = compareWith(expected);
        return update((config) => {
          if (expected !== void 0) check(createRegistry(definitions2, config).get(record.id));
          const commands = config.commands.slice();
          const index = commands.findIndex((item) => item.id === record.id);
          if (remove) {
            if (index !== -1) commands.splice(index, 1);
          } else if (index === -1) commands.push({ ...record });
          else commands[index] = { ...commands[index], ...record };
          return { ...config, commands };
        });
      },
      blacklist: (patterns, expected) => replace("blacklist", patterns, expected),
      mediaScope: (scope, expected) => replace("mediaScope", scope, expected),
      restore: (text) => update(() => JSON.parse(text))
    };
  }

  // src/core/media-protocol.js
  var validNonce = (value) => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
  var validId2 = (value) => typeof value === "string" && /^m\d{1,6}$/.test(value);
  var integer = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
  var listErrors = ["unsupported", "internal", "identity"];
  var rateErrors = [...listErrors, "stale", "bad-targets"];
  var validRate = (rate) => Number.isFinite(rate) && rate >= 0.25 && rate <= 4;
  var validCounts = ({ count, stale }) => integer(count, 1e4) && integer(stale, 1e4) && count + stale <= 1e4;
  function validateRequest(data) {
    if (data?.ns !== "domarchia" || data.v !== 1 || !validNonce(data.nonce)) return;
    if (data.type === "media:list") {
      if ("rate" in data || "targets" in data || "listNonce" in data) return;
    } else if (data.type === "media:rate") {
      if (!validRate(data.rate)) return;
      if ("listNonce" in data && (!validNonce(data.listNonce) || !("targets" in data))) return;
      if ("targets" in data) {
        if (!Array.isArray(data.targets) || data.targets.length > 100) return "bad-targets";
        for (const id of data.targets) if (!validId2(id)) return "bad-targets";
      }
    } else return;
    return "ok";
  }
  function httpOrigin(value) {
    if (typeof value !== "string") return "";
    try {
      const url = new URL(value);
      if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
    } catch {
    }
    return "";
  }
  function cleanItems(items) {
    if (!Array.isArray(items) || items.length > 1e3) return null;
    const result = [], seen = /* @__PURE__ */ new Set();
    for (const item of items) {
      if (!validId2(item?.id) || seen.has(item.id) || item.kind !== "video" && item.kind !== "audio" || !integer(item.durationSec, 86400) || typeof item.paused !== "boolean") continue;
      const { id, kind, durationSec, paused } = item;
      result.push({ id, kind, durationSec, paused });
      seen.add(id);
    }
    return result;
  }
  function parseReply(data, request) {
    if (data?.ns !== "domarchia" || data.v !== 1 || data.nonce !== request.nonce || data.type !== request.type + ":result" || typeof data.ok !== "boolean") return;
    const list = request.type === "media:list";
    if (!data.ok) {
      if (!(list ? listErrors : rateErrors).includes(data.code)) return;
      if (list ? !Array.isArray(data.items) || data.items.length : data.count !== 0) return;
      return { ok: false, code: data.code };
    }
    if (list) {
      const origin = httpOrigin(data.referrerOrigin);
      return { ok: true, items: data.items, referrerOrigin: origin === data.referrerOrigin ? origin : "" };
    }
    if (validCounts(data)) return { ok: true, count: data.count, stale: data.stale };
  }

  // src/core/media.js
  function createMediaIndex(policy = { mode: "all" }, contact2) {
    const frameIds = /* @__PURE__ */ new WeakMap();
    const mediaIds = /* @__PURE__ */ new WeakMap();
    let nextFrame = 0, nextMedia = 0;
    function scan(root) {
      const local = [], remote = [], visited = /* @__PURE__ */ new Set();
      function visit(doc, frame, depth, parentOrigin) {
        if (visited.has(doc)) return;
        visited.add(doc);
        local.push({ frame, doc, elements: Array.from(doc.querySelectorAll("video,audio")) });
        if (depth >= 8 || policy.mode === "top") return;
        for (const child of doc.querySelectorAll("iframe")) {
          if (!frameIds.has(child)) frameIds.set(child, ++nextFrame);
          const id = frameIds.get(child);
          if (child.hasAttribute?.("sandbox") && !child.sandbox.contains("allow-scripts")) {
            remote.push({ frame: id, state: "unsupported" });
            continue;
          }
          let nested;
          try {
            nested = child.contentDocument;
          } catch {
          }
          if (!nested) {
            remote.push(contact2 ? contact2(child, id, policy) : { frame: id, state: "inaccessible" });
            continue;
          }
          if (nested.URL === "about:blank" && (child.hasAttribute("srcdoc") || child.src && child.src !== "about:blank")) {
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
      visit(root, 0, 0, policy.mode === "filter" ? httpOrigin(root.URL) : void 0);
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
            frame,
            id: entry.id,
            kind: element.localName,
            durationSec: Number.isFinite(seconds) ? Math.max(0, Math.min(86400, Math.round(seconds))) : 0,
            paused: element.paused
          });
        }
      }
      return items;
    }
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
          } catch {
          }
        }
      }
      return { count, stale: remaining?.size ?? 0 };
    }
    return { scan, list, apply };
  }

  // src/commands/builtin.js
  function selection() {
    const target = document.querySelector('[data-da-selected="true"]');
    if (!target) throw new Error("请先选取元素");
    return target;
  }
  var number = (label, initial, min, max) => ({
    label,
    default: initial,
    validate: (n) => Number.isFinite(n) && n >= min && n <= max
  });
  var definitions = [
    {
      id: "media:rate",
      name: "媒体倍速",
      parameters: { rate: number("倍速", 2, 0.25, 4) },
      async handler({ rate, targets }, host, context) {
        if (context) return context.frames.rate(rate, targets ?? context.targets);
        const media = document.querySelectorAll("video,audio");
        for (const element of media) element.playbackRate = rate;
        return "已调整 " + media.length + " 个媒体元素";
      }
    },
    {
      id: "media:list",
      name: "媒体列表",
      async handler(args, host, context) {
        if (context) return context.frames.list();
        return createMediaIndex().list([{ frame: 0, doc: document, elements: document.querySelectorAll("video,audio") }]);
      }
    },
    {
      id: "dom:revealPassword",
      name: "显示密码",
      danger: true,
      handler() {
        const inputs = document.querySelectorAll("input[type=password]");
        for (const input of inputs) input.type = "text";
        return "已显示 " + inputs.length + " 个密码框";
      }
    },
    {
      id: "dom:outline",
      name: "元素描边",
      parameters: {
        color: { label: "颜色", default: "#008577", validate: (s) => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s) },
        width: number("线宽", 1, 1, 12)
      },
      handler({ color, width }, host) {
        for (const element of document.querySelectorAll("body, body *")) {
          if (element === host || !element.style) continue;
          element.style.outline = width + "px solid " + color;
          element.dataset.daOutlined = "true";
        }
        return "已应用描边";
      }
    },
    ...[["copySelection", "复制文本"], ["copyHTML", "复制 HTML"]].map(([id, name]) => ({
      id: "clipboard:" + id,
      name,
      async handler() {
        const target = selection();
        await copyText(id === "copyHTML" ? target.outerHTML : target.textContent);
        return "已复制";
      }
    }))
  ].map((action) => ({ ...action, allowReference: true }));

  // src/ui/picker.js
  function pick(host, box, cancel, done) {
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    const cursor = document.createElement("style");
    cursor.textContent = "* { cursor: crosshair !important }";
    document.head.append(cursor);
    cancel.hidden = false;
    function finish() {
      events.abort();
      cursor.remove();
      cancel.hidden = box.hidden = true;
      done();
    }
    cancel.addEventListener("click", finish, options);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish();
      }
    }, options);
    function target(e) {
      return e.target instanceof Element && e.target !== host ? e.target : null;
    }
    window.addEventListener("pointermove", (e) => {
      const element = target(e);
      box.hidden = !element;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      Object.assign(box.style, {
        left: rect.x + "px",
        top: rect.y + "px",
        width: rect.width + "px",
        height: rect.height + "px"
      });
    }, options);
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      window.addEventListener(type, (e) => {
        const element = target(e);
        if (!element || !e.isTrusted) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type !== "click") return;
        for (const old of document.querySelectorAll("[data-da-selected]")) old.removeAttribute("data-da-selected");
        element.dataset.daSelected = "true";
        const observer = new MutationObserver(() => {
          if (!element.isConnected || !element.hasAttribute("data-da-selected")) {
            element.removeAttribute("data-da-selected");
            observer.disconnect();
          }
        });
        observer.observe(document, { childList: true, subtree: true });
        observer.observe(element, { attributes: true, attributeFilter: ["data-da-selected"] });
        finish();
      }, options);
    }
  }

  // src/core/execute.js
  function runPage(source) {
    const script = document.createElement("script");
    const finished = new Promise((resolve, reject) => {
      script.addEventListener("domarchia-result", () => {
        if (script.dataset.error === "true") reject(new Error(script.textContent));
        else resolve(script.textContent);
      }, { once: true });
    });
    script.textContent = `(function (element) {
    "use strict";
    element.dataset.started = "true";
    function finish(value, error) {
      try { element.textContent = value == null ? "已执行" : String(value); }
      catch { element.textContent = "执行结果无法显示"; }
      element.dataset.error = String(error);
      element.dispatchEvent(new Event("domarchia-result"));
    }
    (async function () {
${source}
    })().then(value => finish(value, false), error => finish(error?.message ?? error, true));
  })(document.currentScript);`;
    try {
      document.documentElement.append(script);
      if (script.dataset.started !== "true") throw new Error("页面未执行脚本，请检查源码语法或页面的内容安全策略。");
    } finally {
      script.remove();
    }
    return finished;
  }
  function runSandbox(source) {
    const AsyncFunction = Object.getPrototypeOf(async function() {
    }).constructor;
    return new AsyncFunction('"use strict";\n' + source)();
  }
  function parseLine(text, world) {
    const line = text.trimStart();
    if (line.startsWith("eval:")) {
      const source = line.slice(5);
      if (!source.trim()) throw new Error("请在 eval: 后输入 JavaScript");
      return { kind: "script", name: "手输 JS", source, world, danger: true, enabled: true };
    }
    return line.trim();
  }
  async function runSelection(request, registry, args, hooks) {
    const selected = typeof request === "string" ? registry.get(request) : void 0;
    async function current() {
      const latest = await hooks.registry();
      if (!hooks.active()) return false;
      if (snapshot(selected) === snapshot(latest.get(request))) return true;
      hooks.refresh(latest);
      throw new Error("命令已变化或已被移除，本次未执行。按钮已更新，请核对后重新选择。");
    }
    if (!hooks.active() || selected?.enabled && !await current()) return "已取消";
    return execute(request, registry, args, hooks.host, async (info) => {
      if (!hooks.active() || !await hooks.confirm(info) || !hooks.active()) return false;
      return !selected || current();
    }, hooks.runners, hooks.context);
  }
  async function execute(request, registry, args, host, confirm, runners = { sandbox: runSandbox, page: runPage }, context) {
    const command = typeof request === "string" ? registry.get(request) : request;
    if (!command?.enabled) throw new Error("命令不存在或已停用。手输 JS 请使用 eval: 前缀。");
    const action = command.kind === "action" ? registry.get(command.actionId) : command;
    const name = command.name || action.name || command.id;
    const world = command.world;
    if (world !== "sandbox" && world !== "page") throw new Error("执行域无效");
    const isScript = command.kind === "script";
    if ((isScript || command.danger || world === "page") && !await confirm({ name, world, source: isScript ? command.source : void 0 })) return "已取消";
    if (isScript) return await runners[world](command.source) ?? "已执行";
    if (world === "page") throw new Error("此内置动作缺少页面执行实现");
    const values = {};
    for (const [key, rule] of Object.entries(action.parameters ?? {})) {
      const value = args?.[key] ?? command.args?.[key] ?? rule.default;
      if (!rule.validate(value)) throw new Error(rule.label + "参数无效");
      values[key] = value;
    }
    return action.handler(values, host, context);
  }

  // src/ui/site-warning.js
  function siteWarning(parent, node, action, id) {
    const warning = node(parent, "div");
    warning.className = "site-warning";
    node(warning, "strong", "将屏蔽所有 HTTP 和 HTTPS 网页");
    node(warning, "div", "刷新或关闭所有已打开的页面后，可能无法再从面板撤销。请先备份。");
    const label = node(warning, "label");
    const check = node(label, "input");
    check.id = id;
    check.type = "checkbox";
    node(label, "span", "我仍要屏蔽全部网站");
    check.onchange = () => {
      action.disabled = !warning.hidden && !check.checked;
    };
    function reset(required) {
      warning.hidden = !required;
      check.checked = false;
      action.disabled = required;
    }
    reset(true);
    return reset;
  }

  // src/ui/backup.js
  var changeLabels = { add: "新增", edit: "修改", remove: "移除", reset: "还原内置" };
  var fieldLabels = {
    kind: "命令类型",
    actionId: "动作",
    args: "参数",
    source: "源码",
    world: "执行域",
    name: "名称",
    enabled: "启用状态",
    group: "分组",
    icon: "图标"
  };
  function isolate(value) {
    return value.replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "�");
  }
  function download(parent, node, text, filename) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = node(parent, "a");
    link.href = url;
    link.download = filename;
    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1e3);
    }
  }
  function describeButtons(parent, node, summary) {
    const changes = summary.commands;
    const group = node(parent, "details");
    const counts = Object.entries(changeLabels).map(([key, label]) => label + " " + changes.filter((item) => item.change === key).length);
    node(group, "summary", "按钮 · " + counts.join(" / "));
    if (summary.orderChanged) node(group, "p", "备份中保留的命令顺序有变化。");
    if (!changes.length && !summary.orderChanged) node(group, "p", "按钮没有变化。");
    for (const entry of changes) {
      const row = node(group, "div", changeLabels[entry.change] + " ");
      node(row, "bdi", isolate(entry.name || entry.id));
      if (entry.name) node(row, "code", " " + entry.id);
      if (entry.actionId) node(row, "code", " → " + entry.actionId);
      if (entry.kind === "script" && entry.world) node(row, "strong", " · JS / " + entry.world);
      if (entry.danger) node(row, "span", " · 需确认");
      if (entry.enabled === false) node(row, "span", " · 已停用");
      if (entry.fields?.length) node(row, "small", "改动了" + entry.fields.map((key) => fieldLabels[key]).join("、"));
    }
  }
  function describeRules(parent, node, name, rules2) {
    const title = name + " · " + rules2.before + " → " + rules2.after + " 条";
    if (!rules2.changed) return node(parent, "p", title + "（不变）");
    const group = node(parent, "details");
    node(group, "summary", title);
    for (const [label, lines] of [["新增", rules2.added], ["移除", rules2.removed]]) {
      for (const line of lines) node(node(group, "div", label + " "), "bdi", isolate(line));
    }
    if (!rules2.added.length && !rules2.removed.length) node(group, "p", "顺序或重复次数有变化。");
  }
  function confirmRestore(root, plan, node, localOnly, filename) {
    const { summary: s } = plan;
    const box = node(root, "dialog");
    box.id = "restore-preview";
    box.setAttribute("aria-labelledby", "restore-title");
    box.setAttribute("aria-describedby", "restore-notice");
    const header = node(box, "header");
    node(header, "strong", "核对备份变更").id = "restore-title";
    node(header, "small", localOnly ? "无代理版" : "标准版");
    const body = node(box, "article");
    const modes = { all: localOnly ? "顶层和同源" : "全部可达", top: "仅顶层", filter: "跳过指定 iframe" };
    const notice = node(body, "div");
    notice.id = "restore-notice";
    if (!s.changed) {
      notice.dataset.same = "true";
      notice.textContent = "与已保存的配置相同，无需替换。";
    } else {
      node(notice, "strong", "将整份替换当前配置，尚未写入。");
      if (s.blocked && !s.blocksEverySite) node(notice, "div", "恢复后，当前网址会在下次加载时被屏蔽。");
      if (s.blacklist.before && !s.blacklist.after) node(notice, "div", "启动黑名单将被清空。");
      if (s.legacy) node(notice, "div", "备份未指定媒体范围，将使用本版默认范围。");
      if (s.scripts || s.sensitiveActions) {
        node(notice, "div", "备份含高级 JS " + s.scripts + " 条（页面域 " + s.pageScripts + " 条），引用敏感动作 " + s.sensitiveActions + " 条。导入不会执行，运行仍需逐次确认。");
      }
    }
    describeButtons(body, node, s);
    describeRules(body, node, "启动黑名单", s.blacklist);
    node(body, "p", "媒体范围 · " + modes[s.modeBefore] + " → " + modes[s.modeAfter]);
    describeRules(body, node, "额外排除", s.exclude);
    if (localOnly) node(body, "small", "恢复配置不会开启跨源代理。");
    const footer = node(box, "footer");
    const cancel = node(footer, "button", s.changed ? "取消" : "关闭预览");
    cancel.id = "restore-cancel";
    cancel.autofocus = true;
    return new Promise((resolve) => {
      function finish(approved) {
        if (box.open) box.close();
        box.remove();
        resolve(approved);
      }
      cancel.onclick = () => finish(false);
      box.addEventListener("close", () => finish(false), { once: true });
      if (s.changed) {
        const save = node(footer, "button", "备份原配置");
        save.id = "restore-save";
        save.onclick = (event) => {
          if (event.isTrusted) download(box, node, plan.original(), filename.replace("-backup", "-before-restore"));
        };
        const apply = node(footer, "button", "替换全部配置");
        apply.id = "restore-apply";
        if (s.blocksEverySite) siteWarning(notice, node, apply, "ack-restore");
        apply.onclick = (event) => {
          if (event.isTrusted && box.open && !apply.disabled) finish(true);
        };
      }
      box.showModal();
      cancel.focus();
    });
  }
  function showBackup(section, store, { node, button, refresh, status, localOnly, restored }) {
    const root = section.getRootNode();
    const dialog = section.closest("dialog");
    const group = node(section, "fieldset");
    group.id = "backup";
    node(group, "legend", "备份与恢复");
    node(group, "small", "两版备份通用。切换前先导出，停用当前版本后再启用另一版，刷新页面后恢复。");
    const filename = localOnly ? "domarchia-noagent-backup.json" : "domarchia-backup.json";
    const backup = node(node(group, "label", "完整备份 JSON"), "textarea");
    backup.id = "backup-json";
    backup.spellcheck = false;
    let revision = 0;
    const active = (ticket) => ticket === revision && section.isConnected && dialog.open && !dialog.dataset.conflict && !section.closest("[hidden]");
    backup.oninput = () => {
      revision++;
    };
    button(group, "导出 JSON 文件", async () => {
      const ticket = ++revision;
      const text = JSON.stringify(await store.load(), null, 2);
      if (!active(ticket)) return;
      backup.value = text;
      download(group, node, text, filename);
    });
    const file = node(node(group, "label", "从本机读取 JSON"), "input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      file.value = "";
      const ticket = ++revision;
      backup.value = "";
      try {
        const text = await selected.text();
        if (active(ticket)) backup.value = text;
      } catch (error) {
        if (active(ticket)) status(error.message);
      }
    };
    button(group, "预览恢复", async () => {
      if (root.querySelector("#restore-preview")) return;
      const text = backup.value, href = location.href;
      if (!text.trim()) throw new Error("请先读取或粘贴完整备份 JSON");
      const ticket = ++revision;
      const valid = () => active(ticket) && backup.value === text && href === location.href;
      const plan = await store.previewRestore(text, href);
      if (!valid()) return;
      status("");
      if (!await confirmRestore(root, plan, node, localOnly, filename)) {
        if (valid()) status("已退出预览，配置未写入");
        return;
      }
      const registry = await plan.apply(backup.value, valid);
      refresh(registry);
      restored(JSON.parse(text));
      status("完整配置已恢复，黑名单和媒体范围在下次加载时生效");
    });
  }

  // src/ui/edit-conflict.js
  function describe(value, field) {
    if (value === void 0) return field === "scope" ? "未设置，使用本版默认范围。" : "该命令已被删除。";
    if (field === "blacklist") return value.join("\n") || "黑名单为空。";
    if (field === "scope") {
      const mode = { all: "本版默认范围", top: "仅顶层媒体", filter: "跳过指定 iframe" };
      return [mode[value.mode], "保留的排除项", ...value.exclude?.length ? value.exclude : ["无"]].join("\n");
    }
    const { id, name, enabled, actionId, args, source, world, group, icon } = value;
    const lines = [id + " · " + (enabled ? "启用" : "停用") + " · " + world];
    for (const [label, text] of [["名称", name], ["分组", group], ["图标", icon]]) {
      if (text !== void 0) lines.push(label + "  " + JSON.stringify(text));
    }
    if (actionId) lines.push("动作  " + actionId, "参数  " + JSON.stringify(args));
    if (source !== void 0) lines.push("", source);
    return lines.join("\n");
  }
  function editNotice(parent, node, field, reload) {
    const label = { blacklist: "启动黑名单", scope: "媒体范围", command: "这条命令" }[field];
    const box = node(parent, "section");
    box.id = "conflict-" + field;
    box.className = "edit-conflict";
    box.tabIndex = -1;
    box.setAttribute("role", "alert");
    function clear() {
      box.hidden = true;
      box.replaceChildren();
    }
    clear();
    function show(error, draft = true) {
      if (!(error instanceof EditConflict)) return false;
      clear();
      box.hidden = false;
      const removed = field === "command" && error.current === void 0;
      node(box, "strong", label + (removed ? "已被删除" : "已在别处修改") + "，本次未写入");
      if (draft) node(box, "div", "草稿仍在本页。重载前请先复制需要保留的内容。");
      if (!removed) {
        const details = node(box, "details");
        node(details, "summary", "查看冲突时已保存的内容");
        const current = node(details, "pre", describe(error.current, field));
        current.dir = "ltr";
        current.tabIndex = 0;
      }
      const target = field === "command" ? "重载按钮列表" : "重载此项";
      const action = node(box, "button", (draft ? "放弃草稿并" : "") + target);
      action.id = "reload-" + field;
      action.onclick = async (event) => {
        if (!event.isTrusted || action.disabled) return;
        action.disabled = true;
        try {
          await reload();
          if (action.isConnected) clear();
        } catch (failure) {
          if (action.isConnected) {
            action.disabled = false;
            action.title = failure.message;
            let hint = box.querySelector("small");
            if (!hint) hint = node(box, "small");
            hint.textContent = "重载失败，当前内容已保留。" + failure.message;
          }
        }
      };
      box.focus();
      return true;
    }
    return { show, clear };
  }

  // src/ui/settings.js
  function chooseWorld(parent, node, initial = "sandbox") {
    const select = node(node(parent, "label", "执行域 "), "select");
    for (const world of ["sandbox", "page"]) node(select, "option", world).value = world;
    select.value = initial;
    return select;
  }
  async function showSettings(editor, store, { node, button, refresh, status, localOnly }) {
    editor.replaceChildren();
    const section = node(editor, "section");
    const config = await store.load();
    if (!section.isConnected) return;
    const patterns = node(node(section, "label", "黑名单（每行一个域名或 URL 通配符）"), "textarea");
    let savedBlacklist;
    const rules2 = () => patterns.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const guard = node(section, "div");
    let reviewed;
    const save = button(section, "保存黑名单", async () => {
      if (reviewed !== patterns.value) checkPatterns();
      if (save.disabled) return;
      const next = rules2();
      save.disabled = true;
      patterns.readOnly = true;
      try {
        refresh(await store.blacklist(next, savedBlacklist));
        savedBlacklist = next;
        blacklistNotice.clear();
        status("黑名单已保存，页面下次加载时生效");
      } catch (error) {
        status("");
        if (!blacklistNotice.show(error)) throw error;
      } finally {
        patterns.readOnly = false;
        checkPatterns();
      }
    });
    save.id = "save-blacklist";
    const warn = siteWarning(guard, node, save, "ack-blacklist");
    function checkPatterns() {
      reviewed = patterns.value;
      warn(blocksEverySite(rules2()));
    }
    patterns.oninput = checkPatterns;
    function populateBlacklist(list) {
      savedBlacklist = list;
      patterns.value = list.join("\n");
      checkPatterns();
      blacklistNotice.clear();
    }
    const blacklistNotice = editNotice(section, node, "blacklist", async () => {
      const draft = patterns.value;
      const latest = await store.load();
      if (draft !== patterns.value) throw new Error("黑名单输入已变，请重试。");
      populateBlacklist(latest.blacklist);
      patterns.focus();
      status("已重新载入黑名单");
    });
    populateBlacklist(config.blacklist);
    const media = node(section, "fieldset");
    node(media, "legend", "控制台的媒体范围");
    const mode = node(media, "select");
    mode.id = "scope-mode";
    mode.setAttribute("aria-label", "媒体范围");
    const all = localOnly ? "顶层和同源媒体" : "全部可达媒体";
    for (const [key, label] of [["all", all], ["filter", "跳过指定 iframe"], ["top", "仅顶层媒体"]]) {
      node(mode, "option", label).value = key;
    }
    const exclusions = node(media, "div");
    const excluded = node(node(exclusions, "label", "额外跳过的 iframe（每行一个域名或来源）"), "textarea");
    excluded.id = "scope-exclude";
    excluded.placeholder = "example.org\nhttps://media.example.com:8443";
    excluded.spellcheck = false;
    node(exclusions, "small", "还会跳过启动黑名单中的域名和完整来源。域名包含子域，来源精确到端口。不支持路径和通配符。无法确认来源时跳过。");
    const feedback = node(media, "div");
    feedback.id = "scope-feedback";
    feedback.setAttribute("role", "status");
    let savedScope;
    function showRules() {
      exclusions.hidden = mode.value !== "filter";
      feedback.textContent = "";
    }
    mode.onchange = showRules;
    excluded.oninput = () => {
      feedback.textContent = "";
    };
    function populateScope(scope) {
      mode.value = scope?.mode ?? "all";
      savedScope = scope ?? null;
      excluded.value = (scope?.exclude ?? []).join("\n");
      showRules();
    }
    populateScope(config.mediaScope);
    node(media, "small", localOnly ? "无代理版不向子页发送媒体请求。请确保已停用标准版并刷新页面。" : "只限制控制台的操作。网页仍可主动调用已注入的代理。");
    button(media, "保存媒体范围", async () => {
      const exclude = exclusions.hidden ? savedScope?.exclude ?? [] : excluded.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const next = { mode: mode.value, exclude };
      media.disabled = true;
      try {
        refresh(await store.mediaScope(next, savedScope));
        savedScope = next;
        if (exclusions.hidden) excluded.value = exclude.join("\n");
        scopeNotice.clear();
        feedback.textContent = "媒体范围已保存，页面下次加载时生效";
        feedback.dataset.state = "saved";
      } catch (error) {
        feedback.textContent = "";
        media.disabled = false;
        if (!scopeNotice.show(error)) {
          feedback.textContent = error.message;
          feedback.dataset.state = "error";
        }
      } finally {
        media.disabled = false;
      }
    });
    media.append(feedback);
    const scopeNotice = editNotice(media, node, "scope", async () => {
      const currentMode = mode.value, draft = excluded.value;
      const latest = await store.load();
      if (mode.value !== currentMode || draft !== excluded.value) throw new Error("媒体范围输入已变，请重试。");
      populateScope(latest.mediaScope);
      mode.focus();
      feedback.textContent = "已重新载入媒体范围";
      feedback.dataset.state = "saved";
    });
    showBackup(section, store, {
      node,
      button,
      refresh,
      status,
      localOnly,
      restored(config2) {
        populateBlacklist(config2.blacklist);
        scopeNotice.clear();
        populateScope(config2.mediaScope);
      }
    });
  }

  // src/ui/media.js
  var stateText = {
    ack: "已响应",
    rejected: "已拒绝",
    "no-agent": "未收到代理回复",
    timeout: "响应超时",
    unsupported: "不可用",
    navigating: "导航中",
    unauthenticated: "无法校验",
    stale: "目标已失效",
    excluded: "按规则跳过",
    unverified: "来源未确认",
    inaccessible: "无法直接访问，已跳过"
  };
  function duration(seconds) {
    if (!seconds) return "时长未知";
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }
  function mediaView(root, session, node) {
    const section = root.querySelector("#media");
    const targets = root.querySelector("#media-targets");
    const paths = root.querySelector("#media-paths");
    if (session.localOnly) paths.setAttribute("aria-label", "未处理的嵌入页");
    const clear = root.querySelector("#media-clear");
    const toggle = root.querySelector("#media-toggle");
    const scope = root.querySelector("#media-scope");
    const selected = /* @__PURE__ */ new Set();
    function expand(open) {
      targets.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "收起" : "展开";
    }
    toggle.onclick = () => expand(targets.hidden);
    function updateScope() {
      session.targets = selected.size ? [...selected] : void 0;
      clear.disabled = !selected.size;
      const range = {
        all: session.localOnly ? "顶层和同源媒体" : "全部媒体",
        filter: "过滤后可达的媒体",
        top: "顶层媒体"
      };
      scope.textContent = selected.size ? "仅调整已选 " + selected.size + " 项" : "未勾选，将调整" + range[session.mode];
    }
    clear.onclick = () => {
      for (const box of targets.querySelectorAll("input")) box.checked = false;
      selected.clear();
      updateScope();
    };
    function renderItems(items) {
      selected.clear();
      updateScope();
      expand(true);
      targets.replaceChildren();
      let frame, group;
      for (const item of items) {
        if (frame !== item.frame) {
          frame = item.frame;
          group = node(targets, "fieldset");
          group.dataset.frame = frame;
          node(group, "legend", frame ? "iframe " + frame : "顶层页面");
          if (item.hint === "blacklist-referrer") {
            node(group, "small", "该 iframe 的来源页命中黑名单，仅提示").className = "hint";
          }
        }
        const row = node(group, "label");
        const box = node(row, "input");
        box.type = "checkbox";
        box.dataset.kind = item.kind;
        box.onchange = () => {
          if (box.checked) selected.add(item);
          else selected.delete(item);
          updateScope();
        };
        node(row, "span", [
          item.kind === "video" ? "视频" : "音频",
          duration(item.durationSec),
          item.paused ? "已暂停" : "播放中"
        ].join(" · "));
      }
      if (!items.length) node(targets, "span", "未找到媒体，待页面加载后重试");
      targets.scrollTop = 0;
      root.querySelector("#media-selection").hidden = false;
    }
    return (result) => {
      if (result.type === "media:list") renderItems(result.items);
      paths.replaceChildren();
      for (const { frame, path, state, count, code, stale } of result.diagnostics) {
        const detail = [`iframe ${frame}`, path === "none" ? "未发送" : path, stateText[state]];
        if (count !== void 0) detail.push(count + " 项");
        if (stale) detail.push(stale + " 项已失效");
        if (code) detail.push(code);
        const row = node(paths, "div", detail.join(" · "));
        Object.assign(row.dataset, { frame, path, state });
        if (count !== void 0) row.dataset.count = count;
      }
      paths.hidden = !paths.childElementCount;
      section.hidden = paths.hidden && root.querySelector("#media-selection").hidden;
    };
  }

  // src/ui/panel.js
  function mountPanel(registry, store, session) {
    const claim = "domarchia-panel-mount";
    if (!document.dispatchEvent(new Event(claim, { cancelable: true }))) return;
    const host = document.body.appendChild(document.createElement("div"));
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
    :host{all:initial} *{box-sizing:border-box} [hidden]{display:none!important}
    button,input,select,dialog{font:15px system-ui;color:#162a30}button{cursor:pointer}
    #orb,#cancel{position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#135d59;color:white;border:0;padding:12px}
    #orb{border-radius:50%;width:54px;height:54px;touch-action:none}
    dialog{width:min(470px,95vw);max-height:85vh;border:1px solid #829997;border-radius:12px;padding:18px;background:#fff}
    dialog::backdrop{background:#10232266} header,.row,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}
    header strong,.row button:first-child{flex:1} button,input,select{padding:6px;border:1px solid #b8c9c6;border-radius:5px}
    header strong{display:flex;align-items:center;flex-wrap:wrap;gap:8px;letter-spacing:.03em}
    #edition{font:600 12px/1.7 system-ui;background:#e2f4ef;color:#135d59;border-radius:5px;padding:1px 7px}
    #edition[data-kind="noagent"]{background:#e9eefc;color:#26478c}
    #dual-warning{font:14px/1.6 system-ui;background:#fff3d8;color:#674507;padding:12px;border-radius:7px}
    dialog[data-conflict] > :not(header,#dual-warning){display:none!important}
    #orb[data-conflict]{background:#96420c;font-weight:bold}
    .row input{width:70px} #search{width:100%} #box{position:fixed;outline:2px solid #007969;pointer-events:none;z-index:2147483647}
    textarea,pre{display:block;width:100%;min-height:5em;white-space:pre-wrap;overflow-wrap:anywhere;font:14px monospace}
    pre{max-height:40vh;overflow:auto} #editor label{display:block;margin:8px 0} output{white-space:pre-wrap;overflow-wrap:anywhere}
    button{background:#f6f8f8} button:enabled:hover{background:#e4eeec;border-color:#648b85}
    button:focus-visible,input:focus-visible{outline:2px solid #007969;outline-offset:1px}
    .row label{display:flex;align-items:center;gap:5px;font:14px system-ui}
    #media-actions{display:flex;gap:8px;flex-wrap:wrap} #media-actions .row{flex:1 0 auto;margin:8px 0}
    #media-actions .rate{flex-grow:2} #media-actions .rate button{background:#135d59;color:white;border-color:#135d59}
    #media-actions .rate button:hover{background:#0b4744} #media-actions button{overflow-wrap:anywhere}
    #results output{background:#eaf5f1;color:#184c48;padding:7px 10px;border-radius:6px}
    #media-mode{display:block;color:#135d59;font:600 13px/1.5 system-ui;margin-top:6px}
    #editor fieldset{min-width:0;margin:12px 0;border:1px solid #b8c9c6;border-radius:6px;font:14px system-ui}
    #editor fieldset small{display:block;margin:6px 0;font:13px/1.5 system-ui;color:#425859}
    #editor fieldset select{width:100%}
    #scope-feedback:not(:empty){margin-top:6px;color:#135d59}
    #scope-feedback[data-state="error"]{color:#982b15}
    .edit-conflict{margin:10px 0;padding:12px;background:#fff3df;color:#66380a;border-left:3px solid #ac5618;
      border-radius:0 8px 8px 0;font:14px/1.55 system-ui;overflow-wrap:anywhere}
    .edit-conflict strong{display:block;margin-bottom:4px}
    .edit-conflict summary{color:#135d59;cursor:pointer;font-weight:600;margin-top:6px}
    .edit-conflict pre{margin:6px 0 0;min-height:0;max-height:24vh;background:white;color:#162a30;
      padding:8px;border-radius:4px;overscroll-behavior:contain;user-select:text}
    .edit-conflict button{margin-top:9px;color:#733808;background:#fff;border-color:#ccab82}
    .edit-conflict:focus-visible{outline:2px solid #ac5618;outline-offset:2px}
    #backup input[type=file]{max-width:100%}
    #backup button:last-child{background:#135d59;color:white;border-color:#135d59}
    #restore-preview{width:min(520px,95vw);padding:0;overflow:hidden}
    #restore-preview[open]{display:flex;flex-direction:column}
    #restore-preview header,#restore-preview footer{padding:13px 18px;margin:0;flex-shrink:0}
    #restore-preview header{border-bottom:1px solid #d2dedb}
    #restore-preview article{padding:16px 18px;overflow:auto;overscroll-behavior:contain;font:14px/1.55 system-ui}
    #restore-preview footer{border-top:1px solid #d2dedb}
    #restore-cancel{margin-right:auto}
    #restore-apply{background:#923817;border-color:#923817;color:white}
    #restore-apply:hover{background:#70270e}
    #restore-preview details,#restore-preview p{margin:10px 0}
    #restore-preview summary{cursor:pointer;font-weight:600;color:#135d59}
    #restore-preview details div{padding:5px 8px;overflow-wrap:anywhere;border-bottom:1px solid #e2eeec}
    #restore-preview code{font-size:12px;color:#425859}
    #restore-preview details small{display:block;color:#69401e}
    #restore-notice{background:#fff4de;color:#693d09;border-radius:7px;padding:10px 12px}
    #restore-notice[data-same]{background:#eaf5f1;color:#184c48}
    .site-warning{margin:10px 0;padding:10px 12px;background:#fff0e9;border-left:3px solid #973715;
      font:14px/1.55 system-ui;color:#70270e;overflow-wrap:anywhere}
    .site-warning label,#editor .site-warning label{display:flex;align-items:center;gap:6px;margin:8px 0 0}
    .site-warning input{width:17px;height:17px;accent-color:#923817}
    #restore-apply:disabled,#save-blacklist:disabled{background:#e4e9e8;color:#465958;border-color:#c2cecc;cursor:not-allowed}
    #media{font:14px/1.5 system-ui;color:#162a30;border-bottom:1px solid #d2dedb;padding:0 0 8px}
    #media-scope{font-weight:600;flex:1} #media header button{padding:4px 8px;font-size:13px}
    #media-clear:disabled{opacity:.58;cursor:default}
    #media-targets,#media-paths{max-height:30vh;overflow:auto;overscroll-behavior:contain}
    #media-targets{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,186px),1fr));gap:6px}
    #media fieldset{min-width:0;margin:0;padding:4px 6px;border:1px solid #b8c9c6;border-radius:6px}
    #media legend{color:#135d59;font-weight:600} #media label{display:flex;align-items:center;gap:6px;cursor:pointer;padding:4px}
    #media input{accent-color:#135d59;width:16px;height:16px} #media label:has(:checked){background:#e2f4ef}
    #media .hint{display:block;background:#fff1ca;color:#744200;padding:3px 6px;border-radius:4px}
    #media-paths{margin-top:6px;max-height:12vh;font-size:13px;color:#425859} #media-paths div:not([data-state="ack"]){color:#914813}
    output{display:block;font:14px/1.5 system-ui;color:#162a30}
  </style><button id="orb" aria-label="打开 DOMARCHIA">域</button><div hidden id="box"></div>
  <button hidden id="cancel">取消选取</button><dialog aria-label="DOMARCHIA"><header><strong>DOMARCHIA <span id="edition"></span></strong>
  <button id="close">关闭</button></header>
  <div id="dual-warning" role="alert" hidden>检测到重复启动，面板已暂停。标准版仍可能在子页运行代理。请在脚本管理器中只启用一个版本，然后刷新页面。</div>
  <input id="search" aria-label="搜索命令" placeholder="搜索命令">
  <div id="results"><span id="media-mode" hidden></span><div id="media-actions"></div>
  <section id="media" hidden aria-label="媒体控制">
    <div id="media-selection" hidden><header><span id="media-scope" aria-live="polite"></span>
      <button id="media-clear">清空选择</button>
      <button id="media-toggle" aria-controls="media-targets" aria-expanded="true">收起</button></header>
      <div id="media-targets"></div></div>
    <div id="media-paths" aria-label="最近一次跨源请求"></div>
  </section><div id="commands"></div></div>
  <footer><button id="pick">选取元素</button><button id="manage">管理按钮</button>
  <button id="terminal">命令行</button><button id="settings">配置</button></footer>
  <section id="editor" hidden></section><output role="status"></output></dialog>
  <template><dialog id="confirm" aria-label="危险操作确认"><strong>⚠ 危险操作</strong><p></p>
  <pre tabindex="0" dir="ltr"></pre><button id="deny" autofocus>取消</button><button id="allow">仅执行这一次</button></dialog></template>`;
    const q = (selector) => root.querySelector(selector);
    const dialog = q("dialog"), orb = q("#orb"), editor = q("#editor"), search = q("#search");
    const edition = session.localOnly ? "无代理版" : "标准版";
    q("#edition").textContent = edition;
    q("#edition").dataset.kind = session.localOnly ? "noagent" : "standard";
    orb.setAttribute("aria-label", "打开 DOMARCHIA " + edition);
    dialog.setAttribute("aria-label", "DOMARCHIA " + edition);
    document.addEventListener(claim, (event) => {
      if (!host.isConnected) return;
      event.preventDefault();
      q("#confirm")?.close();
      q("#restore-preview")?.close();
      q("#dual-warning").hidden = false;
      dialog.dataset.conflict = "true";
      orb.dataset.conflict = "true";
      orb.textContent = "!";
      orb.setAttribute("aria-label", "DOMARCHIA 重复启动，请只启用一个版本");
      if (dialog.open) q("#close").focus();
    });
    function status(text, media = false) {
      const output = q("output");
      if (media) q("#media-actions").after(output);
      else dialog.append(output);
      output.textContent = String(text ?? "已执行");
    }
    function confirmRun({ name, world, source }) {
      if (q("#confirm")) return false;
      const box = q("template").content.firstElementChild.cloneNode(true);
      root.append(box);
      box.querySelector("p").textContent = name + " · 执行域 " + world + (source === void 0 ? "" : "。以下用户代码可能访问页面数据或发起网络请求。");
      const code = box.querySelector("pre");
      code.hidden = source === void 0;
      code.textContent = source ?? "";
      box.showModal();
      q("#deny").focus();
      return new Promise((resolve) => {
        function finish(approved) {
          if (box.open) box.close();
          box.remove();
          resolve(approved);
        }
        q("#allow").onclick = (event) => {
          if (event.isTrusted) finish(true);
        };
        q("#deny").onclick = () => finish(false);
        box.addEventListener("close", () => finish(false), { once: true });
      });
    }
    const renderMedia = mediaView(root, session, node);
    if (session.localOnly || session.mode !== "all") {
      q("#media-mode").hidden = false;
      q("#media-mode").textContent = session.mode === "top" ? "当前仅调整顶层媒体" : [session.localOnly && "仅调整顶层和同源媒体", session.mode === "filter" && "已启用 iframe 排除规则"].filter(Boolean).join(" · ");
    }
    let runTicket = 0;
    async function run(request, args) {
      if (dialog.dataset.conflict || !dialog.open || q("#confirm") || q("#restore-preview")) return;
      const command = registry.get(request);
      const id = command?.actionId ?? command?.id;
      const media = id === "media:list" || id === "media:rate";
      const area = q("#media");
      if (media && area.inert) return;
      const ticket = ++runTicket;
      const active = () => ticket === runTicket && host.isConnected && dialog.open && !dialog.dataset.conflict && !q("#restore-preview");
      if (media) {
        area.inert = true;
        status("正在检查媒体…", true);
      } else status(command ? "正在核对命令…" : "");
      try {
        const result = await runSelection(request, registry, args, {
          host,
          context: session,
          confirm: confirmRun,
          registry: store.registry,
          refresh,
          active
        });
        if (!active()) return;
        if (media && result?.type === id) {
          renderMedia(result);
          status(result.message, true);
        } else status(result);
      } catch (error) {
        if (active()) throw error;
      } finally {
        if (media) area.inert = false;
      }
    }
    function node(parent, tag, text) {
      const item = parent.appendChild(document.createElement(tag));
      if (text !== void 0) item.textContent = text;
      return item;
    }
    function button(parent, name, click) {
      const b = node(parent, "button", name);
      b.onclick = async () => {
        try {
          await click();
        } catch (error) {
          status(error?.message ?? String(error));
        }
      };
      return b;
    }
    function parameterInputs(parent, action, args = {}) {
      const inputs = Object.entries(action.parameters ?? {}).map(([key, rule]) => {
        const label = node(parent, "label", rule.label);
        const input = node(label, "input");
        input.type = typeof rule.default === "number" ? "number" : "color";
        input.step = "any";
        input.value = args[key] ?? rule.default;
        return [key, rule, input];
      });
      return () => Object.fromEntries(inputs.map(([key, rule, input]) => {
        const value = input.type === "number" ? input.valueAsNumber : input.value;
        if (!rule.validate(value)) throw new Error(rule.label + "参数无效");
        return [key, value];
      }));
    }
    function matches(text, query) {
      let index = 0;
      for (const character of text.toLowerCase()) if (character === query[index]) index++;
      return index === query.length;
    }
    function render() {
      const results = q("#commands"), media = q("#media-actions");
      results.replaceChildren();
      media.replaceChildren();
      for (const command of registry.values()) {
        if (!command.enabled) continue;
        const action = command.kind === "action" ? registry.get(command.actionId) : command;
        const name = command.name || action.name || command.id;
        if (!matches(name + " " + command.id, search.value.trim().toLowerCase())) continue;
        const primary = command.id === "media:rate" || command.id === "media:list";
        const row = node(primary ? media : results, "div");
        row.className = command.id === "media:rate" ? "row rate" : "row";
        button(row, (command.danger ? "⚠ " : "") + name, () => run(command.id, values()));
        const values = parameterInputs(row, action, command.args);
      }
    }
    function refresh(updated) {
      registry = updated;
      render();
    }
    async function reloadCommands() {
      const anchor = editor.firstElementChild;
      editor.inert = true;
      try {
        const latest = await store.registry();
        if (!anchor.isConnected) return;
        refresh(latest);
        manage();
        status("");
      } finally {
        editor.inert = false;
      }
    }
    async function change(record, previous, operation = "edit") {
      if (editor.inert) return;
      const anchor = editor.firstElementChild;
      editor.inert = true;
      try {
        refresh(await store.save(record, operation === "delete", previous ?? null));
        if (anchor.isConnected) {
          manage();
          status(operation === "delete" ? "按钮已删除" : "按钮已保存");
        }
      } catch (error) {
        if (!anchor.isConnected) return;
        editor.inert = false;
        status("");
        editor.querySelector("#conflict-command")?.remove();
        const notice = editNotice(editor, node, "command", reloadCommands);
        if (!notice.show(error, operation === "edit")) throw error;
      } finally {
        editor.inert = false;
      }
    }
    const newId = () => "user:" + crypto.getRandomValues(new Uint32Array(4)).join("-");
    function editScript(command) {
      editor.replaceChildren();
      const name = node(node(editor, "label", "脚本名称"), "input");
      name.value = command?.name ?? "";
      const world = chooseWorld(editor, node, command?.world);
      const source = node(node(editor, "label", "JavaScript 源码"), "textarea");
      source.value = command?.source ?? "";
      source.spellcheck = false;
      button(editor, "保存脚本", () => {
        if (!name.value.trim()) throw new Error("请输入脚本名称");
        return change({
          id: command?.id ?? newId(),
          kind: "script",
          name: name.value.trim(),
          source: source.value,
          world: world.value
        }, command);
      });
    }
    function edit(command, action) {
      editor.replaceChildren();
      const label = node(editor, "label", "按钮名称");
      const input = node(label, "input");
      input.value = command?.name || action.name;
      const values = parameterInputs(editor, command?.builtIn ? {} : action, command?.args);
      button(editor, "保存按钮", async () => {
        const name = input.value.trim();
        if (!name) throw new Error("请输入按钮名称");
        const id = command?.id || newId();
        await change(command?.builtIn ? { id, kind: "builtin", name, enabled: command.enabled } : { id, kind: "action", actionId: action.id, args: values(), name, enabled: command?.enabled ?? true }, command);
      });
    }
    function manage() {
      editor.replaceChildren();
      const choices = node(editor, "select");
      choices.setAttribute("aria-label", "新按钮的动作");
      for (const cmd of registry.values()) {
        if (cmd.builtIn && cmd.allowReference) node(choices, "option", cmd.name).value = cmd.id;
      }
      button(editor, "新增按钮", () => edit(null, registry.get(choices.value)));
      button(editor, "新增高级 JS", () => editScript());
      for (const cmd of registry.values()) {
        const action = cmd.kind === "action" ? registry.get(cmd.actionId) : cmd;
        const row = node(editor, "div");
        row.className = "row";
        row.dataset.command = cmd.id;
        button(row, "编辑 " + (cmd.name || action.name || cmd.id), () => cmd.kind === "script" ? editScript(cmd) : edit(cmd, action));
        if (cmd.builtIn) button(row, cmd.enabled ? "隐藏" : "显示", () => change({ id: cmd.id, kind: "builtin", name: cmd.name, enabled: !cmd.enabled }, cmd, "toggle"));
        else button(row, "删除", () => change(cmd, cmd, "delete"));
      }
    }
    function open() {
      render();
      dialog.showModal();
      (dialog.dataset.conflict ? q("#close") : search).focus();
    }
    let start2, dragged;
    orb.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const rect = orb.getBoundingClientRect();
      start2 = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top };
      dragged = false;
      orb.setPointerCapture(e.pointerId);
    };
    orb.onpointermove = (e) => {
      if (!start2 || !e.isPrimary) return;
      const dx = e.clientX - start2.x, dy = e.clientY - start2.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;
      orb.style.left = Math.max(0, Math.min(innerWidth - orb.offsetWidth, start2.left + dx)) + "px";
      orb.style.top = Math.max(0, Math.min(innerHeight - orb.offsetHeight, start2.top + dy)) + "px";
    };
    orb.onlostpointercapture = () => {
      start2 = null;
    };
    orb.onclick = (e) => {
      if (!dragged || !e.detail) open();
    };
    q("#close").onclick = () => dialog.close();
    dialog.addEventListener("close", () => {
      runTicket++;
      q("#confirm")?.close();
      q("#restore-preview")?.close();
    });
    search.oninput = render;
    function view(name, populate) {
      editor.hidden = editor.dataset.view === name && !editor.hidden;
      editor.dataset.view = name;
      if (!editor.hidden) populate();
    }
    q("#manage").onclick = () => view("manage", () => {
      editor.replaceChildren();
      const loading = node(editor, "small", "正在读取按钮…");
      reloadCommands().catch((error) => {
        loading.textContent = error.message;
      });
    });
    q("#settings").onclick = () => view("settings", () => showSettings(editor, store, { node, button, refresh, status, localOnly: session.localOnly }).catch((error) => status(error.message)));
    q("#terminal").onclick = () => view("terminal", () => {
      editor.replaceChildren();
      const input = node(node(editor, "label", "命令 ID 或 eval: JavaScript"), "textarea");
      input.placeholder = "media:rate";
      const world = chooseWorld(editor, node);
      button(editor, "运行命令", () => run(parseLine(input.value, world.value)));
      input.focus();
    });
    q("#pick").onclick = () => {
      dialog.close();
      orb.hidden = true;
      pick(host, q("#box"), q("#cancel"), () => {
        orb.hidden = false;
        open();
      });
    };
    document.addEventListener("fullscreenchange", () => {
      const full = document.fullscreenElement;
      const parent = full && !full.matches("video,iframe") ? full : document.body;
      if (parent.contains(host) && (full || host.parentNode === parent)) return;
      const reopen = dialog.open;
      q("#confirm")?.close();
      q("#restore-preview")?.close();
      if (reopen) dialog.close();
      parent.append(host);
      if (reopen) open();
    });
  }

  // src/start-top.js
  async function startTop(createSession, definitions2 = definitions) {
    const store = configStore(definitions2);
    const config = await store.load();
    const registry = createRegistry(definitions2, config);
    if (isBlocked(location.href, config.blacklist)) return;
    mountPanel(registry, store, createSession(config.blacklist, window, config.mediaScope));
    return registry;
  }

  // src/core/frame-agent.js
  function startFrameAgent(win) {
    if (typeof win.addEventListener !== "function" || typeof win.postMessage !== "function") return;
    const index = createMediaIndex();
    let lastList;
    win.addEventListener("message", (event) => {
      if (event.isTrusted === false || event.source !== win.top) return;
      const data = event.data;
      const verdict = validateRequest(data);
      if (!verdict) return;
      const port = event.ports?.[0];
      if (!port && (!event.origin || event.origin === "null")) return;
      const list = data.type === "media:list";
      const reply = { ns: "domarchia", v: 1, type: data.type + ":result", nonce: data.nonce };
      function fail(code) {
        Object.assign(reply, { ok: false, code }, list ? { items: [], referrerOrigin: "" } : { count: 0 });
      }
      try {
        if (verdict !== "ok") {
          fail(verdict);
        } else if (list) {
          const { local } = index.scan(win.document);
          const items = index.list(local).slice(0, 1e3).map(({ frame, ...item }) => item);
          let referrerOrigin = "";
          try {
            referrerOrigin = httpOrigin(win.document.referrer);
          } catch {
          }
          lastList = data.nonce;
          Object.assign(reply, { ok: true, items, referrerOrigin });
        } else if (data.listNonce && data.listNonce !== lastList) {
          fail("stale");
        } else {
          const { local } = index.scan(win.document);
          Object.assign(reply, { ok: true }, index.apply(local, data.rate, data.targets));
        }
      } catch {
        fail("internal");
      }
      try {
        if (port) port.postMessage(reply);
        else event.source.postMessage(reply, event.origin);
      } catch {
      } finally {
        port?.close?.();
      }
    });
  }

  // src/core/frame-collect.js
  async function exchange(source, send2, timeoutMs, schedule) {
    if (source.state) return { source, path: "none", state: source.state };
    let channel, timer;
    try {
      const reply = await new Promise((resolve) => {
        channel = send2(source, resolve);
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
  var categories = {
    "no-agent": "noAgents",
    timeout: "timeouts",
    navigating: "navigating",
    unsupported: "unsupported",
    rejected: "rejected",
    unauthenticated: "unauthenticated",
    excluded: "excluded",
    unverified: "unverified"
  };
  async function aggregate(sources, send2, timeoutMs, schedule, list) {
    const result = { rejected: [], noAgents: [], timeouts: [], unsupported: [], navigating: [] };
    Object.assign(result, list ? { items: [] } : { acked: [], mediaCount: 0, stale: 0 });
    if (!sources.length) return result;
    const rows = await Promise.all([...new Set(sources)].map((source) => exchange(source, send2, timeoutMs, schedule)));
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
      } else if (!validCounts(reply) || source.targets && reply.count + reply.stale > source.targets.length) {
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
  function collect(sources, send2, timeoutMs = 800, schedule = setTimeout) {
    return aggregate(sources, send2, timeoutMs, schedule, false);
  }
  function collectList(sources, send2, timeoutMs = 800, schedule = setTimeout) {
    return aggregate(sources, send2, timeoutMs, schedule, true);
  }

  // src/core/frames.js
  function nextNonce() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  function verifiedSource() {
    if (typeof GM_info === "undefined") return false;
    const versions = { Tampermonkey: "5.5.0", Violentmonkey: "2.50.0", ScriptCat: "1.5.2" };
    return typeof GM_info.version === "string" && versions[GM_info.scriptHandler] === GM_info.version;
  }
  function send(win, frame, request, receive, allowSource = verifiedSource, targetOrigin = "*") {
    if (!frame || win.location.origin === "null") return;
    function accept(event) {
      const reply = parseReply(event.data, request);
      if (reply) receive(reply);
    }
    let channel;
    try {
      channel = new MessageChannel();
      channel.port1.onmessage = accept;
      frame.postMessage(request, targetOrigin, [channel.port2]);
      return { path: "port", cancel: () => channel.port1.close() };
    } catch {
      channel?.port1.close();
      channel?.port2.close();
      if (!allowSource()) return;
    }
    function onMessage(event) {
      if (event.source === frame && event.isTrusted !== false && (targetOrigin === "*" || event.origin === targetOrigin)) accept(event);
    }
    const cancel = () => win.removeEventListener("message", onMessage);
    win.addEventListener("message", onMessage);
    try {
      frame.postMessage(request, targetOrigin);
      return { path: "source", cancel };
    } catch {
      cancel();
    }
  }
  function referrerHints(patterns) {
    const origins = /* @__PURE__ */ new Set();
    for (const pattern of patterns) {
      const origin = httpOrigin(pattern);
      if (origin && (pattern === origin || pattern === origin + "/")) origins.add(origin);
    }
    return (origin) => origins.has(origin) ? "blacklist-referrer" : void 0;
  }
  function describe2(message, rows, stale = 0) {
    if (stale) message += "；" + stale + " 个目标已失效，请刷新媒体列表";
    if (!rows?.length) return message;
    const count = (state) => rows.filter((row) => row.state === state).length;
    if (count("excluded")) message += `；按规则跳过 ${count("excluded")} 个 iframe`;
    if (count("unverified")) message += `；${count("unverified")} 个 iframe 来源未确认`;
    rows = rows.filter((row) => row.state !== "excluded" && row.state !== "unverified");
    if (!rows.length) return message;
    const paths = (path) => rows.filter((row) => row.path === path).length;
    const ok = count("ack"), errors = count("rejected") + count("stale");
    message += `；跨源 frame ${ok + errors} 个已响应（${ok} 成功 / ${errors} 错误），${count("timeout") + count("no-agent")} 个未响应，${count("unauthenticated")} 个无法校验`;
    if (count("navigating")) message += `，${count("navigating")} 个导航中`;
    return message + `；路径：端口 ${paths("port")} / 回退 ${paths("source")} / 不可用 ${paths("none")}`;
  }
  function contact(child, frame, policy) {
    let win;
    try {
      win = child.contentWindow;
    } catch {
    }
    const source = { frame, win, state: win ? void 0 : "unsupported" };
    if (win && policy.mode === "filter") {
      const opaque = child.hasAttribute?.("sandbox") && !child.sandbox.contains("allow-same-origin");
      const origin = opaque ? "" : httpOrigin(child.src);
      if (!origin) source.state = "unverified";
      else if (policy.excludes(origin)) source.state = "excluded";
      else source.targetOrigin = origin;
    }
    return source;
  }
  function createTopSession(blacklist, win = window, scope) {
    const policy = mediaPolicy(blacklist, scope);
    const index = createMediaIndex(policy, contact);
    const listedOrigins = /* @__PURE__ */ new WeakMap();
    const hint = referrerHints(blacklist);
    const session = {
      frames: { list, rate },
      targets: void 0,
      nextNonce,
      collect,
      collectList,
      mode: policy.mode,
      send: (frame, packet, receive, targetOrigin) => send(win, frame, packet, receive, verifiedSource, targetOrigin)
    };
    function request(type, rate2) {
      return (source, receive) => {
        const nonce = session.nextNonce();
        const packet = { ns: "domarchia", v: 1, type, nonce };
        if (type === "media:list") source.listNonce = nonce;
        else {
          packet.rate = rate2;
          if (source.targets) {
            packet.targets = source.targets;
            packet.listNonce = source.listNonce;
          }
        }
        return session.send(source.win, packet, receive, source.targetOrigin);
      };
    }
    async function list() {
      const { local, remote } = index.scan(win.document);
      const items = index.list(local);
      const replies = await session.collectList(remote, request("media:list"));
      for (const { source, referrerOrigin, ...item } of replies.items) {
        const entry = { ...item, frame: source.frame, listNonce: source.listNonce, hint: hint(referrerOrigin) };
        if (source.targetOrigin) listedOrigins.set(entry, source.targetOrigin);
        items.push(entry);
      }
      items.sort((a, b) => a.frame - b.frame);
      const message = describe2("找到 " + items.length + " 个媒体元素", replies.diagnostics);
      return { type: "media:list", items, message, diagnostics: replies.diagnostics ?? [] };
    }
    async function rate(value, targets) {
      if (!validRate(value)) throw new Error("倍速参数无效");
      const { local, remote } = index.scan(win.document);
      const groups = /* @__PURE__ */ new Map();
      for (const item of targets ?? []) {
        if (!groups.has(item.frame)) groups.set(item.frame, []);
        groups.get(item.frame).push(item);
      }
      const contacts = [];
      for (const source of remote) {
        if (targets) {
          const selected = groups.get(source.frame);
          if (!selected?.[0].listNonce || source.state) continue;
          if (source.targetOrigin && selected.some((item) => listedOrigins.get(item) !== source.targetOrigin)) continue;
          if (selected.length > 100) throw new Error("每个跨源 iframe 最多选择 100 项");
          source.targets = selected.map((item) => item.id);
          source.listNonce = selected[0].listNonce;
          groups.delete(source.frame);
        }
        contacts.push(source);
      }
      let count = 0, stale = 0;
      for (const group of local) {
        const selected = groups.get(group.frame);
        if (targets && (!selected || selected[0].listNonce)) continue;
        const changes = index.apply([group], value, selected?.map((item) => item.id));
        count += changes.count;
        stale += changes.stale;
        groups.delete(group.frame);
      }
      for (const missing of groups.values()) stale += missing.length;
      const replies = await session.collect(contacts, request("media:rate", value));
      count += replies.mediaCount;
      stale += replies.stale;
      const message = describe2("已调整 " + count + " 个媒体元素", replies.diagnostics, stale);
      return { type: "media:rate", message, count, stale, diagnostics: replies.diagnostics ?? [] };
    }
    return session;
  }

  // src/main.js
  async function start(definitions2) {
    if (window.top !== window.self) return startFrameAgent(window);
    return startTop(createTopSession, definitions2);
  }
  start().catch((error) => console.error("DOMARCHIA 启动失败", error));
})();

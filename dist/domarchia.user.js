// ==UserScript==
// @name         DOMARCHIA
// @namespace    DOMARCHIA
// @version      0.7.0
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
    function finish(selected = false) {
      events.abort();
      cursor.remove();
      cancel.hidden = box.hidden = true;
      done(selected);
    }
    cancel.addEventListener("click", () => finish(), options);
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
        finish(true);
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

  // src/ui/labels.js
  function isolate(value) {
    return value.replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "�");
  }
  function riskMessage(id, source) {
    if (source !== void 0) return "这段代码可能读取页面数据或发起网络请求。请先核对源码。";
    if (id === "dom:revealPassword") return "将明文显示当前页面的密码。请确认周围无人旁观。";
    return "请核对本次要运行的动作。";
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
    const blacklist = node(section, "label", "启动黑名单");
    node(blacklist, "small", "每行一个域名或 URL 通配符");
    const patterns = node(blacklist, "textarea");
    patterns.spellcheck = false;
    patterns.dir = "ltr";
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
    const paths2 = root.querySelector("#media-paths");
    if (session.localOnly) paths2.setAttribute("aria-label", "未处理的嵌入页");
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
      paths2.replaceChildren();
      for (const { frame, path, state, count, code, stale } of result.diagnostics) {
        const detail = [`iframe ${frame}`, path === "none" ? "未发送" : path, stateText[state]];
        if (count !== void 0) detail.push(count + " 项");
        if (stale) detail.push(stale + " 项已失效");
        if (code) detail.push(code);
        const row = node(paths2, "div", detail.join(" · "));
        Object.assign(row.dataset, { frame, path, state });
        if (count !== void 0) row.dataset.count = count;
      }
      paths2.hidden = !paths2.childElementCount;
      section.hidden = paths2.hidden && root.querySelector("#media-selection").hidden;
    };
  }

  // src/ui/marks.js
  var paths = {
    close: "M6 6l12 12M18 6 6 18",
    search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15 15l5 5",
    pick: "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M4 15v4a1 1 0 0 0 1 1h4M10 10l11 4-5 2-2 5Z",
    manage: "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
    terminal: "M4 6l6 6-6 6m8 0h8",
    settings: "M10 3h4l.6 2.3 2.3 1.3 2.3-.6 2 3.5-1.7 1.7v2.1l1.7 1.7-2 3.5-2.3-.6-2.3 1.3L14 21h-4l-.6-1.8-2.3-1.3-2.3.6-2-3.5 1.7-1.7v-2.1L2.8 9.5l2-3.5 2.3.6 2.3-1.3ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
    "media:rate": "M3.6 18a9.4 9.4 0 1 1 16.8 0M12 14l5-5M6 13h.5M8 8.5l.3.4M12 7v.5M13.4 14a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 1 1 2.8 0Z",
    "media:list": "M4 5h16M4 11h8M4 17h6m5-6 6 4-6 4Z",
    "dom:revealPassword": "M2 12S5.5 5 12 5s10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
    "dom:outline": "M3 3h4v4H3Zm14 0h4v4h-4ZM3 17h4v4H3Zm14 0h4v4h-4ZM7 5h10M5 7v10m14-10v10M7 19h10",
    "clipboard:copySelection": "M9 4h6v4H9Zm0 2H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-3M9 12h6m-6 4h4",
    "clipboard:copyHTML": "M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
    script: "M8 3q-3 0-3 3v3q0 3-3 3 3 0 3 3v3q0 3 3 3m8-18q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3M10 12h.1m4 0h.1",
    action: "M12 3l9 9-9 9-9-9ZM9 12h6m-3-3v6",
    warning: "M12 3 2 20h20ZM12 9v5m0 3v.1"
  };
  function glyph(name) {
    return `<svg class="glyph" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">
    <path d="${paths[name] ?? paths.action}"/></svg>`;
  }
  function markCommand(button, command) {
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("class", "glyph");
    icon.setAttribute("aria-hidden", "true");
    path.setAttribute("d", paths[command.actionId ?? command.id] ?? paths[command.kind] ?? paths.action);
    icon.append(path);
    button.prepend(icon);
  }
  var crest = `<svg class="crest" width="42" height="46" viewBox="0 0 48 52" aria-hidden="true"
  fill="none" stroke="currentColor" stroke-width="1.5">
  <path d="M5 42V23a19 19 0 0 1 38 0v19M9 42V23a15 15 0 0 1 30 0v19M14 42V25a10 10 0 0 1 20 0v17"/>
  <path d="M2 45h44M6 49h36M3 23h13m16 0h13M3 27h13m16 0h13M3 41h13m16 0h13M24 0v11"/>
  <path d="M24 20 26 26 31 28 26 30 24 36 22 30 17 28 22 26Z" stroke="none" fill="currentColor"/>
  <path d="M24 35v9m-4-3v-3m8 3v-3" stroke-width="1"/>
</svg>`;
  var arch = `<path d="M0 96V49a19 19 0 0 1 38 0v47M3 96V49a16 16 0 0 1 32 0v47M6 96V49a13 13 0 0 1 26 0v47M0 48h7m24 0h7M0 51h7m24 0h7M19 26v9M5 35l5 5m23-5-5 5"/>`;
  var arcade = `<svg class="arcade" viewBox="0 0 320 96" aria-hidden="true"
  stroke="currentColor" stroke-width=".85" fill="none">
  <g opacity=".4">
    <circle cx="171" cy="80" r="74"/><circle cx="171" cy="80" r="68"/>
    <path d="M0 80h320M68 49h200M171 0v94M94 8l154 88M248 8 94 96M18 90h290M50 27h225" stroke-dasharray="2 4"/>
  </g>
  <g opacity=".9">
    <path d="M117 96V44L171 12l54 32v52M114 44h114M127 44l44-26 44 26M117 48h108"/>
    <path d="M139 96V81a32 32 0 0 1 64 0v15m-59 0V81a27 27 0 0 1 54 0v15M131 48v48m80-48v48M136 81h11m48 0h11M136 84h11m48 0h11"/>
    <path d="M171 22l2.2 6.8L180 31l-6.8 2.2L171 40l-2.2-6.8L162 31l6.8-2.2Z" fill="currentColor"/>
  </g>
  <g opacity=".68">
    ${[3, 41, 79, 225, 263].map((x) => `<g transform="translate(${x} 25)">${arch}</g>`).join("")}
    <path d="M0 51h117m108 0h95M0 54h117m108 0h95M113 44h9v52m98 0V44h9"/>
  </g>
</svg>`;

  // src/ui/rate-control.js
  function adjacentRate(value, direction, validate) {
    if (!Number.isFinite(value)) return null;
    const step = direction < 0 ? Math.ceil(value * 4) - 1 : Math.floor(value * 4) + 1;
    return validate(step / 4) ? step / 4 : null;
  }
  function rateControl(row, label, input, validate, button) {
    const control = document.createElement("div");
    control.className = "rate-control";
    row.append(control);
    input.setAttribute("aria-label", "倍速");
    input.setAttribute("aria-describedby", "rate-hint");
    label.replaceChildren(input, "×");
    function step(direction, name, symbol) {
      const target = button(control, symbol, () => {
        const next = adjacentRate(input.valueAsNumber, direction, validate);
        if (next !== null) input.value = next;
        sync();
      });
      target.setAttribute("aria-label", name);
      target.title = name;
      return target;
    }
    const lower = step(-1, "降低倍速", "−");
    control.append(label);
    const higher = step(1, "提高倍速", "+");
    function sync() {
      lower.disabled = adjacentRate(input.valueAsNumber, -1, validate) === null;
      higher.disabled = adjacentRate(input.valueAsNumber, 1, validate) === null;
    }
    input.oninput = sync;
    sync();
  }

  // src/ui/styles.js
  var styles = `
:host{
  all:initial;direction:ltr;color-scheme:dark;
  --ink:#10171e;--panel:#141e27;--elev:#1b2933;--well:#0c131a;--edge:#31404a;
  --text:#f2f2ea;--muted:#adbcc4;--gold:#eac790;--brass:#b49b71;--mint:#94dbbe;
  --alert:#ffb291;--mono:Consolas,"SFMono-Regular",monospace;
  font:14px/1.55 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;
  color:var(--text);text-align:left;letter-spacing:normal
}
*,*::before,*::after{box-sizing:border-box}
*{scrollbar-width:thin;scrollbar-color:#55626a transparent;scroll-margin:10px}
[hidden]{display:none!important}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
svg{flex:none;display:block;pointer-events:none}
.glyph{width:18px;height:18px;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;fill:none}
dialog,button,input,textarea,select{font:inherit;color:inherit}
button,input,textarea,select{max-width:100%;min-width:0;border:1px solid var(--edge);border-radius:8px}
button{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  background:var(--elev);padding:8px 13px;min-height:37px;line-height:1.4;
  overflow-wrap:anywhere;cursor:pointer;font-weight:500;user-select:none;
  transition:background-color .13s,border-color .13s,color .13s,box-shadow .13s
}
button:enabled:hover{background-color:#283945;border-color:#5b707b;color:white}
button:enabled:active{box-shadow:inset 0 0 0 20px #0002}
button:disabled{opacity:.5;cursor:not-allowed}
button.icon{width:32px;min-height:32px;height:32px;flex:none;padding:0;background:none;border-color:transparent;color:var(--muted)}
:is(button,input,select,textarea,summary,pre,[tabindex]):focus-visible{outline:2px solid var(--gold);outline-offset:2px}
input,textarea,select{background:var(--well);padding:7px 10px}
input::placeholder,textarea::placeholder{color:#899ba8;opacity:1}
select,summary{cursor:pointer}
input[type=color]{width:34px;height:30px;padding:3px;cursor:pointer;border-radius:6px}
input[type=color]::-webkit-color-swatch-wrapper{padding:0}
input[type=color]::-webkit-color-swatch{border:0;border-radius:3px}
input[type=checkbox]{width:16px;height:16px;flex:none;margin:0;accent-color:var(--gold);cursor:pointer}
small{font-size:13px;color:var(--muted)}
strong{font-weight:600}
p{margin:0}
::selection{background:#795b36;color:#fff}
#box{position:fixed;z-index:2147483647;outline:2px solid #f3bd6b;box-shadow:0 0 0 3px #151b22;pointer-events:none}
#orb,#cancel{
  position:fixed;bottom:20px;right:20px;z-index:2147483647;
  background:#12202a;color:var(--gold);border-color:#a9916b;
  box-shadow:0 6px 19px #0004,0 1px 4px #0005
}
#orb{
  border-radius:50%;width:56px;height:56px;touch-action:none;cursor:grab;
  background:radial-gradient(circle at 50% 25%,#283d48,#101922 77%);
  padding:4px 0 0;font:600 19px/1 "STSong",SimSun,serif
}
#orb svg{position:absolute;inset:0;width:100%;height:100%;stroke-width:1.1}
#orb:hover,#cancel:hover{color:#fff2cf;border-color:#ffe4b3;box-shadow:0 6px 20px #0006,0 0 0 3px #efcc943d}
#orb:active{cursor:grabbing}
#orb[data-conflict]{background:#862f21;color:#fff5e7;padding:0;font:700 26px system-ui}
dialog{
  width:min(548px,95vw);max-width:calc(100vw - 16px);max-height:min(810px,94vh);
  background:var(--ink);padding:0;border-radius:18px;border:1px solid #52606a;
  overflow:hidden;box-shadow:0 30px 90px #03081180,0 5px 20px #02050b52
}
dialog[open]{display:flex;flex-direction:column}
dialog::backdrop{background:rgba(6,11,18,.54)}
header,footer,nav{display:flex;align-items:center;flex:none;gap:10px}
#masthead{
  isolation:isolate;position:relative;min-height:83px;padding:14px 20px 14px 23px;
  overflow:hidden;border-bottom:1px solid #cdb48738;
  background:radial-gradient(ellipse at 78% 160%,#b7955c29,transparent 65%),linear-gradient(105deg,#1d2b34,#14202a 68%,#18232c)
}
.crest{width:37px;height:42px;color:var(--gold);margin-right:3px}
.arcade{position:absolute;z-index:-1;right:23px;bottom:-1px;height:100%;color:#ecd0a2;opacity:.48;mask-image:linear-gradient(90deg,transparent,#000 44%,#000 78%,transparent)}
#masthead strong{font:normal 22px/1.2 Georgia,"Times New Roman",serif;color:#fae6bf;letter-spacing:.13em}
#edition{font-size:12px;line-height:20px;flex:none;color:var(--gold);border:1px solid #e7c38757;background:#262c2b;padding:0 7px;border-radius:5px}
#edition[data-kind=noagent]{background:#183136;color:var(--mint);border-color:#80bca66b}
#close{margin-left:auto;background:#10171e69}
#dual-warning{margin:18px 22px}
#console[data-conflict] > :not(header,#dual-warning){display:none!important}
#console:not([data-conflict]){height:min(574px,94vh)}
#console.editing:not([data-conflict]),#console:not([data-conflict]):has(#media:not([hidden])){height:min(686px,94vh)}
#workspace{display:grid;flex:1;min-height:0;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
#launcher,#drawer{display:flex;flex-direction:column;min-width:0;min-height:0}
#tools{display:flex;gap:10px;padding:19px 22px 9px;flex:none}
#query{
  position:relative;flex:1;min-width:0;display:flex;align-items:center;gap:9px;color:var(--muted);
  padding:0 5px 0 12px;background:var(--well);border:1px solid var(--edge);border-radius:9px
}
#query:focus-within{border-color:var(--brass);box-shadow:0 0 0 2px #e3be7f17;color:var(--gold)}
#search{flex:1;background:none;border:0;outline:0;height:40px;padding:0 38px 0 0;color:var(--text);font-size:15px}
#clear-search{position:absolute;right:5px;top:4px}
#pick{flex:none;padding-inline:16px}
#pick .glyph,nav .glyph{color:var(--gold)}
#results{padding:0 22px 19px;overflow:auto;overscroll-behavior:contain;min-height:0;flex:1 1 auto}
.section-title{display:flex;align-items:center;gap:10px;margin:12px 0 9px;font-size:13px;font-weight:600;letter-spacing:.09em;color:var(--gold)}
.section-title::before{content:"";width:5px;height:5px;border:1px solid currentColor;transform:rotate(45deg);margin-left:2px}
.section-title::after{content:"";flex:1;height:1px;background:linear-gradient(to right,#b69c7152,#b69c710c)}
#media-mode,#command-count{order:1;font-weight:400;letter-spacing:0;color:var(--muted)}
#command-count{font:13px var(--mono)}
#command-heading{margin-top:17px}
#empty{display:grid;justify-items:center;gap:8px;padding:60px 8px 10px;text-align:center}
#empty .glyph{width:33px;height:33px;margin:0 0 4px;color:var(--gold);stroke-width:1.2}
#empty strong{font-size:16px}
#media-heading[hidden]~#media{display:none}
#media-actions,.row,.row label,.rate-control{display:flex;gap:8px;align-items:center}
#media-actions,.row{flex-wrap:wrap}
#media-actions .row{flex:1 0 120px;min-width:0}
#media-actions .rate{flex:2.2 1 275px}
#media-actions .row>button{min-height:42px;flex:1}
.rate>button,#editor>button.primary,#backup button:last-child,#save-blacklist:not(:disabled){
  border-color:#f0d7a6;color:#241c12;background-color:var(--gold);font-weight:600
}
.rate>button:enabled:hover,#editor>button.primary:enabled:hover,#backup button:last-child:enabled:hover,#save-blacklist:enabled:hover{
  background:#f9ddb0;color:#18140d;border-color:#ffe6ba
}
.rate-control{gap:0;background:var(--well);border:1px solid var(--edge);border-radius:8px;justify-content:center;height:42px}
.rate-control button{background:none;color:var(--gold);border-color:transparent;width:33px;padding:0;font-size:20px;font-weight:400}
.rate-control input{width:53px;text-align:center;background:none;border:0;padding:0;font:600 16px/30px var(--mono);color:var(--text);appearance:textfield}
.rate-control input::-webkit-inner-spin-button,.rate-control input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.rate-control label{gap:0;color:var(--muted);margin-right:4px}
#commands{border:1px solid var(--edge);border-radius:11px;background:var(--panel)}
#commands:empty{display:none}
#commands .row{padding:4px 13px 4px 5px;gap:12px;min-height:49px}
#commands .row:not([hidden])~.row,#editor .row+.row{border-top:1px solid var(--edge)}
#commands .row>button,#editor .row>button:first-child{
  background:transparent;border-color:transparent;text-align:left;justify-content:flex-start;
  padding:8px 10px;flex:1 1 100px;min-width:0;gap:13px
}
#commands .row>button{font-size:15px;min-height:40px}
#commands .row>button:hover,#editor .row>button:first-child:hover{background:#263641;color:var(--gold)}
#commands .glyph,#editor .row .glyph{color:#b6c9d1}
#commands .row label{font-size:13px;color:var(--muted);gap:6px}
#commands input[type=number]{width:57px;height:30px;font:14px var(--mono);padding:3px 5px;color:var(--text)}
#commands .risk{padding:1px 7px;color:var(--alert);border:1px solid #e5997138;border-radius:5px;background:#482c264f;font-size:12px}
#commands .row>button:has(.caution){display:block}
#commands .caution{margin-right:9px;color:var(--alert);font:17px/1 "Segoe UI Symbol",sans-serif;white-space:pre}
#commands button:only-child::after{content:"";margin-left:auto;width:7px;height:7px;border:solid var(--muted);border-width:1px 1px 0 0;transform:rotate(45deg);opacity:0}
#commands button:only-child:is(:hover,:focus-visible)::after{opacity:1}
nav{padding:10px 15px;gap:3px;background:#131e27;border-top:1px solid var(--edge)}
nav button{flex:1;min-height:39px;background:transparent;color:#c4d0d6;border-color:transparent;padding-inline:6px}
nav button[aria-expanded=true]{color:var(--gold);border-color:#7d6b50;background:#34312c}
output{display:block;flex:none;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-height:16vh;
  padding:10px 22px;color:var(--mint);background:#132c29;border-top:1px solid #2b514b}
output[data-tone=error]{color:var(--alert);background:#33241e;border-color:#684534}
output:empty{display:none}

/* Media results and per-frame state */
#media{padding:11px 0 0}
#media header{gap:7px;flex-wrap:wrap;margin:0 0 8px}
#media-scope{flex:1 0 130px;color:var(--text)}
#media header button{font-size:13px;padding:5px 9px;min-height:31px}
#media-targets,#media-paths{overflow:auto;overscroll-behavior:contain;max-height:27vh}
#media-targets{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,186px),1fr));gap:8px}
fieldset{margin:0;min-width:0;border:1px solid var(--edge);padding:10px 13px 13px;border-radius:10px}
legend{font-weight:600;color:var(--gold);padding:0 6px}
#media fieldset{padding:4px 7px 6px;font-size:13px}
#media label,.site-warning label{display:flex;align-items:center;gap:8px;padding:6px;cursor:pointer;border-radius:5px}
#media label:has(:checked){color:var(--mint);background:#213839}
#media label:hover{background:var(--elev)}
#media .hint{display:block;color:var(--alert);padding:2px 6px}
#media-paths{margin-top:8px;max-height:13vh;color:var(--muted);font-size:13px}
#media-paths div{padding:3px 8px;border-left:2px solid #4e806e}
#media-paths div:not([data-state=ack]){border-color:#af7645;color:var(--alert)}

/* The editor scrolls independently of the commands. */
#console.editing:not([data-conflict]){width:min(1016px,96vw)}
.editing #workspace{grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)}
#drawer{border-left:1px solid var(--edge);background:var(--panel)}
#drawer header{padding:15px 19px 12px;justify-content:space-between;border-bottom:1px solid var(--edge)}
#view-title{font-size:16px;letter-spacing:.07em}
#editor{padding:16px 20px 22px;overflow:auto;overscroll-behavior:contain;min-height:0}
#editor>small,#editor fieldset small{display:block;line-height:1.6;margin:8px 0}
#editor fieldset{margin-top:20px;background:var(--ink)}
#editor :is(input:not([type=checkbox]),textarea,select){display:block;width:100%;margin-top:6px}
#editor :is(label,fieldset>select){display:block;color:#c6d1d7;margin-bottom:12px}
#editor :is(input,textarea,select){color:var(--text)}
#editor>button+button{margin-left:8px}
#editor label>small{display:block;margin-top:3px}
#editor .row{gap:6px;padding:6px 0}
#editor .row:first-of-type{margin-top:13px;border-top:1px solid var(--edge)}
#editor .row button:last-child{font-size:13px;min-height:32px;padding:5px 11px}
#editor .row[data-enabled=false]>button:first-child{color:var(--muted);text-decoration:line-through}
#editor .row button.remove{color:var(--alert)}
#editor input[type=color]{padding:5px;max-width:130px;height:40px}
#editor input[type=file]{padding:6px;font-size:13px}
#editor input::file-selector-button{border:0;border-radius:4px;padding:6px 10px;margin-right:10px;background:#293b47;color:var(--text);cursor:pointer}
#editor #backup>label{margin-top:12px}
#editor textarea{min-height:90px;line-height:1.6;resize:vertical}
#editor .code,#editor #backup-json{font:14px/1.55 var(--mono);tab-size:2}
#editor .code{min-height:min(220px,35vh)}
#scope-feedback:not(:empty){margin-top:10px;color:var(--mint)}
#scope-feedback[data-state=error]{color:var(--alert)}

/* Reviews and confirmations */
textarea,pre,code{font-family:var(--mono)}
textarea,pre{display:block;width:100%;white-space:pre-wrap;overflow-wrap:anywhere}
pre{font-size:14px;line-height:1.6;overflow:auto;overscroll-behavior:contain;user-select:text;tab-size:2;
  background:var(--well);border:1px solid var(--edge);border-radius:8px;padding:12px;color:var(--text)}
#restore-preview,#confirm{width:min(558px,95vw);overflow-wrap:anywhere}
#restore-preview header,#confirm header{padding:17px 22px;background:var(--panel);border-bottom:1px solid var(--edge);font-size:17px}
#restore-preview header small{margin-left:auto}
#restore-preview article{padding:16px 22px;overflow:auto;overscroll-behavior:contain}
#restore-notice,#dual-warning,.edit-conflict,.site-warning{padding:12px 14px;border-radius:9px;border:1px solid #74513b;
  background:#32251f;color:#f5d4ba;line-height:1.65;overflow-wrap:anywhere}
#restore-notice strong,#dual-warning,.site-warning strong,.edit-conflict strong{display:block;color:#ffbd8c}
#restore-notice[data-same]{color:var(--mint);background:#14332e;border-color:#305a4d}
.site-warning,.edit-conflict{margin:12px 0}
#editor .site-warning label,.site-warning label{display:flex;margin:8px 0 0;padding:6px 0;color:#ffe2b5;font-weight:600}
.site-warning input{margin:0}
.edit-conflict pre{margin:8px 0 0;max-height:24vh}
.edit-conflict button{margin-top:9px}
.edit-conflict small{display:block;margin-top:8px;color:var(--alert)}
summary{font-weight:600;cursor:pointer;color:var(--gold);padding-block:4px}
#restore-preview details,#restore-preview p{margin:11px 0}
#restore-preview details div{padding:7px 0;border-bottom:1px solid var(--edge)}
#restore-preview details small{display:block}
#restore-preview :is(code,bdi){unicode-bidi:isolate;word-break:break-word}
#restore-preview code{font-size:13px;color:var(--muted)}
#restore-preview details :is(strong,span){color:var(--alert)}
footer{border-top:1px solid var(--edge);padding:14px 22px;flex-wrap:wrap;gap:8px}
#restore-cancel,#deny{margin-right:auto}
#confirm header{color:var(--alert);background:#31231e;border-color:#774c37}
#confirm .glyph{width:21px;height:21px}
#confirm-world{font:14px/1.5 var(--mono);margin-left:auto}
#confirm p{flex:none;margin:16px 22px 8px;line-height:1.55}
#confirm-name{margin:0 22px 16px;max-height:4.6em;overflow:auto;color:var(--gold);font-weight:600}
#confirm pre{max-height:40vh;margin:0 22px 18px;width:auto}
#allow,#restore-apply{background:#963c28;color:white;border-color:#c15d45}
#allow:hover,#restore-apply:enabled:hover{background:#ad432d;border-color:#e47e53}

/* Allow a narrow desktop window or large browser zoom without hiding controls. */
@media(max-width:920px){
  #console.editing:not([data-conflict]){width:min(548px,95vw)}
  .editing #workspace{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto}
  .editing #drawer{grid-row:1;border-left:0}
  .editing #tools,.editing #results{display:none}
}
@media(max-height:610px){
  #masthead{min-height:54px;padding-block:8px}
  #masthead .crest{height:32px}
  #tools{padding-block:11px 4px}
  nav{padding-block:6px}
  #editor .code{min-height:105px}
}
@media(max-width:520px){
  #masthead{padding:10px 12px;min-height:64px;gap:7px}
  #masthead strong{font-size:17px;letter-spacing:.08em}
  .crest{width:26px;margin:0}
  .arcade{opacity:.2}
  #tools,#results,#editor,footer{padding-inline:12px}
  #pick,nav button{gap:5px;padding-inline:7px}
  #media-actions .row{flex-basis:100%}
  .section-title{letter-spacing:0}
  #media-mode{font-size:12px;max-width:60%}
  #commands .row{gap:6px}
}
@media(prefers-reduced-motion:reduce){button{transition:none}}
@media(forced-colors:active){
  button,.rate-control,#query,#orb,dialog{border:1px solid ButtonText}
  :focus-visible,#query:focus-within{outline:2px solid Highlight}
  nav button[aria-expanded=true]{border:2px solid Highlight}
  .arcade{display:none}
}
`;

  // src/ui/shell.js
  var shell = `<style>${styles}</style>
<button id="orb" aria-label="打开 DOMARCHIA" aria-haspopup="dialog">
  <svg viewBox="0 0 56 56" fill="none" stroke="currentColor" aria-hidden="true">
    <circle cx="28" cy="28" r="25" opacity=".5"/>
    <path d="M10 43V26a18 18 0 0 1 36 0v17M8 26h5m30 0h5M8 42h40M14 45h28"/>
    <path d="m28 5 1.4 3.6L33 10l-3.6 1.4L28 15l-1.4-3.6L23 10l3.6-1.4Z" fill="currentColor"/>
  </svg><span>域</span>
</button>
<div hidden id="box"></div>
<button hidden id="cancel">${glyph("close")}取消选取</button>
<dialog id="console" aria-label="DOMARCHIA">
  <header id="masthead">
    ${arcade}${crest}<strong>DOMARCHIA</strong><span id="edition"></span>
    <button class="icon" id="close" aria-label="关闭" title="关闭 (Esc)">${glyph("close")}</button>
  </header>
  <div id="dual-warning" role="alert" hidden>检测到重复启动，面板已暂停。标准版仍可能在子页运行代理。请在脚本管理器中只启用一个版本，然后刷新页面。</div>
  <div id="workspace">
    <section id="launcher" aria-label="命令面板">
      <div id="tools">
        <div id="query">${glyph("search")}
          <input id="search" aria-label="搜索命令" placeholder="搜索命令名称或 ID" autocomplete="off" spellcheck="false">
          <button class="icon" id="clear-search" aria-label="清空搜索" title="清空搜索" hidden>${glyph("close")}</button>
        </div>
        <button id="pick">${glyph("pick")}选取元素</button>
      </div>
      <div id="results">
        <div class="section-title" id="media-heading"><span>媒体控制</span><span id="media-mode" hidden></span></div>
        <span class="sr" id="rate-hint">0.25 至 4，点击媒体倍速按钮应用</span>
        <div id="media-actions"></div>
        <section id="media" hidden aria-label="媒体控制">
          <div id="media-selection" hidden>
            <header><span id="media-scope" aria-live="polite"></span>
              <button id="media-clear">清空选择</button>
              <button id="media-toggle" aria-controls="media-targets" aria-expanded="true">收起</button>
            </header>
            <div id="media-targets"></div>
          </div>
          <div id="media-paths" aria-label="最近一次跨源请求"></div>
        </section>
        <div class="section-title" id="command-heading"><span>页面命令</span><span id="command-count"></span></div>
        <div id="commands"></div>
        <div id="empty" role="status" hidden>
          ${glyph("search")}<strong id="empty-text"></strong><small id="empty-help"></small>
        </div>
      </div>
      <nav aria-label="工具">
        <button id="manage" aria-expanded="false" aria-controls="drawer">${glyph("manage")}管理按钮</button>
        <button id="terminal" aria-expanded="false" aria-controls="drawer">${glyph("terminal")}命令行</button>
        <button id="settings" aria-expanded="false" aria-controls="drawer">${glyph("settings")}配置</button>
      </nav>
    </section>
    <aside id="drawer" aria-labelledby="view-title" hidden>
      <header><strong id="view-title"></strong>
        <button class="icon" id="fold" title="收起编辑区" aria-label="收起编辑区">${glyph("close")}</button>
      </header>
      <section id="editor" hidden></section>
    </aside>
  </div>
  <output role="status"></output>
</dialog>
<template>
  <dialog id="confirm" aria-label="危险操作确认" aria-describedby="confirm-world confirm-detail confirm-name">
    <header>${glyph("warning")}<strong>危险操作</strong><span id="confirm-world"></span></header>
    <p id="confirm-detail"></p>
    <bdi id="confirm-name" tabindex="0"></bdi>
    <pre tabindex="0" dir="ltr"></pre>
    <footer><button id="deny" autofocus>取消</button><button id="allow">仅执行这一次</button></footer>
  </dialog>
</template>`;

  // src/ui/panel.js
  function mountPanel(registry, store, session) {
    const claim = "domarchia-panel-mount";
    if (!document.dispatchEvent(new Event(claim, { cancelable: true }))) return;
    const host = document.body.appendChild(document.createElement("div"));
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = shell;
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
    function status(text, tone = "default") {
      const output = q("output");
      output.dataset.tone = tone;
      output.textContent = String(text ?? "已执行");
      output.scrollTop = 0;
    }
    function confirmRun({ name, world, source }, id) {
      if (q("#confirm")) return false;
      const box = q("template").content.firstElementChild.cloneNode(true);
      root.append(box);
      box.querySelector("#confirm-world").textContent = "执行域 " + world;
      box.querySelector("#confirm-detail").textContent = riskMessage(id, source);
      box.querySelector("#confirm-name").textContent = isolate(name);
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
        status("正在检查媒体…", "media");
      } else status(command ? "正在核对命令…" : "");
      try {
        const result = await runSelection(request, registry, args, {
          host,
          context: session,
          confirm: (info) => confirmRun(info, id),
          registry: store.registry,
          refresh,
          active
        });
        if (!active()) return;
        if (media && result?.type === id) {
          renderMedia(result);
          if (!area.hidden) {
            q("#media-heading").hidden = false;
            q("#results").scrollTop = 0;
          }
          status(result.message, "media");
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
          status(error?.message ?? String(error), "error");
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
        if (key === "rate" && parent.classList.contains("rate")) {
          rateControl(parent, label, input, rule.validate, button);
        }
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
    const searchRows = [];
    function filter() {
      const query = search.value.trim().toLowerCase();
      let primary = 0, other = 0, mediaMatch = false;
      for (const item of searchRows) {
        item.row.hidden = !matches(item.text, query);
        if (item.row.hidden) continue;
        if (item.media) mediaMatch = true;
        if (item.primary) primary++;
        else other++;
      }
      q("#clear-search").hidden = !search.value;
      q("#media-heading").hidden = !primary && (!mediaMatch && !!query || q("#media-mode").hidden && q("#media").hidden);
      q("#command-heading").hidden = q("#commands").hidden = !other;
      q("#command-count").textContent = other;
      q("#empty").hidden = !!(primary || other);
      q("#empty-text").textContent = query ? "没有匹配的命令" : "暂无可用命令";
      q("#empty-help").textContent = query ? "试试命令名称的一部分或命令 ID。" : "请在管理按钮中启用命令。";
      q("#results").scrollTop = 0;
    }
    function render() {
      const results = q("#commands"), media = q("#media-actions");
      searchRows.length = 0;
      results.replaceChildren();
      media.replaceChildren();
      for (const command of registry.values()) {
        if (!command.enabled) continue;
        const action = command.kind === "action" ? registry.get(command.actionId) : command;
        const name = command.name || action.name || command.id;
        const primary = command.id === "media:rate" || command.id === "media:list";
        const row = node(primary ? media : results, "div");
        row.className = command.id === "media:rate" ? "row rate" : "row";
        searchRows.push({
          row,
          primary,
          text: name + " " + command.id,
          media: action.id === "media:rate" || action.id === "media:list"
        });
        const runButton = button(row, isolate(name), () => run(command.id, values()));
        runButton.title = command.id;
        if (command.danger) {
          const symbol = node(runButton, "span", "⚠ ");
          symbol.className = "caution";
          runButton.prepend(symbol);
          node(row, "small", "需确认").className = "risk";
        } else markCommand(runButton, command);
        const values = parameterInputs(row, action, command.args);
      }
      filter();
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
    function editActions(label, save) {
      button(editor, label, save).className = "primary";
      button(editor, "取消编辑", reloadCommands);
    }
    function editScript(command) {
      editor.replaceChildren();
      q("#view-title").textContent = command ? "编辑高级 JS" : "新增高级 JS";
      const name = node(node(editor, "label", "脚本名称"), "input");
      name.value = command?.name ?? "";
      const world = chooseWorld(editor, node, command?.world);
      const source = node(node(editor, "label", "JavaScript 源码"), "textarea");
      source.value = command?.source ?? "";
      source.spellcheck = false;
      source.dir = "ltr";
      source.className = "code";
      node(editor, "small", "保存不会执行脚本。每次运行前仍需核对源码和执行域。");
      name.focus();
      editActions("保存脚本", () => {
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
      q("#view-title").textContent = command ? "编辑按钮" : "新增按钮";
      const label = node(editor, "label", "按钮名称");
      const input = node(label, "input");
      input.value = command?.name || action.name;
      const values = parameterInputs(editor, command?.builtIn ? {} : action, command?.args);
      input.focus();
      editActions("保存按钮", async () => {
        const name = input.value.trim();
        if (!name) throw new Error("请输入按钮名称");
        const id = command?.id || newId();
        await change(command?.builtIn ? { id, kind: "builtin", name, enabled: command.enabled } : { id, kind: "action", actionId: action.id, args: values(), name, enabled: command?.enabled ?? true }, command);
      });
    }
    function manage() {
      editor.replaceChildren();
      q("#view-title").textContent = "管理按钮";
      editor.scrollTop = 0;
      const choices = node(node(editor, "label", "新按钮的动作"), "select");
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
        row.dataset.enabled = String(cmd.enabled);
        const editButton = button(row, "编辑 " + isolate(cmd.name || action.name || cmd.id), () => cmd.kind === "script" ? editScript(cmd) : edit(cmd, action));
        markCommand(editButton, cmd);
        if (cmd.builtIn) button(row, cmd.enabled ? "隐藏" : "显示", () => change({ id: cmd.id, kind: "builtin", name: cmd.name, enabled: !cmd.enabled }, cmd, "toggle"));
        else button(row, "删除", () => change(cmd, cmd, "delete")).className = "remove";
      }
    }
    function open() {
      render();
      dialog.showModal();
      if (dialog.dataset.conflict) q("#close").focus();
      else (search.getClientRects().length ? search : q("#fold")).focus();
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
      orb.style.left = `clamp(0px, ${start2.left + dx}px, 100% - ${orb.offsetWidth}px)`;
      orb.style.top = `clamp(0px, ${start2.top + dy}px, 100% - ${orb.offsetHeight}px)`;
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
    search.oninput = filter;
    q("#clear-search").onclick = () => {
      search.value = "";
      filter();
      search.focus();
    };
    function selectView(name) {
      editor.hidden = q("#drawer").hidden = !name;
      dialog.classList.toggle("editing", !!name);
      for (const tab of root.querySelectorAll("nav button")) {
        tab.setAttribute("aria-expanded", String(name === tab.id));
      }
      if (!name) return;
      editor.dataset.view = name;
      q("#view-title").textContent = q("#" + name).textContent.trim();
      editor.scrollTop = 0;
    }
    q("#fold").onclick = () => {
      selectView(null);
      q("#" + editor.dataset.view).focus();
    };
    function view(name, populate) {
      if (editor.dataset.view === name && !editor.hidden) return selectView(null);
      selectView(name);
      populate();
    }
    q("#manage").onclick = () => view("manage", () => {
      editor.replaceChildren();
      const loading = node(editor, "small", "正在读取按钮…");
      reloadCommands().catch((error) => {
        loading.textContent = error.message;
      });
    });
    q("#settings").onclick = () => view("settings", () => showSettings(editor, store, { node, button, refresh, status, localOnly: session.localOnly }).catch((error) => status(error.message, "error")));
    q("#terminal").onclick = () => view("terminal", () => {
      editor.replaceChildren();
      const input = node(node(editor, "label", "命令 ID 或 eval: JavaScript"), "textarea");
      input.placeholder = "media:rate";
      input.spellcheck = false;
      input.dir = "ltr";
      input.className = "code";
      const world = chooseWorld(editor, node);
      button(editor, "运行命令", () => run(parseLine(input.value, world.value))).className = "primary";
      input.focus();
    });
    q("#pick").onclick = () => {
      dialog.close();
      orb.hidden = true;
      pick(host, q("#box"), q("#cancel"), (selected) => {
        orb.hidden = false;
        open();
        status(selected ? "已选取元素，可复制文本或 HTML。" : "已取消选取");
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
    const paths2 = (path) => rows.filter((row) => row.path === path).length;
    const ok = count("ack"), errors = count("rejected") + count("stale");
    message += `；跨源 frame ${ok + errors} 个已响应（${ok} 成功 / ${errors} 错误），${count("timeout") + count("no-agent")} 个未响应，${count("unauthenticated")} 个无法校验`;
    if (count("navigating")) message += `，${count("navigating")} 个导航中`;
    return message + `；路径：端口 ${paths2("port")} / 回退 ${paths2("source")} / 不可用 ${paths2("none")}`;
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

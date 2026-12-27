// ==UserScript==
// @name         DOMARCHIA 无代理版
// @namespace    DOMARCHIA
// @version      0.4.0
// @description  只在顶层运行的桌面网页控制台，可调整同源媒体
// @license      Apache-2.0
// @match        *://*/*
// @sandbox      DOM
// @inject-into  content
// @noframes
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
  // src/core/media-protocol.js
  var listErrors = ["unsupported", "internal", "identity"];
  var rateErrors = [...listErrors, "stale", "bad-targets"];
  var validRate = (rate) => Number.isFinite(rate) && rate >= 0.25 && rate <= 4;
  function httpOrigin(value) {
    if (typeof value !== "string") return "";
    try {
      const url = new URL(value);
      if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
    } catch {
    }
    return "";
  }

  // src/core/media.js
  function createMediaIndex(policy = { mode: "all" }, contact) {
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
            remote.push(contact ? contact(child, id, policy) : { frame: id, state: "inaccessible" });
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
    const rules = [...blacklist, ...scope.exclude].map(parseRule).filter(Boolean);
    return {
      mode,
      excludes(origin) {
        const hostname = new URL(origin).hostname.replace(/\.$/, "");
        return rules.some((rule) => rule.origin ? rule.origin === origin : hostname === rule.hostname || hostname.endsWith("." + rule.hostname));
      }
    };
  }

  // src/core/local-session.js
  function createLocalSession(blacklist, win = window, scope) {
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
      const { count, stale } = index.apply(local, value, targets?.map((item) => item.id));
      return describe({ type: "media:rate", count, stale, message: "已调整 " + count + " 个媒体元素" }, remote);
    }
    return { frames: { list, rate }, mode: policy.mode, localOnly: true, targets: void 0 };
  }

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
  function isBlocked(href, patterns) {
    const url = new URL(href);
    return patterns.some((pattern) => {
      if (/^[a-z0-9.-]+$/i.test(pattern)) {
        const domain = pattern.toLowerCase();
        return url.hostname === domain || url.hostname.endsWith("." + domain);
      }
      const pieces = pattern.split(/\*+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return new RegExp("^" + pieces.join(".*") + "$", "i").test(href);
    });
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

  // src/core/config.js
  function configStore(definitions2, read = readValue, write = writeValue) {
    const key = "domarchia.config";
    const defaults = { schemaVersion: 1, commands: [], blacklist: defaultBlacklist };
    const load = () => read(key, defaults);
    let pending = Promise.resolve();
    function update(transform) {
      const operation = pending.then(async () => {
        const next = transform(await load());
        const registry = createRegistry(definitions2, next);
        await write(key, next);
        return registry;
      });
      pending = operation.catch(() => {
      });
      return operation;
    }
    return {
      load,
      save(record, remove) {
        return update((config) => {
          const commands = config.commands.filter((item) => item.id !== record.id);
          if (!remove) commands.push({ ...config.commands.find((item) => item.id === record.id), ...record });
          return { ...config, commands };
        });
      },
      blacklist: (patterns) => update((config) => ({ ...config, blacklist: patterns })),
      mediaScope: (scope) => update((config) => ({ ...config, mediaScope: scope })),
      restore: (text) => update(() => JSON.parse(text))
    };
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
    patterns.value = config.blacklist.join("\n");
    button(section, "保存黑名单", async () => {
      refresh(await store.blacklist(patterns.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)));
      status("黑名单已保存，页面下次加载时生效");
    });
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
    let savedRules;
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
      savedRules = scope?.exclude ?? [];
      excluded.value = savedRules.join("\n");
      showRules();
    }
    populateScope(config.mediaScope);
    node(media, "small", localOnly ? "无代理版不向子页发送媒体请求。请确保已停用标准版并刷新页面。" : "只限制控制台的操作。网页仍可主动调用已注入的代理。");
    button(media, "保存媒体范围", async () => {
      const exclude = exclusions.hidden ? savedRules : excluded.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      try {
        refresh(await store.mediaScope({ mode: mode.value, exclude }));
        savedRules = exclude;
        if (exclusions.hidden) excluded.value = savedRules.join("\n");
        feedback.textContent = "媒体范围已保存，页面下次加载时生效";
        feedback.dataset.state = "saved";
      } catch (error) {
        feedback.textContent = error.message;
        feedback.dataset.state = "error";
      }
    });
    media.append(feedback);
    const backup = node(node(section, "label", "完整备份 JSON"), "textarea");
    backup.id = "backup-json";
    backup.spellcheck = false;
    button(section, "导出 JSON 文件", async () => {
      backup.value = JSON.stringify(await store.load(), null, 2);
      const url = URL.createObjectURL(new Blob([backup.value], { type: "application/json" }));
      const link = node(section, "a");
      link.href = url;
      link.download = localOnly ? "domarchia-noagent-backup.json" : "domarchia-backup.json";
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
      }
    });
    node(section, "small", "两版备份通用。切换前先导出，停用当前版本后再启用另一版，刷新页面后恢复。");
    const file = node(node(section, "label", "从本机读取 JSON"), "input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.onchange = async () => {
      try {
        const selected = file.files[0];
        if (selected) backup.value = await selected.text();
      } catch (error) {
        status(error.message);
      }
    };
    button(section, "用以上 JSON 替换全部配置", async () => {
      const text = backup.value;
      refresh(await store.restore(text));
      const restored = JSON.parse(text);
      patterns.value = restored.blacklist.join("\n");
      populateScope(restored.mediaScope);
      status("完整配置已恢复，黑名单和媒体范围在下次加载时生效");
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
    async function run(request, args) {
      if (dialog.dataset.conflict) return;
      const command = registry.get(request);
      const id = command?.actionId ?? command?.id;
      const media = id === "media:list" || id === "media:rate";
      const area = q("#media");
      if (media && area.inert) return;
      if (media) {
        area.inert = true;
        status("正在检查媒体…", true);
      }
      try {
        const result = await execute(request, registry, args, host, confirmRun, void 0, session);
        if (media && result?.type === id) {
          renderMedia(result);
          status(result.message, true);
        } else status(result);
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
    async function change(record, remove = false) {
      refresh(await store.save(record, remove));
      manage();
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
        });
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
        await change(command?.builtIn ? { id, kind: "builtin", name, enabled: command.enabled } : { id, kind: "action", actionId: action.id, args: values(), name, enabled: command?.enabled ?? true });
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
        button(row, "编辑 " + (cmd.name || action.name || cmd.id), () => cmd.kind === "script" ? editScript(cmd) : edit(cmd, action));
        if (cmd.builtIn) button(row, cmd.enabled ? "隐藏" : "显示", () => change({ id: cmd.id, kind: "builtin", name: cmd.name, enabled: !cmd.enabled }));
        else button(row, "删除", () => change(cmd, true));
      }
    }
    function open() {
      render();
      dialog.showModal();
      (dialog.dataset.conflict ? q("#close") : search).focus();
    }
    let start, dragged;
    orb.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const rect = orb.getBoundingClientRect();
      start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top };
      dragged = false;
      orb.setPointerCapture(e.pointerId);
    };
    orb.onpointermove = (e) => {
      if (!start || !e.isPrimary) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;
      orb.style.left = Math.max(0, Math.min(innerWidth - orb.offsetWidth, start.left + dx)) + "px";
      orb.style.top = Math.max(0, Math.min(innerHeight - orb.offsetHeight, start.top + dy)) + "px";
    };
    orb.onlostpointercapture = () => {
      start = null;
    };
    orb.onclick = (e) => {
      if (!dragged || !e.detail) open();
    };
    q("#close").onclick = () => dialog.close();
    search.oninput = render;
    function view(name, populate) {
      editor.hidden = editor.dataset.view === name && !editor.hidden;
      editor.dataset.view = name;
      if (!editor.hidden) populate();
    }
    q("#manage").onclick = () => view("manage", manage);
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

  // src/noagent.js
  if (window.top === window.self) {
    startTop(createLocalSession).catch((error) => console.error("DOMARCHIA 启动失败", error));
  }
})();

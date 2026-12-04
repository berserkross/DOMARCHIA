// ==UserScript==
// @name         DOMARCHIA
// @namespace    DOMARCHIA
// @version      0.1.0
// @description  桌面网页控制台
// @license      Apache-2.0
// @match        *://*/*
// @noframes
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
    fields(config, ["schemaVersion", "commands", "blacklist"]);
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
      handler({ rate }) {
        const media = document.querySelectorAll("video,audio");
        for (const element of media) element.playbackRate = rate;
        return "已调整 " + media.length + " 个媒体元素";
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
  async function execute(request, registry, args, host, confirm, runners = { sandbox: runSandbox, page: runPage }) {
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
    return action.handler(values, host);
  }

  // src/ui/settings.js
  function chooseWorld(parent, node, initial = "sandbox") {
    const select = node(node(parent, "label", "执行域 "), "select");
    for (const world of ["sandbox", "page"]) node(select, "option", world).value = world;
    select.value = initial;
    return select;
  }
  async function showSettings(editor, store, { node, button, refresh, status }) {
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
    const backup = node(node(section, "label", "完整备份 JSON"), "textarea");
    backup.spellcheck = false;
    button(section, "导出 JSON 文件", async () => {
      backup.value = JSON.stringify(await store.load(), null, 2);
      const url = URL.createObjectURL(new Blob([backup.value], { type: "application/json" }));
      const link = node(section, "a");
      link.href = url;
      link.download = "domarchia-backup.json";
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
      }
    });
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
      patterns.value = JSON.parse(text).blacklist.join("\n");
      status("完整配置已恢复，黑名单在下次加载时生效");
    });
  }

  // src/ui/panel.js
  function mountPanel(registry, store) {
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
    .row input{width:70px} #search{width:100%} #box{position:fixed;outline:2px solid #007969;pointer-events:none;z-index:2147483647}
    textarea,pre{display:block;width:100%;min-height:5em;white-space:pre-wrap;overflow-wrap:anywhere;font:14px monospace}
    pre{max-height:40vh;overflow:auto} #editor label{display:block;margin:8px 0} output{white-space:pre-wrap;overflow-wrap:anywhere}
  </style><button id="orb" aria-label="打开 DOMARCHIA">域</button><div hidden id="box"></div>
  <button hidden id="cancel">取消选取</button><dialog aria-label="DOMARCHIA"><header><strong>DOMARCHIA</strong>
  <button id="close">关闭</button></header><input id="search" aria-label="搜索命令" placeholder="搜索命令">
  <div id="results"></div><footer><button id="pick">选取元素</button><button id="manage">管理按钮</button>
  <button id="terminal">命令行</button><button id="settings">配置</button></footer>
  <section id="editor" hidden></section><output role="status"></output></dialog>
  <template><dialog id="confirm" aria-label="危险操作确认"><strong>⚠ 危险操作</strong><p></p>
  <pre tabindex="0" dir="ltr"></pre><button id="deny" autofocus>取消</button><button id="allow">仅执行这一次</button></dialog></template>`;
    const q = (selector) => root.querySelector(selector);
    const dialog = q("dialog"), orb = q("#orb"), editor = q("#editor"), search = q("#search");
    const status = (text) => {
      q("output").textContent = String(text ?? "已执行");
    };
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
    async function run(request, args) {
      status(await execute(request, registry, args, host, confirmRun));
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
      const results = q("#results");
      results.replaceChildren();
      for (const command of registry.values()) {
        if (!command.enabled) continue;
        const action = command.kind === "action" ? registry.get(command.actionId) : command;
        const name = command.name || action.name || command.id;
        if (!matches(name + " " + command.id, search.value.trim().toLowerCase())) continue;
        const row = node(results, "div");
        row.className = "row";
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
      search.focus();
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
    search.oninput = render;
    function view(name, populate) {
      editor.hidden = editor.dataset.view === name && !editor.hidden;
      editor.dataset.view = name;
      if (!editor.hidden) populate();
    }
    q("#manage").onclick = () => view("manage", manage);
    q("#settings").onclick = () => view("settings", () => showSettings(editor, store, { node, button, refresh, status }).catch((error) => status(error.message)));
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

  // src/main.js
  async function start(definitions2 = definitions) {
    if (window.top !== window.self) return;
    const store = configStore(definitions2);
    const config = await store.load();
    const registry = createRegistry(definitions2, config);
    if (isBlocked(location.href, config.blacklist)) return;
    mountPanel(registry, store);
    return registry;
  }
  start().catch((error) => console.error("DOMARCHIA 启动失败", error));
})();

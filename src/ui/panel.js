import { pick } from "./picker.js";
import { runSelection, parseLine } from "../core/execute.js";
import { chooseWorld, showSettings } from "./settings.js";
import { mediaView } from "./media.js";
import { editNotice } from "./edit-conflict.js";

export function mountPanel(registry, store, session) {
  // A same-document courtesy check. Page code can cancel it or trigger a
  // warning, so it must never grant permission or carry any user data.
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
  const q = selector => root.querySelector(selector);
  const dialog = q("dialog"), orb = q("#orb"), editor = q("#editor"), search = q("#search");
  const edition = session.localOnly ? "无代理版" : "标准版";
  q("#edition").textContent = edition;
  q("#edition").dataset.kind = session.localOnly ? "noagent" : "standard";
  orb.setAttribute("aria-label", "打开 DOMARCHIA " + edition);
  dialog.setAttribute("aria-label", "DOMARCHIA " + edition);
  document.addEventListener(claim, event => {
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
    box.querySelector("p").textContent = name + " · 执行域 " + world +
      (source === undefined ? "" : "。以下用户代码可能访问页面数据或发起网络请求。");
    const code = box.querySelector("pre");
    code.hidden = source === undefined;
    code.textContent = source ?? "";
    box.showModal();
    q("#deny").focus();
    return new Promise(resolve => {
      function finish(approved) {
        if (box.open) box.close();
        box.remove();
        resolve(approved);
      }
      q("#allow").onclick = event => {
        if (event.isTrusted) finish(true);
      };
      q("#deny").onclick = () => finish(false);
      box.addEventListener("close", () => finish(false), { once: true });
    });
  }
  const renderMedia = mediaView(root, session, node);
  if (session.localOnly || session.mode !== "all") {
    q("#media-mode").hidden = false;
    q("#media-mode").textContent = session.mode === "top" ? "当前仅调整顶层媒体" :
      [session.localOnly && "仅调整顶层和同源媒体", session.mode === "filter" && "已启用 iframe 排除规则"]
        .filter(Boolean).join(" · ");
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
    const active = () => ticket === runTicket && host.isConnected && dialog.open &&
      !dialog.dataset.conflict && !q("#restore-preview");
    if (media) {
      area.inert = true;
      status("正在检查媒体…", true);
    } else status(command ? "正在核对命令…" : "");
    try {
      const result = await runSelection(request, registry, args, {
        host, context: session, confirm: confirmRun, registry: store.registry, refresh, active,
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
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function button(parent, name, click) {
    const b = node(parent, "button", name);
    b.onclick = async () => {
      try { await click(); } catch (error) { status(error?.message ?? String(error)); }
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
      return change({ id: command?.id ?? newId(), kind: "script", name: name.value.trim(),
        source: source.value, world: world.value }, command);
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
      await change(command?.builtIn ? { id, kind:"builtin", name, enabled:command.enabled } :
        { id, kind:"action", actionId:action.id, args:values(), name, enabled:command?.enabled ?? true }, command);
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
      button(row, "编辑 " + (cmd.name || action.name || cmd.id), () =>
        cmd.kind === "script" ? editScript(cmd) : edit(cmd, action));
      if (cmd.builtIn) button(row, cmd.enabled ? "隐藏" : "显示", () =>
        change({ id:cmd.id, kind:"builtin", name:cmd.name, enabled:!cmd.enabled }, cmd, "toggle"));
      else button(row, "删除", () => change(cmd, cmd, "delete"));
    }
  }
  function open() {
    render();
    dialog.showModal();
    (dialog.dataset.conflict ? q("#close") : search).focus();
  }
  let start, dragged;
  orb.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    const rect = orb.getBoundingClientRect();
    start = { x:e.clientX, y:e.clientY, left:rect.left, top:rect.top };
    dragged = false;
    orb.setPointerCapture(e.pointerId);
  };
  orb.onpointermove = e => {
    if (!start || !e.isPrimary) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!dragged && Math.hypot(dx,dy) < 5) return;
    dragged = true;
    orb.style.left = Math.max(0, Math.min(innerWidth-orb.offsetWidth, start.left+dx)) + "px";
    orb.style.top = Math.max(0, Math.min(innerHeight-orb.offsetHeight, start.top+dy)) + "px";
  };
  orb.onlostpointercapture = () => { start = null; };
  orb.onclick = e => { if (!dragged || !e.detail) open(); };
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
    reloadCommands().catch(error => { loading.textContent = error.message; });
  });
  q("#settings").onclick = () => view("settings", () =>
    showSettings(editor, store, { node, button, refresh, status, localOnly: session.localOnly })
      .catch(error => status(error.message)));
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
    pick(host, q("#box"), q("#cancel"), () => { orb.hidden = false; open(); });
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

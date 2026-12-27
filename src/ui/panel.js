import { pick } from "./picker.js";
import { runSelection, parseLine } from "../core/execute.js";
import { chooseWorld, showSettings } from "./settings.js";
import { mediaView } from "./media.js";
import { editNotice } from "./edit-conflict.js";
import { markCommand } from "./marks.js";
import { isolate, riskMessage } from "./labels.js";
import { rateControl } from "./rate-control.js";
import { shell } from "./shell.js";

export function mountPanel(registry, store, session) {
  // A same-document courtesy check. Page code can cancel it or trigger a
  // warning, so it must never grant permission or carry any user data.
  const claim = "domarchia-panel-mount";
  if (!document.dispatchEvent(new Event(claim, { cancelable: true }))) return;
  const host = document.body.appendChild(document.createElement("div"));
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = shell;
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
      status("正在检查媒体…", "media");
    } else status(command ? "正在核对命令…" : "");
    try {
      const result = await runSelection(request, registry, args, {
        host, context: session, confirm: info => confirmRun(info, id), registry: store.registry, refresh, active,
      });
      if (!active()) return;
      if (media && result?.type === id) {
        renderMedia(result);
        if (!area.hidden) {
          // A saved action or a command line can request a list during an unrelated search.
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
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function button(parent, name, click) {
    const b = node(parent, "button", name);
    b.onclick = async () => {
      try { await click(); } catch (error) { status(error?.message ?? String(error), "error"); }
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
  // Keep the same inputs while filtering, including hand-entered values.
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
    q("#media-heading").hidden = !primary && ((!mediaMatch && !!query) || (q("#media-mode").hidden && q("#media").hidden));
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
      searchRows.push({ row, primary, text: name + " " + command.id,
        media: action.id === "media:rate" || action.id === "media:list" });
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
      return change({ id: command?.id ?? newId(), kind: "script", name: name.value.trim(),
        source: source.value, world: world.value }, command);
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
      await change(command?.builtIn ? { id, kind:"builtin", name, enabled:command.enabled } :
        { id, kind:"action", actionId:action.id, args:values(), name, enabled:command?.enabled ?? true }, command);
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
      const editButton = button(row, "编辑 " + isolate(cmd.name || action.name || cmd.id), () =>
        cmd.kind === "script" ? editScript(cmd) : edit(cmd, action));
      markCommand(editButton, cmd);
      if (cmd.builtIn) button(row, cmd.enabled ? "隐藏" : "显示", () =>
        change({ id:cmd.id, kind:"builtin", name:cmd.name, enabled:!cmd.enabled }, cmd, "toggle"));
      else button(row, "删除", () => change(cmd, cmd, "delete")).className = "remove";
    }
  }
  function open() {
    render();
    dialog.showModal();
    if (dialog.dataset.conflict) q("#close").focus();
    else (search.getClientRects().length ? search : q("#fold")).focus();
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
    // Keep the dragged launcher reachable if the window later shrinks.
    orb.style.left = `clamp(0px, ${start.left + dx}px, 100% - ${orb.offsetWidth}px)`;
    orb.style.top = `clamp(0px, ${start.top + dy}px, 100% - ${orb.offsetHeight}px)`;
  };
  orb.onlostpointercapture = () => { start = null; };
  orb.onclick = e => { if (!dragged || !e.detail) open(); };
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
    reloadCommands().catch(error => { loading.textContent = error.message; });
  });
  q("#settings").onclick = () => view("settings", () =>
    showSettings(editor, store, { node, button, refresh, status, localOnly: session.localOnly })
      .catch(error => status(error.message, "error")));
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
    pick(host, q("#box"), q("#cancel"), selected => {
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

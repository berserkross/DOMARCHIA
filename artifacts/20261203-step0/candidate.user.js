// ==UserScript==
// @name         DOMARCHIA Step 0 · 候选库验收
// @version      0.1
// @match        http://127.0.0.1:18761/*
// @require      https://update.greasyfork.org/scripts/564901/1760689/CKUI.js
// @require      https://cdn.jsdelivr.net/npm/@bw-ui/command-palette@1.0.3/dist/bw-command-palette.min.js
// @grant        none
// @noframes
// ==/UserScript==
(async () => {
  "use strict";
  const orb = document.createElement("button");
  orb.textContent = "打开测试命令";
  const mount = document.createElement("div");
  const shell = document.createElement("div");
  shell.append(orb, mount);
  if (typeof ckui === "undefined") {
    // 仅供依赖分项诊断，原生根的结果不能计为 CKUI 验收通过。
    const host = document.body.appendChild(document.createElement("div"));
    host.attachShadow({ mode: "open" }).append(shell);
    shell.dataset.shell = "diagnostic";
  } else {
    const panel = ckui.floatWindow({
      title: "DOMARCHIA", content: shell, shadow: true, draggable: true
    });
    await panel.show();
    shell.dataset.shell = "ckui";
  }
  const root = orb.getRootNode();
  if (!(root instanceof ShadowRoot)) throw new Error("主球未挂入 ShadowRoot");
  root.host.id = "step0-candidate";
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "https://cdn.jsdelivr.net/npm/@bw-ui/command-palette@1.0.3/dist/bw-command-palette.min.css";
  root.append(css);
  const palette = new BWCommandPalette({ trigger: false });
  palette.mount(mount);
  const record = (id) => { shell.dataset.executed = id; };
  palette.setCommands([
    { id: "alpha", label: "Alpha", action: () => record("alpha") },
    { id: "beta", label: "Beta", action: () => record("beta") }
  ]);
  orb.addEventListener("click", () => palette.open());
})();

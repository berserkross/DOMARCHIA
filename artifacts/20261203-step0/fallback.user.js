// ==UserScript==
// @name         DOMARCHIA Step 0 · 同根悬浮球
// @version      0.1
// @match        http://127.0.0.1:18761/*
// @grant        none
// @noframes
// ==/UserScript==
(() => {
  "use strict";
  const host = document.body.appendChild(document.createElement("div"));
  host.id = "step0-fallback";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    button,input,dialog { color:#17202a; font:16px system-ui; }
    #orb { position:fixed; right:18px; bottom:18px; width:52px; height:52px;
      border-radius:50%; touch-action:none; cursor:grab; z-index:1; }
    dialog { border:1px solid; border-radius:8px; } li { list-style:none; }
  </style><button id="orb" aria-label="打开命令">命令</button>
  <dialog aria-label="命令"><input aria-label="搜索命令"><ul></ul>
  <button id="close">关闭</button></dialog>`;
  const orb = root.querySelector("#orb");
  const dialog = root.querySelector("dialog");
  const input = root.querySelector("input");
  const list = root.querySelector("ul");
  const commands = ["Alpha", "Beta"];
  function render() {
    list.replaceChildren();
    for (const label of commands.filter(name => name.toLowerCase().includes(input.value.toLowerCase()))) {
      const item = list.appendChild(document.createElement("li"));
      const button = item.appendChild(document.createElement("button"));
      button.textContent = label;
      button.onclick = () => { host.dataset.executed = label; dialog.close(); };
    }
  }
  let start, dragged = false;
  orb.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    const box = orb.getBoundingClientRect();
    start = { x:event.clientX, y:event.clientY, left:box.left, top:box.top };
    dragged = false;
    orb.setPointerCapture(event.pointerId);
  };
  orb.onpointermove = event => {
    if (!event.isPrimary || !start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    dragged = true;
    Object.assign(orb.style, { left:start.left + dx + "px", top:start.top + dy + "px", right:"auto", bottom:"auto" });
  };
  orb.onlostpointercapture = () => { start = null; };
  orb.onclick = () => { if (!dragged) { input.value = ""; render(); dialog.showModal(); input.focus(); } };
  input.oninput = render;
  root.querySelector("#close").onclick = () => dialog.close();
})();

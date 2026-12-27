import { arcade, crest, glyph } from "./marks.js";
import { styles } from "./styles.js";

// Only fixed, locally authored content belongs here. All settings, command
// names and script sources are assigned through DOM properties in the views.
export const shell = `<style>${styles}</style>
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

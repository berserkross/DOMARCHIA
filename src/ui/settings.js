import { blocksEverySite } from "../core/blacklist.js";
import { showBackup } from "./backup.js";
import { siteWarning } from "./site-warning.js";
import { editNotice } from "./edit-conflict.js";

export function chooseWorld(parent, node, initial = "sandbox") {
  const select = node(node(parent, "label", "执行域 "), "select");
  for (const world of ["sandbox", "page"]) node(select, "option", world).value = world;
  select.value = initial;
  return select;
}

export async function showSettings(editor, store, { node, button, refresh, status, localOnly }) {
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
  const rules = () => patterns.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const guard = node(section, "div");
  let reviewed;
  const save = button(section, "保存黑名单", async () => {
    if (reviewed !== patterns.value) checkPatterns();
    if (save.disabled) return;
    const next = rules();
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
    warn(blocksEverySite(rules()));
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
  excluded.oninput = () => { feedback.textContent = ""; };
  function populateScope(scope) {
    mode.value = scope?.mode ?? "all";
    savedScope = scope ?? null;
    excluded.value = (scope?.exclude ?? []).join("\n");
    showRules();
  }
  populateScope(config.mediaScope);
  node(media, "small", localOnly ? "无代理版不向子页发送媒体请求。请确保已停用标准版并刷新页面。" :
    "只限制控制台的操作。网页仍可主动调用已注入的代理。");
  button(media, "保存媒体范围", async () => {
    const exclude = exclusions.hidden ? (savedScope?.exclude ?? []) :
      excluded.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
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
    node, button, refresh, status, localOnly,
    restored(config) {
      populateBlacklist(config.blacklist);
      scopeNotice.clear();
      populateScope(config.mediaScope);
    },
  });
}

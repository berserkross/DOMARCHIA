import { blocksEverySite } from "../core/blacklist.js";
import { showBackup } from "./backup.js";
import { siteWarning } from "./site-warning.js";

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
  const patterns = node(node(section, "label", "黑名单（每行一个域名或 URL 通配符）"), "textarea");
  patterns.value = config.blacklist.join("\n");
  const rules = () => patterns.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const guard = node(section, "div");
  let reviewed;
  const save = button(section, "保存黑名单", async () => {
    if (reviewed !== patterns.value) checkPatterns();
    if (save.disabled) return;
    refresh(await store.blacklist(rules()));
    checkPatterns();
    status("黑名单已保存，页面下次加载时生效");
  });
  save.id = "save-blacklist";
  const warn = siteWarning(guard, node, save, "ack-blacklist");
  function checkPatterns() {
    reviewed = patterns.value;
    warn(blocksEverySite(rules()));
  }
  patterns.oninput = checkPatterns;
  checkPatterns();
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
  excluded.oninput = () => { feedback.textContent = ""; };
  function populateScope(scope) {
    mode.value = scope?.mode ?? "all";
    savedRules = scope?.exclude ?? [];
    excluded.value = savedRules.join("\n");
    showRules();
  }
  populateScope(config.mediaScope);
  node(media, "small", localOnly ? "无代理版不向子页发送媒体请求。请确保已停用标准版并刷新页面。" :
    "只限制控制台的操作。网页仍可主动调用已注入的代理。");
  button(media, "保存媒体范围", async () => {
    const exclude = exclusions.hidden ? savedRules :
      excluded.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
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
  showBackup(section, store, {
    node, button, refresh, status, localOnly,
    restored(config) {
      patterns.value = config.blacklist.join("\n");
      checkPatterns();
      populateScope(config.mediaScope);
    },
  });
}

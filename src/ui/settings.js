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
  button(section, "保存黑名单", async () => {
    refresh(await store.blacklist(patterns.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean)));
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
  const backup = node(node(section, "label", "完整备份 JSON"), "textarea");
  backup.id = "backup-json";
  backup.spellcheck = false;
  button(section, "导出 JSON 文件", async () => {
    backup.value = JSON.stringify(await store.load(), null, 2);
    const url = URL.createObjectURL(new Blob([backup.value], { type: "application/json" }));
    const link = node(section, "a");
    link.href = url;
    link.download = localOnly ? "domarchia-noagent-backup.json" : "domarchia-backup.json";
    try { link.click(); } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    } catch (error) { status(error.message); }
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

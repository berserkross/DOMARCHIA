export function chooseWorld(parent, node, initial = "sandbox") {
  const select = node(node(parent, "label", "执行域 "), "select");
  for (const world of ["sandbox", "page"]) node(select, "option", world).value = world;
  select.value = initial;
  return select;
}

export async function showSettings(editor, store, { node, button, refresh, status }) {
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
  const backup = node(node(section, "label", "完整备份 JSON"), "textarea");
  backup.spellcheck = false;
  button(section, "导出 JSON 文件", async () => {
    backup.value = JSON.stringify(await store.load(), null, 2);
    const url = URL.createObjectURL(new Blob([backup.value], { type: "application/json" }));
    const link = node(section, "a");
    link.href = url;
    link.download = "domarchia-backup.json";
    try { link.click(); } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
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
    patterns.value = JSON.parse(text).blacklist.join("\n");
    status("完整配置已恢复，黑名单在下次加载时生效");
  });
}

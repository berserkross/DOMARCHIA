import { siteWarning } from "./site-warning.js";

const changeLabels = { add: "新增", edit: "修改", remove: "移除", reset: "还原内置" };
const fieldLabels = { kind: "命令类型", actionId: "动作", args: "参数", source: "源码", world: "执行域",
  name: "名称", enabled: "启用状态", group: "分组", icon: "图标" };

// Labels and rules come from external JSON. Keep the DOM text-only, including
// direction controls that could otherwise make an ID appear to belong to a name.
function isolate(value) {
  return value.replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "�");
}

function download(parent, node, text, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = node(parent, "a");
  link.href = url;
  link.download = filename;
  try { link.click(); } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function describeButtons(parent, node, summary) {
  const changes = summary.commands;
  const group = node(parent, "details");
  const counts = Object.entries(changeLabels).map(([key, label]) =>
    label + " " + changes.filter(item => item.change === key).length);
  node(group, "summary", "按钮 · " + counts.join(" / "));
  if (summary.orderChanged) node(group, "p", "备份中保留的命令顺序有变化。");
  if (!changes.length && !summary.orderChanged) node(group, "p", "按钮没有变化。");
  for (const entry of changes) {
    const row = node(group, "div", changeLabels[entry.change] + " ");
    node(row, "bdi", isolate(entry.name || entry.id));
    if (entry.name) node(row, "code", " " + entry.id);
    if (entry.actionId) node(row, "code", " → " + entry.actionId);
    if (entry.kind === "script" && entry.world) node(row, "strong", " · JS / " + entry.world);
    if (entry.danger) node(row, "span", " · 需确认");
    if (entry.enabled === false) node(row, "span", " · 已停用");
    if (entry.fields?.length) node(row, "small", "改动了" + entry.fields.map(key => fieldLabels[key]).join("、"));
  }
}

function describeRules(parent, node, name, rules) {
  const title = name + " · " + rules.before + " → " + rules.after + " 条";
  if (!rules.changed) return node(parent, "p", title + "（不变）");
  const group = node(parent, "details");
  node(group, "summary", title);
  for (const [label, lines] of [["新增", rules.added], ["移除", rules.removed]]) {
    for (const line of lines) node(node(group, "div", label + " "), "bdi", isolate(line));
  }
  if (!rules.added.length && !rules.removed.length) node(group, "p", "顺序或重复次数有变化。");
}

function confirmRestore(root, plan, node, localOnly, filename) {
  const { summary: s } = plan;
  const box = node(root, "dialog");
  box.id = "restore-preview";
  box.setAttribute("aria-labelledby", "restore-title");
  box.setAttribute("aria-describedby", "restore-notice");
  const header = node(box, "header");
  node(header, "strong", "核对备份变更").id = "restore-title";
  node(header, "small", localOnly ? "无代理版" : "标准版");
  const body = node(box, "article");
  const modes = { all: localOnly ? "顶层和同源" : "全部可达", top: "仅顶层", filter: "跳过指定 iframe" };
  const notice = node(body, "div");
  notice.id = "restore-notice";
  if (!s.changed) {
    notice.dataset.same = "true";
    notice.textContent = "与已保存的配置相同，无需替换。";
  } else {
    node(notice, "strong", "将整份替换当前配置，尚未写入。");
    if (s.blocked && !s.blocksEverySite) node(notice, "div", "恢复后，当前网址会在下次加载时被屏蔽。");
    if (s.blacklist.before && !s.blacklist.after) node(notice, "div", "启动黑名单将被清空。");
    if (s.legacy) node(notice, "div", "备份未指定媒体范围，将使用本版默认范围。");
    if (s.scripts || s.sensitiveActions) {
      node(notice, "div", "备份含高级 JS " + s.scripts + " 条（页面域 " + s.pageScripts +
        " 条），引用敏感动作 " + s.sensitiveActions + " 条。导入不会执行，运行仍需逐次确认。");
    }
  }
  describeButtons(body, node, s);
  describeRules(body, node, "启动黑名单", s.blacklist);
  node(body, "p", "媒体范围 · " + modes[s.modeBefore] + " → " + modes[s.modeAfter]);
  describeRules(body, node, "额外排除", s.exclude);
  if (localOnly) node(body, "small", "恢复配置不会开启跨源代理。");
  const footer = node(box, "footer");
  const cancel = node(footer, "button", s.changed ? "取消" : "关闭预览");
  cancel.id = "restore-cancel";
  cancel.autofocus = true;
  return new Promise(resolve => {
    function finish(approved) {
      if (box.open) box.close();
      box.remove();
      resolve(approved);
    }
    cancel.onclick = () => finish(false);
    box.addEventListener("close", () => finish(false), { once: true });
    if (s.changed) {
      const save = node(footer, "button", "备份原配置");
      save.id = "restore-save";
      save.onclick = event => {
        if (event.isTrusted) download(box, node, plan.original(), filename.replace("-backup", "-before-restore"));
      };
      const apply = node(footer, "button", "替换全部配置");
      apply.id = "restore-apply";
      if (s.blocksEverySite) siteWarning(notice, node, apply, "ack-restore");
      apply.onclick = event => {
        if (event.isTrusted && box.open && !apply.disabled) finish(true);
      };
    }
    box.showModal();
    cancel.focus();
  });
}

export function showBackup(section, store, { node, button, refresh, status, localOnly, restored }) {
  const root = section.getRootNode();
  const dialog = section.closest("dialog");
  const group = node(section, "fieldset");
  group.id = "backup";
  node(group, "legend", "备份与恢复");
  node(group, "small", "两版备份通用。切换前先导出，停用当前版本后再启用另一版，刷新页面后恢复。");
  const filename = localOnly ? "domarchia-noagent-backup.json" : "domarchia-backup.json";
  const backup = node(node(group, "label", "完整备份 JSON"), "textarea");
  backup.id = "backup-json";
  backup.spellcheck = false;
  let revision = 0;
  const active = ticket => ticket === revision && section.isConnected && dialog.open &&
    !dialog.dataset.conflict && !section.closest("[hidden]");
  backup.oninput = () => { revision++; };
  button(group, "导出 JSON 文件", async () => {
    const ticket = ++revision;
    const text = JSON.stringify(await store.load(), null, 2);
    if (!active(ticket)) return;
    backup.value = text;
    download(group, node, text, filename);
  });
  const file = node(node(group, "label", "从本机读取 JSON"), "input");
  file.type = "file";
  file.accept = ".json,application/json";
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    file.value = "";
    const ticket = ++revision;
    backup.value = "";
    try {
      const text = await selected.text();
      if (active(ticket)) backup.value = text;
    } catch (error) {
      if (active(ticket)) status(error.message);
    }
  };
  button(group, "预览恢复", async () => {
    if (root.querySelector("#restore-preview")) return;
    const text = backup.value, href = location.href;
    if (!text.trim()) throw new Error("请先读取或粘贴完整备份 JSON");
    const ticket = ++revision;
    const valid = () => active(ticket) && backup.value === text && href === location.href;
    const plan = await store.previewRestore(text, href);
    if (!valid()) return;
    status("");
    if (!await confirmRestore(root, plan, node, localOnly, filename)) {
      if (valid()) status("已退出预览，配置未写入");
      return;
    }
    const registry = await plan.apply(backup.value, valid);
    refresh(registry);
    restored(JSON.parse(text));
    status("完整配置已恢复，黑名单和媒体范围在下次加载时生效");
  });
}

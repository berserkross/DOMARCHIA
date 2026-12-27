import { EditConflict } from "../core/config.js";

function describe(value, field) {
  if (value === undefined) return field === "scope" ? "未设置，使用本版默认范围。" : "该命令已被删除。";
  if (field === "blacklist") return value.join("\n") || "黑名单为空。";
  if (field === "scope") {
    const mode = { all: "本版默认范围", top: "仅顶层媒体", filter: "跳过指定 iframe" };
    return [mode[value.mode], "保留的排除项", ...(value.exclude?.length ? value.exclude : ["无"])].join("\n");
  }
  // Preserve source line breaks. Labels and IDs remain separate from code.
  const { id, name, enabled, actionId, args, source, world, group, icon } = value;
  const lines = [id + " · " + (enabled ? "启用" : "停用") + " · " + world];
  for (const [label, text] of [["名称", name], ["分组", group], ["图标", icon]]) {
    if (text !== undefined) lines.push(label + "  " + JSON.stringify(text));
  }
  if (actionId) lines.push("动作  " + actionId, "参数  " + JSON.stringify(args));
  if (source !== undefined) lines.push("", source);
  return lines.join("\n");
}

export function editNotice(parent, node, field, reload) {
  const label = { blacklist: "启动黑名单", scope: "媒体范围", command: "这条命令" }[field];
  const box = node(parent, "section");
  box.id = "conflict-" + field;
  box.className = "edit-conflict";
  box.tabIndex = -1;
  box.setAttribute("role", "alert");
  function clear() {
    box.hidden = true;
    box.replaceChildren();
  }
  clear();
  function show(error, draft = true) {
    if (!(error instanceof EditConflict)) return false;
    clear();
    box.hidden = false;
    const removed = field === "command" && error.current === undefined;
    node(box, "strong", label + (removed ? "已被删除" : "已在别处修改") + "，本次未写入");
    if (draft) node(box, "div", "草稿仍在本页。重载前请先复制需要保留的内容。");
    if (!removed) {
      const details = node(box, "details");
      node(details, "summary", "查看冲突时已保存的内容");
      const current = node(details, "pre", describe(error.current, field));
      current.dir = "ltr";
      current.tabIndex = 0;
    }
    const target = field === "command" ? "重载按钮列表" : "重载此项";
    const action = node(box, "button", (draft ? "放弃草稿并" : "") + target);
    action.id = "reload-" + field;
    action.onclick = async event => {
      if (!event.isTrusted || action.disabled) return;
      action.disabled = true;
      try {
        await reload();
        if (action.isConnected) clear();
      } catch (failure) {
        if (action.isConnected) {
          action.disabled = false;
          action.title = failure.message;
          let hint = box.querySelector("small");
          if (!hint) hint = node(box, "small");
          hint.textContent = "重载失败，当前内容已保留。" + failure.message;
        }
      }
    };
    box.focus();
    return true;
  }
  return { show, clear };
}

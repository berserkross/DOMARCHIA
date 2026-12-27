// Editing the blacklist can also take away the page UI used to undo it.
// Make acknowledgement specific to the exact rules currently being saved.
export function siteWarning(parent, node, action, id) {
  const warning = node(parent, "div");
  warning.className = "site-warning";
  node(warning, "strong", "将屏蔽所有 HTTP 和 HTTPS 网页");
  node(warning, "div", "刷新或关闭所有已打开的页面后，可能无法再从面板撤销。请先备份。");
  const label = node(warning, "label");
  const check = node(label, "input");
  check.id = id;
  check.type = "checkbox";
  node(label, "span", "我仍要屏蔽全部网站");
  check.onchange = () => { action.disabled = !warning.hidden && !check.checked; };
  function reset(required) {
    warning.hidden = !required;
    check.checked = false;
    action.disabled = required;
  }
  reset(true);
  return reset;
}

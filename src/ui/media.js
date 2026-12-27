const stateText = {
  ack: "已响应", rejected: "已拒绝", "no-agent": "未收到代理回复", timeout: "响应超时",
  unsupported: "不可用", navigating: "导航中", unauthenticated: "无法校验", stale: "目标已失效",
  excluded: "按规则跳过", unverified: "来源未确认", inaccessible: "无法直接访问，已跳过"
};

function duration(seconds) {
  if (!seconds) return "时长未知";
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function mediaView(root, session, node) {
  const section = root.querySelector("#media");
  const targets = root.querySelector("#media-targets");
  const paths = root.querySelector("#media-paths");
  if (session.localOnly) paths.setAttribute("aria-label", "未处理的嵌入页");
  const clear = root.querySelector("#media-clear");
  const toggle = root.querySelector("#media-toggle");
  const scope = root.querySelector("#media-scope");
  const selected = new Set();

  function expand(open) {
    targets.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "收起" : "展开";
  }
  toggle.onclick = () => expand(targets.hidden);

  function updateScope() {
    session.targets = selected.size ? [...selected] : undefined;
    clear.disabled = !selected.size;
    const range = { all: session.localOnly ? "顶层和同源媒体" : "全部媒体",
      filter: "过滤后可达的媒体", top: "顶层媒体" };
    scope.textContent = selected.size ? "仅调整已选 " + selected.size + " 项" :
      "未勾选，将调整" + range[session.mode];
  }
  clear.onclick = () => {
    for (const box of targets.querySelectorAll("input")) box.checked = false;
    selected.clear();
    updateScope();
  };

  function renderItems(items) {
    selected.clear();
    updateScope();
    expand(true);
    targets.replaceChildren();
    let frame, group;
    for (const item of items) {
      if (frame !== item.frame) {
        frame = item.frame;
        group = node(targets, "fieldset");
        group.dataset.frame = frame;
        node(group, "legend", frame ? "iframe " + frame : "顶层页面");
        if (item.hint === "blacklist-referrer") {
          node(group, "small", "该 iframe 的来源页命中黑名单，仅提示").className = "hint";
        }
      }
      const row = node(group, "label");
      const box = node(row, "input");
      box.type = "checkbox";
      box.dataset.kind = item.kind;
      box.onchange = () => {
        if (box.checked) selected.add(item);
        else selected.delete(item);
        updateScope();
      };
      node(row, "span", [item.kind === "video" ? "视频" : "音频",
        duration(item.durationSec), item.paused ? "已暂停" : "播放中"].join(" · "));
    }
    if (!items.length) node(targets, "span", "未找到媒体，待页面加载后重试");
    targets.scrollTop = 0;
    root.querySelector("#media-selection").hidden = false;
  }

  return result => {
    if (result.type === "media:list") renderItems(result.items);
    paths.replaceChildren();
    for (const { frame, path, state, count, code, stale } of result.diagnostics) {
      const detail = [`iframe ${frame}`, path === "none" ? "未发送" : path, stateText[state]];
      if (count !== undefined) detail.push(count + " 项");
      if (stale) detail.push(stale + " 项已失效");
      if (code) detail.push(code);
      const row = node(paths, "div", detail.join(" · "));
      Object.assign(row.dataset, { frame, path, state });
      if (count !== undefined) row.dataset.count = count;
    }
    paths.hidden = !paths.childElementCount;
    section.hidden = paths.hidden && root.querySelector("#media-selection").hidden;
  };
}

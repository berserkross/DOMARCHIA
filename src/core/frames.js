import { createMediaIndex } from "./media.js";
import { mediaPolicy } from "./media-scope.js";
import { httpOrigin, parseReply, validRate } from "./media-protocol.js";
import { collect, collectList } from "./frame-collect.js";

export { collect, collectList };

export function nextNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

// ADR 0007, step 0. No source fallback for an unknown manager or version.
function verifiedSource() {
  if (typeof GM_info === "undefined") return false;
  const versions = { Tampermonkey: "5.5.0", Violentmonkey: "2.50.0", ScriptCat: "1.5.2" };
  return typeof GM_info.version === "string" && versions[GM_info.scriptHandler] === GM_info.version;
}

export function send(win, frame, request, receive, allowSource = verifiedSource, targetOrigin = "*") {
  if (!frame || win.location.origin === "null") return;
  function accept(event) {
    const reply = parseReply(event.data, request);
    if (reply) receive(reply);
  }

  // An isolated port captures the frame + nonce for this request only.
  let channel;
  try {
    channel = new MessageChannel();
    channel.port1.onmessage = accept;
    frame.postMessage(request, targetOrigin, [channel.port2]);
    return { path: "port", cancel: () => channel.port1.close() };
  } catch {
    channel?.port1.close();
    channel?.port2.close();
    if (!allowSource()) return;
  }

  function onMessage(event) {
    if (event.source === frame && event.isTrusted !== false &&
        (targetOrigin === "*" || event.origin === targetOrigin)) accept(event);
  }
  const cancel = () => win.removeEventListener("message", onMessage);
  win.addEventListener("message", onMessage);
  try {
    frame.postMessage(request, targetOrigin);
    return { path: "source", cancel };
  } catch { cancel(); }
}

export function referrerHints(patterns) {
  const origins = new Set();
  for (const pattern of patterns) {
    const origin = httpOrigin(pattern);
    if (origin && (pattern === origin || pattern === origin + "/")) origins.add(origin);
  }
  return origin => origins.has(origin) ? "blacklist-referrer" : undefined;
}

function describe(message, rows, stale = 0) {
  if (stale) message += "；" + stale + " 个目标已失效，请刷新媒体列表";
  if (!rows?.length) return message;
  const count = state => rows.filter(row => row.state === state).length;
  if (count("excluded")) message += `；按规则跳过 ${count("excluded")} 个 iframe`;
  if (count("unverified")) message += `；${count("unverified")} 个 iframe 来源未确认`;
  rows = rows.filter(row => row.state !== "excluded" && row.state !== "unverified");
  if (!rows.length) return message;
  const paths = path => rows.filter(row => row.path === path).length;
  const ok = count("ack"), errors = count("rejected") + count("stale");
  message += `；跨源 frame ${ok + errors} 个已响应（${ok} 成功 / ${errors} 错误），` +
    `${count("timeout") + count("no-agent")} 个未响应，${count("unauthenticated")} 个无法校验`;
  if (count("navigating")) message += `，${count("navigating")} 个导航中`;
  return message + `；路径：端口 ${paths("port")} / 回退 ${paths("source")} / 不可用 ${paths("none")}`;
}

function contact(child, frame, policy) {
  let win;
  try { win = child.contentWindow; } catch { /* detached */ }
  const source = { frame, win, state: win ? undefined : "unsupported" };
  if (win && policy.mode === "filter") {
    const opaque = child.hasAttribute?.("sandbox") && !child.sandbox.contains("allow-same-origin");
    const origin = opaque ? "" : httpOrigin(child.src);
    if (!origin) source.state = "unverified";
    else if (policy.excludes(origin)) source.state = "excluded";
    else source.targetOrigin = origin;
  }
  return source;
}

export function createTopSession(blacklist, win = window, scope) {
  const policy = mediaPolicy(blacklist, scope);
  const index = createMediaIndex(policy, contact);
  // Keep the delivery restriction local to this selection and out of the UI.
  const listedOrigins = new WeakMap();
  const hint = referrerHints(blacklist);
  const session = {
    frames: { list, rate }, targets: undefined, nextNonce, collect, collectList,
    mode: policy.mode,
    send: (frame, packet, receive, targetOrigin) => send(win, frame, packet, receive, verifiedSource, targetOrigin)
  };

  function request(type, rate) {
    return (source, receive) => {
      const nonce = session.nextNonce();
      const packet = { ns: "domarchia", v: 1, type, nonce };
      if (type === "media:list") source.listNonce = nonce;
      else {
        packet.rate = rate;
        if (source.targets) {
          packet.targets = source.targets;
          packet.listNonce = source.listNonce;
        }
      }
      return session.send(source.win, packet, receive, source.targetOrigin);
    };
  }

  async function list() {
    const { local, remote } = index.scan(win.document);
    const items = index.list(local);
    const replies = await session.collectList(remote, request("media:list"));
    for (const { source, referrerOrigin, ...item } of replies.items) {
      const entry = { ...item, frame: source.frame, listNonce: source.listNonce, hint: hint(referrerOrigin) };
      if (source.targetOrigin) listedOrigins.set(entry, source.targetOrigin);
      items.push(entry);
    }
    items.sort((a, b) => a.frame - b.frame);
    const message = describe("找到 " + items.length + " 个媒体元素", replies.diagnostics);
    return { type: "media:list", items, message, diagnostics: replies.diagnostics ?? [] };
  }

  async function rate(value, targets) {
    if (!validRate(value)) throw new Error("倍速参数无效");
    const { local, remote } = index.scan(win.document);
    const groups = new Map();
    for (const item of targets ?? []) {
      if (!groups.has(item.frame)) groups.set(item.frame, []);
      groups.get(item.frame).push(item);
    }

    // Validate every selection before making even a local write. A frame
    // changing from local to remote (or vice versa) invalidates old IDs.
    const contacts = [];
    for (const source of remote) {
      if (targets) {
        const selected = groups.get(source.frame);
        if (!selected?.[0].listNonce || source.state) continue;
        if (source.targetOrigin && selected.some(item => listedOrigins.get(item) !== source.targetOrigin)) continue;
        if (selected.length > 100) throw new Error("每个跨源 iframe 最多选择 100 项");
        source.targets = selected.map(item => item.id);
        source.listNonce = selected[0].listNonce;
        groups.delete(source.frame);
      }
      contacts.push(source);
    }
    let count = 0, stale = 0;
    for (const group of local) {
      const selected = groups.get(group.frame);
      if (targets && (!selected || selected[0].listNonce)) continue;
      const changes = index.apply([group], value, selected?.map(item => item.id));
      count += changes.count;
      stale += changes.stale;
      groups.delete(group.frame);
    }
    for (const missing of groups.values()) stale += missing.length;
    const replies = await session.collect(contacts, request("media:rate", value));
    count += replies.mediaCount;
    stale += replies.stale;
    const message = describe("已调整 " + count + " 个媒体元素", replies.diagnostics, stale);
    return { type: "media:rate", message, count, stale, diagnostics: replies.diagnostics ?? [] };
  }

  return session;
}

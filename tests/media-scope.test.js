import test from "node:test";
import assert from "node:assert/strict";
import { configStore } from "../src/core/config.js";
import { createTopSession, send, collectList, nextNonce } from "../src/core/frames.js";
import { mediaPolicy, validateMediaScope } from "../src/core/media-scope.js";

const filter = (...exclude) => ({ mode: "filter", exclude });
const media = () => ({ localName: "video", duration: 15, paused: true, playbackRate: 1 });
const doc = (URL, children = []) => ({
  URL, player: media(),
  querySelectorAll(selector) { return selector === "iframe" ? children : [this.player]; }
});
const top = document => ({ document, location: { origin: "https://top.example" } });

test("域名按标签边界匹配，完整来源保留协议和端口，忽略顶层路径与通配符", () => {
  const policy = mediaPolicy(["site.example", "https://assets.example:8443/", "*://*/private/*",
    "https://keep.example/a", "about:*"], filter("排除.example", "https://CDN.Example:443"));
  for (const origin of ["https://site.example", "http://video.site.example:8080", "https://SITE.example.",
    "https://assets.example:8443", "https://排除.example", "https://cdn.example"]) {
    assert.equal(policy.excludes(new URL(origin).origin), true, origin);
  }
  for (const origin of ["https://site.example.evil", "https://notsite.example",
    "http://assets.example:8443", "https://sub.assets.example:8443", "https://assets.example",
    "https://keep.example", "http://cdn.example"]) assert.equal(policy.excludes(origin), false, origin);
});

test("导入非法范围或规则时不写入，旧备份仍按全部可达执行", async () => {
  const original = { schemaVersion: 1, commands: [], blacklist: [] };
  let config = original, writes = 0;
  const store = configStore([], async () => config, async (_, value) => { config = value; writes++; });
  for (const invalid of [null, { mode: "all" }, { mode: "never", exclude: [] }, { ...filter(), extra: true },
    ...["", "   ", 1, "a..b", "*.test", "https://user@host", "http://a/path", "https://a?x", "https://a:/",
      "example.org:8080", "file:///a", "javascript:alert(1)", "https://host:65536", "https://a#"].map(x => filter(x))]) {
    await assert.rejects(store.restore(JSON.stringify({ ...original, mediaScope: invalid })));
  }
  assert.throws(() => validateMediaScope(filter("one.test", "bad/path")), /第 2 条/);
  assert.equal(writes, 0);
  await store.mediaScope(filter("site.example"));
  await store.blacklist(["test.example"]);
  assert.deepEqual((await store.load()).mediaScope, filter("site.example"));
  await store.restore(JSON.stringify(original));
  assert.equal(mediaPolicy([], config.mediaScope).mode, "all");
  assert.equal(writes, 3);
});

test("仅顶层模式不枚举子窗口，列出与调速共用范围", async () => {
  const root = doc("https://top.example");
  root.querySelectorAll = query => {
    assert.equal(query, "video,audio");
    return [root.player];
  };
  const { frames } = createTopSession([], top(root), { mode: "top", exclude: ["blocked.test"] });
  const { items } = await frames.list();
  assert.equal(items.length, 1);
  assert.equal((await frames.rate(1.5, items)).count, 1);
  assert.equal(root.player.playbackRate, 1.5);
});

test("过滤模式跳过同源命中子树和未确认来源，不生成 nonce 或接触代理", async () => {
  const blocked = doc("https://top.example/frame", [{ get contentWindow() { throw new Error("not reached"); } }]);
  const unknown = { contentDocument: null, contentWindow: {}, src: "data:text/html,media" };
  const root = doc("https://top.example/home", [
    { contentDocument: blocked }, { contentDocument: doc("about:srcdoc") },
    { ...unknown, src: "https://sub.deny.example/secret" }, unknown,
    { ...unknown, src: "https://opaque.example", hasAttribute: () => true, sandbox: { contains: s => s === "allow-scripts" } }
  ]);
  const session = createTopSession(["https://top.example"], top(root), filter("deny.example"));
  let requests = 0;
  session.nextNonce = () => { requests++; return nextNonce(); };
  assert.equal((await session.frames.list()).items.length, 1);
  const result = await session.frames.rate(2);
  assert.equal(result.count, 1);
  assert.equal(blocked.player.playbackRate, 1);
  assert.equal(requests, 0);
  assert.deepEqual(result.diagnostics.map(d => d.state), ["excluded", "excluded", "excluded", "unverified", "unverified"]);
  assert.match(result.message, /跳过 3 个/);
});

test("跨源过滤只发送到声明来源，不携带 URL、规则或页面配置", async () => {
  const sent = [];
  const contentWindow = {
    postMessage(packet, origin, ports) {
      sent.push({ packet, origin });
      ports[0].postMessage({ ns: "domarchia", v: 1, type: packet.type + ":result", nonce: packet.nonce,
        ok: true, count: 1, stale: 0, items: [{ id: "m1", kind: "video", durationSec: 1, paused: true }] });
      ports[0].close();
    }
  };
  const child = { contentWindow, src: "https://media.example:8443/path?q=private" };
  const root = doc("https://top.example", [child]);
  const { frames } = createTopSession(["bank.example"], top(root), filter("secret.example"));
  const { items } = await frames.list();
  await frames.rate(1.2, [items[1]]);
  child.src = "https://other.example";
  const result = await frames.rate(1.2, [items[1]]);
  assert.deepEqual([result.count, result.stale], [0, 1]);
  assert.doesNotMatch(JSON.stringify(items), /media\.example|private/);
  assert.deepEqual(sent.map(s => s.origin), ["https://media.example:8443", "https://media.example:8443"]);
  for (const { packet } of sent) assert.doesNotMatch(JSON.stringify(packet), /https|private|bank|secret|exclude|mediaScope/);
});

test("过滤模式受限投递无回复单列未确认，窗口回退严格核对来源", async () => {
  const source = { frame: 1, targetOrigin: "https://cdn.example" };
  for (const path of ["source", "port"]) {
    const result = await collectList([source], () => ({ path }), 1, fn => fn());
    assert.deepEqual(result.unverified, [source]);
    assert.equal(result.noAgents.length + result.timeouts.length, 0);
  }
  let handler, replies = 0;
  const win = { location: { origin: "https://top.example" }, addEventListener(_, fn) { handler = fn; },
    removeEventListener() { handler = null; } };
  const frame = { postMessage(packet, origin, ports) {
    assert.equal(origin, source.targetOrigin);
    if (ports) throw new Error("transfer failed");
  } };
  const request = { ns: "domarchia", v: 1, type: "media:list", nonce: nextNonce() };
  const channel = send(win, frame, request, () => replies++, () => true, source.targetOrigin);
  const data = { ...request, type: "media:list:result", ok: true, items: [] };
  handler({ source: frame, data, origin: "https://other.example" });
  assert.equal(replies, 0);
  handler({ source: frame, data, origin: source.targetOrigin });
  assert.equal(replies, 1);
  channel.cancel();
  assert.equal(handler, null);
});

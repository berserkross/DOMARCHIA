import assert from "node:assert/strict";
import test from "node:test";
import { definitions } from "../src/commands/builtin.js";
import { execute } from "../src/core/execute.js";
import { createRegistry } from "../src/core/registry.js";
import { startFrameAgent } from "../src/core/frame-agent.js";
import { collect, collectList, createTopSession } from "../src/core/frames.js";

const immediate = fn => fn();
const success = { ok: true, count: 1, stale: 0 };

test("没有跨源目标时不发送也不启动计时器", async () => {
  const empty = { rejected: [], noAgents: [], timeouts: [], unsupported: [], navigating: [] };
  const unexpected = () => assert.fail("unexpected work");
  assert.deepEqual(await collect([], unexpected, 800, unexpected), { ...empty, acked: [], mediaCount: 0, stale: 0 });
  assert.deepEqual(await collectList([], unexpected, 800, unexpected), { ...empty, items: [] });
});

test("聚合按发送路径区分未响应、拒收、导航与无法校验，忽略重复和迟到回复", async () => {
  const sources = [
    { answer: success }, { answer: { ok: false, code: "internal" } }, {},
    { path: "source" }, { state: "unsupported" }, { state: "navigating" },
    { state: "unauthenticated" }, { answer: { ok: false, code: "stale" }, targets: ["m1", "m2"] }
  ];
  let calls = 0, closed = 0, late;
  const result = await collect([...sources, sources[0]], (source, reply) => {
    calls++;
    if (source.answer) {
      reply(source.answer);
      reply({ ...success, count: 100 });
    } else late = reply;
    return { path: source.path ?? "port", cancel() { closed++; } };
  }, 800, (fn, ms) => { assert.equal(ms, 800); fn(); });
  late(success);
  assert.equal(calls, 5);
  assert.equal(closed, 5);
  assert.deepEqual(result.acked, [sources[0]]);
  assert.equal(result.mediaCount, 1);
  assert.equal(result.stale, 2);
  assert.equal(result.rejected[0].code, "internal");
  assert.deepEqual(result.noAgents, [sources[2]]);
  assert.deepEqual(result.timeouts, [sources[3]]);
  assert.deepEqual(result.unsupported, [sources[4]]);
  assert.deepEqual(result.navigating, [sources[5]]);
  assert.deepEqual(result.unauthenticated, [sources[6]]);
});

test("非法计数独立拒绝，不能累加到其他 frame 的成功数", async () => {
  const sources = [{ count: 10001 }, { count: -1 }, { stale: 1.1 }, { count: 9000, stale: 1001 },
    { count: 5, targets: ["m1"] }, { count: NaN }, { count: 9999, stale: 1 }];
  const result = await collect(sources, (source, reply) => {
    reply({ ...success, ...source });
    return { path: "port" };
  }, 5, immediate);
  assert.equal(result.rejected.length, 6);
  assert.ok(result.rejected.every(row => row.count === 0 && row.code === "bad-count"));
  assert.equal(result.mediaCount, 9999);
  assert.equal(result.stale, 1);
});

test("列表聚合保留来源，逐项过滤并单列坏列表和两种超时", async () => {
  const item = { id: "m1", kind: "audio", paused: false, durationSec: 5 };
  const sources = [{ items: [{}, item] }, { items: [item] }, { items: Array(1001) },
    { items: {} }, { ok: false, code: "identity" }, {}, { path: "source" }];
  const result = await collectList(sources, (source, reply) => {
    if (source.items || source.ok === false) {
      reply({ ok: true, ...source });
      reply({ ok: true, items: [item] });
    }
    return { path: source.path ?? "port" };
  }, 100, immediate);
  assert.deepEqual(result.items.map(row => row.source), sources.slice(0, 2));
  assert.deepEqual(result.rejected.map(row => row.code), ["bad-items", "bad-items", "identity"]);
  assert.deepEqual(result.noAgents, [sources[5]]);
  assert.deepEqual(result.timeouts, [sources[6]]);
});

function media(localName = "video") {
  return { localName, paused: true, duration: NaN, playbackRate: 1 };
}

function page(elements = [], frames = []) {
  return {
    URL: "https://media.example/", referrer: "https://host.example/a", elements, frames,
    querySelectorAll(selector) { return selector === "iframe" ? this.frames : this.elements; }
  };
}

const topPage = document => ({ document, location: { origin: "https://host.example" } });

function remote(top, document) {
  const messages = [];
  let listener;
  const child = {
    document, top, addEventListener(_, onMessage) { listener = onMessage; },
    postMessage(data, origin, ports) {
      assert.equal(origin, "*");
      messages.push(data);
      listener({ data, ports, source: top, origin: top.location.origin });
    }
  };
  startFrameAgent(child);
  return { contentWindow: child, contentDocument: null, messages, navigate(doc) {
    child.document = doc;
    startFrameAgent(child);
  } };
}

test("同源扫描深度有限，跳过循环，导航中的空文档不计成功", async () => {
  const docs = Array.from({ length: 10 }, () => page([media()]));
  docs.forEach((doc, index) => {
    if (index) docs[index - 1].frames.push({ contentDocument: doc });
  });
  docs[1].frames.push({ contentDocument: docs[0] });
  docs[0].frames.push({ contentDocument: { URL: "about:blank" }, hasAttribute: () => false, src: "https://loading.example" });
  const session = createTopSession([], topPage(docs[0]));
  const result = await session.frames.rate(2);
  assert.equal(result.count, 9);
  assert.equal(docs[9].elements[0].playbackRate, 1);
  assert.equal(result.diagnostics[0].state, "navigating");
  assert.match(result.message, /导航中/);
});

test("真实端口连接代理，同源嵌套与首层跨源分别生效，不向下一跨源层转发", async () => {
  const [a, b, c, d, e] = Array.from({ length: 5 }, () => media());
  const nested = page([b]);
  const top = topPage(page([a], [{ contentDocument: nested }]));
  const unreachable = remote(top, page([e]));
  const cross = remote(top, page([c], [{ contentDocument: page([d]) }, unreachable]));
  nested.frames.push(cross);
  const session = createTopSession(["https://host.example"], top);
  const { items, diagnostics } = await session.frames.list();
  assert.deepEqual(items.map(row => row.frame), [0, 1, 2, 2]);
  assert.equal(items[2].hint, "blacklist-referrer");
  assert.equal(diagnostics[0].path, "port");
  assert.equal(diagnostics[0].state, "ack");
  const selected = await session.frames.rate(2, [items[1], items[3]]);
  assert.equal(selected.count, 2);
  assert.deepEqual([a, b, c, d, e].map(player => player.playbackRate), [1, 2, 1, 2, 1]);
  assert.deepEqual(cross.messages[1].targets, [items[3].id]);
  assert.equal(cross.messages[1].listNonce, cross.messages[0].nonce);
  assert.notEqual(cross.messages[1].nonce, cross.messages[0].nonce);
  assert.equal((await session.frames.rate(3)).count, 4);
  assert.equal("targets" in cross.messages[2], false);
  assert.equal(unreachable.messages.length, 0);
  assert.equal((await session.frames.rate(1, [])).count, 0);
  assert.equal(cross.messages.length, 3);
});

test("同名媒体在删除、跨源导航、重新列出、整帧移除后都不会接手旧选择", async () => {
  const top = topPage(page([media()]));
  const frame = remote(top, page([media()]));
  top.document.frames.push(frame);
  const { frames } = createTopSession([], top);
  const first = await frames.list();
  const player = media(), replacement = media();
  top.document.elements = [player];
  frame.navigate(page([replacement]));
  const second = await frames.list();
  assert.equal(first.items[1].id, second.items[1].id);
  const old = await frames.rate(3, first.items);
  assert.equal(old.count, 0);
  assert.equal(old.stale, 2);
  assert.equal(replacement.playbackRate, 1);
  assert.equal(player.playbackRate, 1);
  assert.equal((await frames.rate(2, second.items)).count, 2);
  top.document.frames.length = 0;
  assert.equal((await frames.rate(4, [second.items[1]])).stale, 1);
  assert.equal(replacement.playbackRate, 2);
});

test("改变来源、空来源与单个播放器拒写都不会导致成功数虚高", async () => {
  const player = media(), refused = Object.freeze(media());
  const child = { contentDocument: page([player]) };
  const top = topPage(page([refused], [child]));
  const { frames } = createTopSession([], top);
  const { items } = await frames.list();
  Object.assign(child, remote(top, page([media()])));
  assert.equal((await frames.rate(1.5, [items[1]])).stale, 1);
  top.location.origin = "null";
  const all = await frames.rate(3);
  assert.equal(all.count, 0);
  assert.equal(all.diagnostics[0].state, "unsupported");
  assert.equal(child.messages.length, 0);
});

test("跨源目标全被删除时不显示成功，referrer 不可读也能重新选择", async () => {
  const top = topPage(page());
  const doc = page([media()]);
  Object.defineProperty(doc, "referrer", { get() { throw new Error("not exposed"); } });
  top.document.frames.push(remote(top, doc));
  const { frames } = createTopSession(["https://host.example"], top);
  const first = await frames.list();
  assert.equal(first.items[0].hint, undefined);
  doc.elements = [media()];
  const removed = await frames.rate(3, first.items);
  assert.equal(removed.count, 0);
  assert.equal(removed.stale, 1);
  assert.equal(removed.diagnostics[0].state, "stale");
  assert.match(removed.message, /0 成功/);
  assert.equal(doc.elements[0].playbackRate, 1);
  assert.equal((await frames.rate(2, (await frames.list()).items)).count, 1);
  assert.equal(doc.elements[0].playbackRate, 2);
});

test("跨源选项超限时先拒绝整个操作，不产生部分写入", async () => {
  const top = topPage(page([media()]));
  top.document.frames.push(remote(top, page(Array.from({ length: 101 }, () => media()))));
  const { frames } = createTopSession([], top);
  const { items } = await frames.list();
  await assert.rejects(frames.rate(2, items), /最多选择 100/);
  assert.equal(top.document.elements[0].playbackRate, 1);
});

test("禁止脚本的沙箱既不直接改写，也不向已注入的代理发送请求", async () => {
  const player = media();
  const top = topPage(page());
  const cross = remote(top, page([media()]));
  const restrictions = { hasAttribute: key => key === "sandbox", sandbox: { contains: () => false } };
  top.document.frames.push({ contentDocument: page([player]), ...restrictions }, Object.assign(cross, restrictions));
  const { frames } = createTopSession([], top);
  assert.equal((await frames.list()).items.length, 0);
  const change = await frames.rate(3);
  assert.equal(change.count, 0);
  assert.equal(player.playbackRate, 1);
  assert.equal(cross.messages.length, 0);
  assert.ok(change.diagnostics.every(row => row.path === "none" && row.state === "unsupported"));
});

test("内置命令与自定义动作复用同一会话，选择不会进入用户参数", async () => {
  const registry = createRegistry(definitions, { schemaVersion: 1, blacklist: [], commands: [
    { id: "user:fast", kind: "action", actionId: "media:rate", args: { rate: 2.5 } }
  ] });
  const session = createTopSession([], topPage(page([media(), media("audio")])));
  const run = (id, args) => execute(id, registry, args, {}, () => true, undefined, session);
  const list = await run("media:list");
  session.targets = [list.items[1]];
  assert.equal((await run("user:fast")).count, 1);
  assert.equal((await run("media:rate", { targets: [] })).count, 1);
  await assert.rejects(run("media:rate", { rate: 0 }), /倍速参数无效/);
  assert.deepEqual(registry.get("user:fast").args, { rate: 2.5 });
});

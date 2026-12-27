import assert from "node:assert/strict";
import test from "node:test";
import { startFrameAgent } from "../src/core/frame-agent.js";
import { validateRequest, parseReply, cleanItems } from "../src/core/media-protocol.js";
import { nextNonce, referrerHints, send } from "../src/core/frames.js";

const list = { ns: "domarchia", v: 1, type: "media:list", nonce: "a".repeat(32) };
const rate = { ...list, type: "media:rate", rate: 2 };
const item = { id: "m1", kind: "video", durationSec: 10, paused: true };
const result = { ...list, type: "media:list:result", ok: true, items: [item] };

test("每次请求使用独立 16 字节 nonce，信封错误与超范围倍速静默丢弃", () => {
  const ids = new Set(Array.from({ length: 64 }, nextNonce));
  assert.equal(ids.size, 64);
  for (const nonce of ids) assert.match(nonce, /^[0-9a-f]{32}$/);
  for (const value of [undefined, null, 1, {}, { ...list, ns: "other" }, { ...list, type: "eval" },
    { ...list, v: "1" }, { ...list, rate: 1 }, { ...list, targets: [] }, { ...list, listNonce: list.nonce },
    { ...rate, nonce: "g".repeat(32) }, { ...rate, listNonce: "short", targets: ["m1"] }]) {
    assert.equal(validateRequest(value), undefined);
  }
  for (const n of [NaN, Infinity, "2", 0.249, 4.001, -1]) assert.equal(validateRequest({ ...rate, rate: n }), undefined);
  for (const n of [0.25, 2, 4]) assert.equal(validateRequest({ ...rate, rate: n }), "ok");
});

test("非法目标与省略目标严格区分，空数组不会调整全部", () => {
  for (const targets of [null, "m1", {}, new Array(1), ["video"], ["m1234567"], [2], Array(101).fill("m1")]) {
    assert.equal(validateRequest({ ...rate, targets }), "bad-targets");
  }
  for (const targets of [[], ["m1", "m999999"], Array(100).fill("m1")]) {
    assert.equal(validateRequest({ ...rate, targets }), "ok");
  }
});

test("仅采纳对应请求的合规回复，限制计数并隔离协议错误码", () => {
  for (const patch of [{ ns: "" }, { v: 2 }, { nonce: nextNonce() }, { ok: 1 }, { type: "media:rate:result" },
    { ok: false, code: "internal" }, { ok: false, items: [], code: "stale" }]) {
    assert.equal(parseReply({ ...result, ...patch }, list), undefined);
  }
  const good = { ...result, type: "media:rate:result", count: 1, stale: 2 };
  assert.deepEqual(parseReply(good, rate), { ok: true, count: 1, stale: 2 });
  for (const patch of [{ count: -1 }, { stale: 0.2 }, { count: 9999 }, { count: "2" },
    { ok: false, code: "stale" }, { ok: false, count: 0, code: "bad-count" }]) {
    assert.equal(parseReply({ ...good, ...patch }, rate), undefined);
  }
  assert.deepEqual(parseReply({ ...good, ok: false, count: 0, code: "stale" }, rate), { ok: false, code: "stale" });
});

test("列表逐项剔除非法数据，去重且不保留额外页面字段", () => {
  assert.deepEqual(cleanItems([null, {}, { ...item, kind: "iframe" }, { ...item, id: "bad" },
    { ...item, durationSec: 86401 }, { ...item, durationSec: 0.1 }, { ...item, paused: 0 },
    { ...item, src: "private", title: "secret" }, item]), [item]);
  assert.equal(cleanItems(Array(1001).fill(item)), null);
  assert.equal(cleanItems("not an array"), null);
});

test("referrer 只接受规范的 HTTP(S) origin，按含端口的精确来源提示", () => {
  const origin = "https://video.example:9090";
  const hint = referrerHints([origin, "https://test.example/", "https://a.example/*", "https://b.example/private"]);
  assert.equal(hint(origin), "blacklist-referrer");
  assert.equal(hint("https://test.example"), "blacklist-referrer");
  for (const value of ["https://video.example", "https://a.example", "https://b.example", ""]) assert.equal(hint(value), undefined);
  for (const referrerOrigin of [origin + "/path", origin + "?q", origin + "#hash", "data:text/html,a", "null", null]) {
    assert.equal(parseReply({ ...result, referrerOrigin }, list).referrerOrigin, "");
  }
  assert.equal(parseReply({ ...result, referrerOrigin: origin }, list).referrerOrigin, origin);
});

test("代理拒绝兄弟窗口、畸形包与非法目标，只回复最小元数据和本页结果", () => {
  const video = { localName: "video", paused: true, duration: 10.2, playbackRate: 1, src: "secret" };
  const doc = { referrer: "https://host.test/path?secret=1", querySelectorAll: s => s === "iframe" ? [] : [video] };
  const replies = [];
  const top = { postMessage: (data, origin) => replies.push([data, origin]) };
  let listener;
  startFrameAgent({ document: doc, top, postMessage() {}, addEventListener(type, fn) { listener = fn; } });
  const event = { source: top, origin: "https://host.test", ports: [{ postMessage: data => replies.push(data), close() {} }] };
  listener({ ...event, data: rate, source: {} });
  listener({ ...event, data: rate, isTrusted: false });
  listener({ ...event, data: { ...rate, rate: 9 } });
  listener({ ...event, data: rate, ports: [], origin: "null" });
  assert.equal(replies.length, 0);
  listener({ ...event, data: { ...rate, targets: "m1" } });
  assert.equal(replies.pop().code, "bad-targets");
  listener({ ...event, data: { ...rate, targets: [] } });
  assert.equal(replies.pop().count, 0);
  assert.equal(video.playbackRate, 1);
  listener({ ...event, data: list });
  assert.deepEqual(replies.pop(), { ...result, referrerOrigin: "https://host.test" });
  listener({ ...event, data: { ...rate, listNonce: nextNonce(), targets: ["m1"] } });
  assert.equal(replies.pop().code, "stale");
  assert.equal(video.playbackRate, 1);
  listener({ ...event, data: { ...rate, targets: ["m1", "m2"], listNonce: list.nonce }, ports: [] });
  const [reply, origin] = replies.pop();
  assert.equal(origin, event.origin);
  assert.equal(reply.count, 1);
  assert.equal(reply.stale, 1);
  assert.equal(video.playbackRate, 2);
});

test("端口转移失败后才允许已验证的 source 回退，匹配窗口和 nonce 并能注销", () => {
  let listener, attempts = 0;
  const win = {
    location: { origin: "https://example.org" },
    addEventListener(_, fn) { listener = fn; },
    removeEventListener(_, fn) { assert.equal(listener, fn); listener = undefined; }
  };
  const frame = { postMessage(data, origin, transfer) {
    attempts++;
    if (transfer) throw new Error("transfer failed");
    assert.equal(data, list);
    assert.equal(origin, "*");
  } };
  let seen = 0;
  assert.equal(send(win, frame, list, () => seen++, () => false), undefined);
  assert.equal(attempts, 1);
  const channel = send(win, frame, list, () => seen++, () => true);
  assert.equal(channel.path, "source");
  listener({ source: {}, data: result });
  listener({ source: frame, data: { ...result, nonce: nextNonce() } });
  assert.equal(seen, 0);
  listener({ source: frame, data: result });
  assert.equal(seen, 1);
  channel.cancel();
  assert.equal(listener, undefined);
  win.location.origin = "null";
  assert.equal(send(win, frame, list, () => seen++), undefined);
  assert.equal(attempts, 3);
});

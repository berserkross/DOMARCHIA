import test from "node:test";
import assert from "node:assert/strict";
import { isolate, riskMessage } from "../src/ui/labels.js";

test("命令名称中的控制符可见，普通多语言名称及符号保持原文", () => {
  assert.equal(isolate("命令 1 · مثال · 🎬"), "命令 1 · مثال · 🎬");
  assert.equal(isolate("a\nb\u202ec\u2066d\u2028e\u2029f"), "a�b�c�d�e�f");
});

test("自定义名字不能改变显示密码和运行源码的风险说明", () => {
  assert.match(riskMessage("dom:revealPassword"), /明文显示.*密码/);
  assert.match(riskMessage("user:custom", "return 1"), /核对源码/);
  assert.match(riskMessage(undefined, "return 1"), /核对源码/);
  assert.doesNotMatch(riskMessage("user:other"), /密码/);
});

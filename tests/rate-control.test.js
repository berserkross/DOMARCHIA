import test from "node:test";
import assert from "node:assert/strict";
import { definitions } from "../src/commands/builtin.js";
import { adjacentRate } from "../src/ui/rate-control.js";

const { validate } = definitions.find(item => item.id === "media:rate").parameters.rate;

test("倍速微调在注册表允许范围内往返，端点外没有下一步", () => {
  for (let n = 1; n <= 16; n++) {
    const rate = n / 4;
    assert.equal(adjacentRate(rate, -1, validate), n === 1 ? null : rate - 0.25);
    assert.equal(adjacentRate(rate, 1, validate), n === 16 ? null : rate + 0.25);
  }
});

test("手输非整步倍速可直接使用，按键才选择相邻档", () => {
  for (const [value, lower, higher] of [[0.26, 0.25, 0.5], [1.8, 1.75, 2], [3.99, 3.75, 4]]) {
    assert.ok(validate(value));
    assert.equal(adjacentRate(value, -1, validate), lower);
    assert.equal(adjacentRate(value, 1, validate), higher);
  }
});

test("空输入和非有限值不推算倍速，步进须遵守传入动作的校验", () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(adjacentRate(value, -1, validate), null);
    assert.equal(adjacentRate(value, 1, validate), null);
  }
  assert.equal(adjacentRate(2, 1, value => value <= 2), null);
  assert.equal(adjacentRate(2, -1, value => value <= 2), 1.75);
});

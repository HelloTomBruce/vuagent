const test = require("node:test");
const assert = require("node:assert");
const { greet } = require("../src/greet.js");

test("greet 中文问候", () => {
  assert.strictEqual(greet("张三"), "你好, 张三！");
});

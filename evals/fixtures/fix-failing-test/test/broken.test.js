const test = require("node:test");
const assert = require("node:assert");
const { substract } = require("../src/math.js");

test("substract 减法", () => {
  assert.strictEqual(substract(5, 2), 3);
});

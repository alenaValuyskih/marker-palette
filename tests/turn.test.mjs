// Run: node tests/turn.test.mjs
import assert from "node:assert/strict";
import { turnPoint } from "../js/images.js";

const w = 300, h = 200, p = [30, 50];
assert.deepEqual(turnPoint([0, 0], w, h, 1), [200, 0], "top left goes to top right");
assert.deepEqual(turnPoint([w, 0], w, h, 1), [200, 300], "top right goes to bottom right");
assert.deepEqual(turnPoint(p, w, h, 0), p);
assert.deepEqual(turnPoint(p, w, h, 4), p);
assert.deepEqual(turnPoint(p, w, h, -1), turnPoint(p, w, h, 3));
// one turn at a time gives the same as several at once; the picture size swaps after each turn
let q = p, size = [w, h];
for (let t = 1; t <= 4; t++) {
  q = turnPoint(q, ...size, 1); size = [size[1], size[0]];
  assert.deepEqual(q, turnPoint(p, w, h, t), `${t} turns`);
}
console.log("turn tests: OK");

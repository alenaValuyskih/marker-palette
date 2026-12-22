// Run: node tests/color.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deltaE2000, rgbToLab, labToHex, xyzToLab, labToXyz, dominantColor, paperColor, swatchColor } from "../js/color.js";
import { shortlist, remembered, nextLabel, DEFAULT_LABELS } from "../js/match.js";

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`);

// CIEDE2000 reference pairs (Sharma, Wu, Dalal 2005)
const sharma = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
];
for (const [a, b, e] of sharma) near(deltaE2000(a, b), e, 1e-3, "dE2000");
near(deltaE2000([50, 10, 10], [50, 10, 10]), 0, 1e-9, "identity");

// Lab round trip and white mapping
const lab = [62, 20, -15];
const back = xyzToLab(labToXyz(lab));
lab.forEach((v, i) => near(back[i], v, 1e-9, "lab roundtrip"));
const paperLab = rgbToLab([200, 190, 180], [200, 190, 180]);
near(paperLab[1], 0, 1e-3, "paper a*"); near(paperLab[2], 0, 1e-3, "paper b*"); near(paperLab[0], 95.17, 0.05, "paper L*");
assert.equal(labToHex([100, 0, 0]), "#ffffff");

// Glyph-robust sampling: 80% red square with 20% white glyph
const px = [];
for (let i = 0; i < 80; i++) px.push(200, 40, 50, 255);
for (let i = 0; i < 20; i++) px.push(250, 250, 250, 255);
assert.deepEqual(dominantColor(new Uint8ClampedArray(px)), [200, 40, 50]);
assert.deepEqual(paperColor(new Uint8ClampedArray(px)), [250, 250, 250]);
// Tap in the middle of a glyph: 40% white glyph + 25% paper gap + 35% maroon square -> maroon
const tap = [];
for (let i = 0; i < 40; i++) tap.push(246, 244, 240, 255);
for (let i = 0; i < 25; i++) tap.push(250, 250, 248, 255);
for (let i = 0; i < 35; i++) tap.push(96, 30, 28, 255);
assert.deepEqual(swatchColor(new Uint8ClampedArray(tap), [250, 250, 248]), [96, 30, 28]);
// Light square with a dark glyph in the middle: dark glyph is the minority -> salmon
const tap2 = [];
for (let i = 0; i < 30; i++) tap2.push(40, 30, 30, 255);
for (let i = 0; i < 70; i++) tap2.push(226, 150, 115, 255);
assert.deepEqual(swatchColor(new Uint8ClampedArray(tap2), [250, 250, 248]), [226, 150, 115]);

// Shortlist: neutral rule, statuses, metallic exclusion
const ms = [
  { id: "a", set: "s", lab: [40, 0, 0], status: "ok", flags: [] },
  { id: "b", set: "s", lab: [40, 30, 20], status: "ok", flags: [] },
  { id: "c", set: "s", lab: [41, 1, 1], status: "dry", flags: [] },
  { id: "d", set: "s", lab: [40, 0, 1], status: "ok", flags: ["metallic"] },
  { id: "e", set: "s", lab: [39, 0, 0], status: "missing", flags: [] },
];
const grey = shortlist([40, 3, 2], ms);
assert.deepEqual(grey.map((c) => c.marker.id), ["a"]);
assert.deepEqual(shortlist([40, 3, 2], ms, { includeDry: true, includeMetallic: true }).map((c) => c.marker.id).sort(), ["a", "c", "d"]);
assert.equal(shortlist([40, 28, 22], ms)[0].marker.id, "b");

// Memory: closest earlier pick first, far ones ignored
const picks = [
  { lab: [40, 28, 22], markerId: "b", ts: 1 },
  { lab: [80, 0, 60], markerId: "x", ts: 2 },
  { lab: [41, 27, 21], manual: "CB906", ts: 3 },
];
const mem = remembered([40, 28, 22], picks);
assert.equal(mem[0].pick.markerId, "b");
assert.equal(mem.length, 2);

// Labels
assert.equal(nextLabel([]), "1");
assert.equal(nextLabel(DEFAULT_LABELS.slice(0, 10)), "a");
assert.equal(nextLabel([..."1234567890abcdef"]), "h");

// Library sanity
const lib = JSON.parse(readFileSync(new URL("../data/library.json", import.meta.url)));
assert.ok(lib.markers.length >= 500, "library size");
for (const m of lib.markers) {
  assert.ok(m.lab.length === 3 && m.lab.every(Number.isFinite), "lab " + m.code);
  assert.match(m.hex, /^#[0-9a-f]{6}$/);
}
const keys = lib.markers.map((m) => m.set + ":" + m.code);
assert.equal(new Set(keys).size, keys.length, "unique set:code");

console.log("color/match tests: OK", `(${lib.markers.length} markers)`);

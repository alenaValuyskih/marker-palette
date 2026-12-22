// Run: node tests/shell.test.mjs — the offline shell must be complete and carry the version of the app.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (f) => readFileSync(new URL(f, root), "utf8");
const sw = read("sw.js");
const version = (text) => /^const VERSION = (\d+);/m.exec(text)?.[1];
assert.ok(version(sw), "sw.js has a version");
assert.equal(version(read("js/app.js")), version(sw), "VERSION differs in js/app.js and sw.js");

const shell = [...sw.slice(sw.indexOf("SHELL = ["), sw.indexOf("];")).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
for (const f of readdirSync(new URL("js/", root))) assert.ok(shell.includes("js/" + f), `js/${f} is missing in SHELL`);
for (const f of shell) assert.ok(existsSync(new URL(f, root)), `${f} from SHELL does not exist`);
console.log(`shell tests: OK (version ${version(sw)}, ${shell.length} files)`);

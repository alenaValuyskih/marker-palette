// Legend markup with real touches on an emulated phone: a touch must read the square that is drawn under the finger.
// Usage: python tools/serve.py   and   node tests/touch.test.mjs <out dir> <light|pinch|turn> [port]
//   light = zoomed only twice, so that a patch under the finger is wider than a square; pinch = zoomed four times and dragged
//   (small phone); turn = the same after a turn
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [out, mode, port = "9410"] = process.argv.slice(2);
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const [vw, vh] = mode === "pinch" ? [375, 667] : [390, 844];
const W = 1200, H = 1651;                                        // tests/demo_answer.jpg
const SQUARES = Array.from({ length: 9 }, (_, i) => [120.35 + 40.7 * i, 1594.5]);
const PAPER = [330, 1628];                                       // the white strip under the legend
const DRAG = mode === "turn" ? [60, 0] : [50, -60];
const SPREAD = mode === "light" ? 40 : 80;                       // fingers go from 20 px to this from the middle
const place = ([x, y]) => (mode === "turn" ? [H - y, x] : [x, y]); // where it is after one clockwise turn
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(out, { recursive: true });

const edge = spawn(EDGE, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${join(out, `profile_${mode}_${Date.now()}`)}`, "about:blank"], { stdio: "ignore" });
try {
  let targets = null;
  for (let i = 0; i < 50 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(200); } }
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result.result.value;
  };
  const until = async (expression) => { for (let i = 0; i < 100; i++) { if (await js(expression)) return; await sleep(40); } throw new Error("timeout: " + expression); };
  const touch = (type, points = []) => send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });

  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: vw, height: vh, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.navigate", { url: "http://127.0.0.1:8765/?demo=1#/p/demo10" });
  await until("!!document.querySelector('.answer img')");
  // choices remembered with a wrong colour, as an earlier bad markup left them
  await js("(async () => { const db = await import('./js/store.js'); for (const r of await db.getAll('picks')) await db.put('picks', { ...r, lab: [30, 5, -45] }); await db.put('picks', { id: 'demo10:gone', projectId: 'demo10', lab: [30, 5, -45], markerId: 'infiart:B276', label: 'z', ts: 1 }); location.reload(); })()");
  await sleep(300);
  await until("!!document.querySelector('.answer img')");
  await js("window.__mpDebug = null; document.querySelector('.burger').click(); [...document.querySelectorAll('.menu button')].find((b) => b.textContent === 'Разметить заново по готовой картинке').click()");
  await until("!!window.__mpDebug");
  await sleep(150);

  /** Screen position of a picture point; also checks that the canvas is not squeezed. */
  const onScreen = async ([ix, iy]) => {
    const g = await js(`(() => { const r = document.querySelector('.markup canvas').getBoundingClientRect(), c = document.querySelector('.markup canvas'), k = Math.min(devicePixelRatio, 3), [x, y] = window.__mpDebug.toScr(${ix}, ${iy}); return { x: r.left + x, y: r.top + y, dw: Math.abs(c.width / k - r.width), dh: Math.abs(c.height / k - r.height), top: r.top, bottom: r.bottom }; })()`);
    assert.ok(g.dw <= 1 && g.dh <= 1, `canvas is squeezed by ${g.dw} x ${g.dh}`);
    assert.ok(g.y > g.top && g.y < g.bottom && g.x > 0 && g.x < vw, `point ${ix},${iy} is outside the stage`);
    return [g.x, g.y];
  };
  const tap = async (pos, done) => { const p = await onScreen(pos); await touch("touchStart", [p]); await touch("touchEnd"); await until(done); };

  if (mode === "turn") { await js("document.querySelector('.markup .turn').click()"); await sleep(100); }
  { // spread two fingers on the legend, then drag with one finger
    const [x, y] = await onScreen(place([250, 1594.5]));
    const fingers = (d) => (mode === "turn" ? [[x, y - d], [x, y + d]] : [[x - d, y], [x + d, y]]); // along the legend
    await touch("touchStart", fingers(20));
    for (let d = 24; d <= SPREAD; d += 4) { await touch("touchMove", fingers(d)); await sleep(16); }
    await touch("touchEnd");
    await touch("touchStart", [[180, 300]]);
    for (let k = 0.25; k <= 1; k += 0.25) { await touch("touchMove", [[180 + DRAG[0] * k, 300 + DRAG[1] * k]]); await sleep(16); }
    await touch("touchEnd");
  }
  await tap(place(PAPER), "!!window.__mpDebug.paper()");
  for (let i = 0; i < SQUARES.length; i++) await tap(place(SQUARES[i]), `window.__mpDebug.entries().length === ${i + 1}`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `touch_${mode}.png`), Buffer.from(shot.result.data, "base64"));

  const res = await js(`(async () => {
    const d = window.__mpDebug, { decodeImage } = await import('./js/images.js'), { swatchColor, rgbToLab, deltaE2000 } = await import('./js/color.js');
    const { ctx } = await decodeImage(await (await fetch('tests/demo_answer.jpg')).blob(), Infinity);
    const truth = ${JSON.stringify(SQUARES)}.map(([x, y]) => rgbToLab(swatchColor(ctx.getImageData(Math.round(x) - 12, Math.round(y) - 12, 25, 25).data, [255, 255, 255]), [255, 255, 255]));
    const entries = d.entries().map((e, i) => ({ pos: e.pos, de: deltaE2000(e.lab, truth[i]) }));
    return { paper: d.paper().rgb.map(Math.round), entries };
  })()`);
  const miss = Math.max(...res.entries.map((e, i) => Math.hypot(e.pos[0] - place(SQUARES[i])[0], e.pos[1] - place(SQUARES[i])[1])));
  const de = Math.max(...res.entries.map((e) => e.de));
  assert.ok(Math.min(...res.paper) > 240, `paper is not white: ${res.paper}`);
  assert.ok(miss < 4, `a mark missed its square by ${miss.toFixed(1)} px of the picture`);
  assert.ok(de < 6, `colours are off, dE by square: ${res.entries.map((e) => e.de.toFixed(1))}`);

  await js("window.__mpDebug.finish()");
  await until("!document.querySelector('.markup')"); await sleep(300);
  const mem = await js("(async () => { const db = await import('./js/store.js'); const p = await db.get('projects', 'demo10'); const picks = (await db.getAll('picks')).filter((x) => x.projectId === 'demo10'); const chosen = p.entries.filter((e) => e.pick); return { chosen: chosen.length, remembered: picks.length, sameColour: chosen.every((e) => JSON.stringify(picks.find((x) => x.id === 'demo10:' + e.id)?.lab) === JSON.stringify(e.lab)) }; })()");
  assert.ok(mem.chosen > 0 && mem.remembered === mem.chosen && mem.sameColour, "memory of choices: " + JSON.stringify(mem));
  console.log(`touch ${mode} (${vw}x${vh}): OK, ${SQUARES.length} squares, worst miss ${miss.toFixed(1)} px, worst dE ${de.toFixed(1)}, paper ${res.paper}, memory ${JSON.stringify(mem)}`);
  ws.close();
} finally {
  edge.kill();
}
process.exit(0);

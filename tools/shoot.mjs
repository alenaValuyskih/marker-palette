// Dev tool: phone-size screenshots of the running app through the Chrome DevTools Protocol (Edge headless).
// Usage: node tools/shoot.mjs <out_dir> <profile_dir> <shots.json> [port]   (own profile and port = safe to run in parallel)
//   shots.json: [{ "name": "1_projects", "url": "http://127.0.0.1:8765/#/", "eval": "optional JS", "wait": 1500 }]
//   "evalFile": "flow.js" (next to shots.json) instead of "eval" for longer scripts; "print": true prints the result
//   "ready": "css selector" waits until it is on the page (up to 8 s) before the pause
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const [outDir, profile, shotsFile, port = "9333"] = process.argv.slice(2);
const shots = JSON.parse(readFileSync(shotsFile, "utf8"));
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = Number(port);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

const proc = spawn(EDGE, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
try {
  let targets = null;
  for (let i = 0; i < 50 && !targets; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { await sleep(200); }
  }
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === "Runtime.exceptionThrown") console.log("EXCEPTION", JSON.stringify(d.params.exceptionDetails).slice(0, 400));
    if (d.method === "Log.entryAdded" && d.params.entry.level === "error" && !/kaspersky-labs/.test(d.params.entry.url)) console.log("LOG", d.params.entry.text.slice(0, 200), d.params.entry.url ?? "");
    if (d.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(d.params.type)) {
      console.log("CONSOLE", d.params.type, d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
    }
  });
  const send = (method, params = {}) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  for (const s of shots) {
    await send("Page.navigate", { url: s.url });
    if (s.ready) {
      const started = Date.now();
      let found = false;
      while (!found && Date.now() - started < 8000) {
        const r = await send("Runtime.evaluate", { expression: `!!document.querySelector(${JSON.stringify(s.ready)})` });
        found = r.result?.result?.value === true;
        if (!found) await sleep(100);
      }
      console.log(found ? `ready ${s.name} in ${Date.now() - started} ms` : `NOT READY ${s.name}`);
    }
    await sleep(s.wait ?? 2500);
    const code = s.evalFile ? readFileSync(join(dirname(shotsFile), s.evalFile), "utf8") : s.eval;
    if (code) {
      const r = await send("Runtime.evaluate", { expression: code, awaitPromise: true });
      if (r.result?.exceptionDetails) console.log("EVAL ERROR", s.name, JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      else if (s.print) console.log("EVAL", s.name, String(r.result?.result?.value).slice(0, 4000));
      await sleep(s.after ?? 800);
    }
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, s.name + ".png"), Buffer.from(shot.result.data, "base64"));
    console.log("shot", s.name);
  }
  ws.close();
} finally {
  proc.kill();
}

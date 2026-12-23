// Shared by the scenario tests: the app on an emulated iPhone in WebKit (the engine of Safari) and in Edge at the same time.
// Once: npm install && npx playwright install webkit
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webkit, chromium, devices } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
export const PHOTO = join(root, "tests/legend_photo.jpg"), ANSWER = join(root, "tests/demo_answer.jpg");
const ENGINES = { webkit: { type: webkit }, msedge: { type: chromium, channel: "msedge" } };
const { defaultBrowserType, ...phone } = devices["iPhone 14"];

async function run(engine, port, app, scenario) {
  const { type, channel } = ENGINES[engine];
  const profile = mkdtempSync(join(tmpdir(), "markernitsa-test-"));
  const server = spawn("python", [join(resolve(app), "tools/serve.py"), String(port)], { stdio: "ignore" });
  const failures = [], notes = [];
  let ctx = null;
  try {
    ctx = await type.launchPersistentContext(profile, { headless: true, channel, ...phone });
    ctx.setDefaultTimeout(5000);
    const page = ctx.pages()[0];
    page.on("pageerror", (e) => notes.push(e.message));
    await page.addInitScript(() => {
      window.toasts = [];
      window.__mpDebug = null; // the markup puts its test hook here
      new MutationObserver((list) => { for (const r of list) for (const n of r.addedNodes) if (n.classList?.contains("toast")) window.toasts.push(n.textContent); })
        .observe(document, { childList: true, subtree: true });
    });
    const t = {
      engine, page, notes, failures,
      /** One checked action: a failure is written down and the scenario goes on. */
      async step(name, job) {
        try { await job(); } catch (e) { failures.push(`${name}: ${e.message.split("\n").slice(0, 6).join(" ")}${notes.length ? ` [${notes.at(-1)}]` : ""}`); }
        notes.length = 0;
        await page.evaluate(() => document.querySelector(".scrim")?.click());
      },
      seen: (fn, arg) => page.waitForFunction(fn, arg),
      // Playwright misses with touches in WebKit on a scaled Windows screen; real touches are checked in Edge
      press: (target) => (engine === "webkit" ? target.evaluate((el) => el.click()) : target.tap()),
      loaded: (selector) => t.seen((s) => document.querySelector(s)?.naturalWidth > 0, selector),
      async choose(target, file) {
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), t.press(target)]);
        await chooser.setFiles(file);
      },
      /** Item of the burger menu, the menu is opened for it. */
      async menuItem(label) { await t.press(page.locator(".burger")); return page.locator(".menu").getByRole("menuitem", { name: label, exact: true }); },
      async restart(hash) {
        await page.goto("about:blank");
        await page.goto(`http://127.0.0.1:${port}/?demo=1${hash}`);
        await page.waitForSelector("main section, main .row", { timeout: 15000 });
        await page.waitForTimeout(300);
      },
    };
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await scenario(t);
  } catch (e) {
    failures.push("the scenario stopped: " + e.message.split("\n")[0]);
  } finally {
    await ctx?.close();
    server.kill();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return failures;
}

/** Run a scenario; arguments of the command: [webkit|msedge|both] [folder of the app]. Ends the process. */
export async function onPhones(name, port, scenario) {
  const [which = "both", app = root] = process.argv.slice(2);
  const engines = which === "both" ? ["webkit", "msedge"] : [which];
  const results = await Promise.all(engines.map((e, i) => run(e, port + i, app, scenario)));
  engines.forEach((e, i) => console.log(`${name} ${e}: ${results[i].length ? `FAILED ${results[i].length}\n  ` + results[i].join("\n  ") : "OK"}`));
  process.exit(results.some((r) => r.length) ? 1 : 0);
}

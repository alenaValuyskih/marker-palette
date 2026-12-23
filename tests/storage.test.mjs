// The app must keep reacting after its data came from the database: every action is saved and shown at once.
// Runs in WebKit (the engine of Safari: it loses stored Blobs, Edge does not) and in Edge at the same time.
// Usage: node tests/storage.test.mjs [webkit|msedge|both] [folder of the app]      once: npm install && npx playwright install webkit
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, chromium, devices } from "playwright";

const root = new URL("../", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const [which = "both", app = root] = process.argv.slice(2);
const ENGINES = { webkit: { type: webkit, port: 8871 }, msedge: { type: chromium, port: 8872, channel: "msedge" } };
const PHOTO = join(root, "tests/legend_photo.jpg"), ANSWER = join(root, "tests/demo_answer.jpg");
const { defaultBrowserType, ...phone } = devices["iPhone 14"];

async function run(engine) {
  const { type, port, channel } = ENGINES[engine];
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
      new MutationObserver((list) => { for (const r of list) for (const n of r.addedNodes) if (n.classList?.contains("toast")) window.toasts.push(n.textContent); })
        .observe(document, { childList: true, subtree: true });
    });
    const step = async (name, job) => {
      try { await job(); } catch (e) { failures.push(`${name}: ${e.message.split("\n")[0]}${notes.length ? ` [${notes.at(-1)}]` : ""}`); }
      notes.length = 0;
      await page.evaluate(() => document.querySelector(".scrim")?.click());
    };
    const seen = (fn, arg) => page.waitForFunction(fn, arg);
    // Playwright misses with touches in WebKit on a scaled Windows screen; real touches are checked in Edge
    const press = (target) => (engine === "webkit" ? target.evaluate((el) => el.click()) : target.tap());
    const loaded = (selector) => seen((s) => document.querySelector(s)?.naturalWidth > 0, selector);
    const choose = async (target, file) => {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), press(target)]);
      await chooser.setFiles(file);
    };

    const pick = (row, n) => step("a marker is chosen from the list", async () => {
      await press(page.locator("main .row").nth(row));
      const option = page.locator(".sheet .list button.row").nth(n);
      const code = (await option.locator(".code").evaluate((el) => el.firstChild.textContent)).trim();
      await press(option);
      await seen(([r, c]) => !document.querySelector(".sheet") && document.querySelectorAll("main .row")[r].querySelector(".pickname")?.textContent === c, [row, code]);
    });
    const tick = (row) => step("a mark is ticked", async () => {
      const check = page.locator("main .row").nth(row).locator(".check"), was = await check.getAttribute("aria-pressed");
      await press(check);
      await seen(([r, w]) => document.querySelectorAll("main .row")[r].querySelector(".check").getAttribute("aria-pressed") !== w, [row, was]);
    });
    const turn = () => step("the picture is turned", async () => {
      await loaded(".answer img");
      const wide = await page.locator(".answer img").first().evaluate((i) => i.naturalWidth > i.naturalHeight);
      await press(page.locator(".answer-box .turn").first());
      await seen((w) => { const i = document.querySelector(".answer img"); return i.naturalWidth > 0 && (i.naturalWidth > i.naturalHeight) !== w; }, wide);
    });
    const replace = (file) => step("the picture is replaced from the gallery", async () => {
      const src = await page.locator(".answer img").first().getAttribute("src");
      await press(page.locator(".burger"));
      await choose(page.locator(".menu button", { hasText: "Заменить готовую картинку" }), file);
      await seen((s) => { const i = document.querySelector(".answer img"); return i?.naturalWidth > 0 && i.getAttribute("src") !== s; }, src);
    });
    const cover = (file) => step("a volume gets a cover", async () => {
      await page.evaluate(() => { location.hash = "#/b/book1"; });
      await page.waitForSelector(".cover");
      await choose(page.locator(".cover"), file);
      await seen(() => !document.querySelector(".cover-add") && document.querySelector(".cover img")?.naturalWidth > 0);
      await page.evaluate(() => { location.hash = "#/p/demo10"; });
      await page.waitForSelector(".answer img");
    });
    const restart = async () => { await page.goto("about:blank"); await page.goto(`http://127.0.0.1:${port}/?demo=1#/p/demo10`); await page.waitForSelector(".answer img", { timeout: 15000 }); await page.waitForTimeout(300); };
    /** What the screen shows of the page: chosen markers, ticks, orientation of the picture. */
    const shown = async () => {
      await loaded(".answer img");
      return page.evaluate(() => JSON.stringify([[...document.querySelectorAll("main .row")].map((r) => [r.querySelector(".pickname")?.textContent, r.querySelector(".check").getAttribute("aria-pressed")]),
        document.querySelector(".answer img").naturalWidth]));
    };

    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await restart();
    await cover(PHOTO);
    for (let round = 0; round < 3; round++) {
      await restart();
      await tick(3 + round); await pick(2 + round, 3); await turn(); await tick(3 + round); await replace(round % 2 ? PHOTO : ANSWER); await turn(); await pick(2 + round, 5); await tick(8);
      let before = null;
      await step("everything is the same after a restart", async () => { before = await shown(); await restart(); assert.equal(await shown(), before); });
    }

    const store = "const db = await import('./js/store.js');";
    const has = await page.evaluate(`(async () => { ${store} return !!db.getPicture; })()`);
    if (has) {
      await step("pictures of version 6 are moved out of the pages", async () => {
        await page.evaluate(`(async () => { ${store}
          const old = async (name, id, keys) => { const r = await db.get(name, id); for (const k of keys) r[k] = await db.getPicture(r[k]); await db.put(name, r); };
          await old("projects", "demo10", ["answer", "answerThumb"]); await old("books", "book1", ["cover", "coverThumb"]); })()`);
        const before = await shown();
        await restart();
        assert.equal(await shown(), before);
        assert.equal(await page.evaluate(`(async () => { ${store} const p = await db.get("projects", "demo10"), b = await db.get("books", "book1"); return [p.answer, p.answerThumb, b.cover, b.coverThumb].map((v) => typeof v).join(); })()`), "string,string,string,string");
      });
      await tick(3); await turn();

      await step("a backup brings everything back, also one of version 6", async () => {
        const res = await page.evaluate(`(async () => { ${store}
          const sizes = async () => { const p = await db.get("projects", "demo10"), b = await db.get("books", "book1"); return JSON.stringify(await Promise.all([p.answer, p.answerThumb, b.cover].map(async (id) => (await db.getPicture(id))?.size))); };
          const before = await sizes(), text = JSON.stringify(await db.exportAll());
          await db.importAll(JSON.parse(text)); const same = await sizes();
          const v6 = JSON.parse(text), data = new Map(v6.pictures.map((x) => [x.id, x.data])); delete v6.pictures; v6.format = 2;
          for (const r of [...v6.books, ...v6.projects]) for (const k of ["cover", "coverThumb", "image", "answer", "answerThumb", "result"]) if (r[k]) r[k] = data.get(r[k]);
          await db.importAll(v6); const old = await sizes();
          const bad = JSON.parse(text); bad.pictures[0].data = "data:image/jpeg;base64,%%%";
          const refused = await db.importAll(bad).then(() => false, () => true);
          return { before, same, old, refused, after: await sizes() }; })()`);
        assert.deepEqual([res.same, res.old, res.after, res.refused], [res.before, res.before, res.before, true]);
      });
      await restart();

      await step("replaced pictures do not pile up", async () => {
        const n = await page.evaluate(`(async () => { ${store} const k = ["cover", "coverThumb", "image", "answer", "answerThumb", "result"]; const used = [...await db.getAll("books"), ...await db.getAll("projects")].flatMap((r) => k.map((x) => r[x]).filter(Boolean)); return [(await db.getAll("pictures")).length, used.length]; })()`);
        assert.equal(n[0], n[1]);
      });

      await page.evaluate(`(async () => { ${store} (await db.openDB()).close(); })()`); // what iOS does to an app in the background
      await tick(3); await pick(4, 2);

      await step("a failed save says so and the tick goes back", async () => {
        const state = () => page.evaluate(() => [...document.querySelectorAll("main .check")].map((c) => c.getAttribute("aria-pressed")).join());
        const was = await state();
        await page.evaluate(() => { const put = IDBObjectStore.prototype.put; window.restorePut = () => { IDBObjectStore.prototype.put = put; }; IDBObjectStore.prototype.put = () => { throw new DOMException("нет места", "QuotaExceededError"); }; });
        await press(page.locator("main .check").nth(5));
        await seen(() => window.toasts.some((t) => t.includes("не сохранилось")));
        assert.equal(await state(), was);
        await page.evaluate(() => window.restorePut());
        notes.length = 0;
      });
      await tick(5);
    } else failures.push("this version keeps pictures inside the pages");
  } finally {
    await ctx?.close();
    server.kill();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return failures;
}

const engines = which === "both" ? ["webkit", "msedge"] : [which];
const results = await Promise.all(engines.map(run));
engines.forEach((e, i) => console.log(`storage ${e}: ${results[i].length ? `FAILED ${results[i].length}\n  ` + results[i].join("\n  ") : "OK"}`));
process.exit(results.some((r) => r.length) ? 1 : 0);

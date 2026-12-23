// The legend photo and the finished picture of a page are independent: neither one takes marks, choices or the other picture away.
// Usage: node tests/legend.test.mjs [webkit|msedge|both] [folder of the app]      SHOTS=<folder> saves screenshots (Edge)
import assert from "node:assert/strict";
import { join } from "node:path";
import { onPhones, PHOTO, ANSWER } from "./phone.mjs";

const PAPER = [1100, 255], SQUARE = (i) => [120 + 1980 * i / 23, 203 - 61 * i / 23]; // tests/legend_photo.jpg
const ANSWER_PAPER = [330, 1628], ANSWER_SQUARE = (i) => [120.35 + 40.7 * i, 1594.5];  // tests/demo_answer.jpg

await onPhones("legend", 8881, async (t) => {
  const { engine, page, step, seen, press, loaded, choose, menuItem } = t;
  const shot = async (name) => { if (process.env.SHOTS && engine === "msedge") { await page.waitForTimeout(350); await page.screenshot({ path: join(process.env.SHOTS, name + ".png") }); } };
  const stored = () => page.evaluate(async () => { const db = await import("./js/store.js"); return db.get("projects", "demo12"); });
  const link = (name) => page.locator(".section-row").getByRole("button", { name, exact: true });
  const button = (name) => page.locator("main").getByRole("button", { name, exact: true });
  const inMarkup = () => seen(() => window.__mpDebug && document.querySelector(".markup canvas"));
  const close = async (how) => { await page.evaluate((h) => { const d = window.__mpDebug; window.__mpDebug = null; if (h === "done") d.finish(); else document.querySelector(".markup .back").click(); }, how); await seen(() => !document.querySelector(".markup")); await page.waitForTimeout(250); };
  const mark = (paper, squares) => page.evaluate(([p, list]) => { const d = window.__mpDebug; d.zoom(4); d.tapImage(...p); for (const q of list) d.tapImage(...q); }, [paper, squares]);
  const marks = (p) => p.entries.map((e) => `${e.label}${e.pick ? "=" + (e.pick.markerId || e.pick.manual) : ""}${e.done ? "+" : ""}`).join(" ");
  const LOW = ".pic.low .answer img", TOP = ".pics .answer img";

  await t.restart("#/p/demo12");
  await shot("1_empty");
  await step("a photo of the legend opens the markup at once and stays when that is cancelled", async () => {
    await choose(button("Сфотографировать легенду"), PHOTO);
    await inMarkup(); await close("cancel");
    await loaded(".legend .answer img");
    assert.ok((await stored()).image);
    assert.ok(await button("Разметить легенду").isVisible());
  });
  await shot("2_photo_not_marked");
  await step("marks are placed on the photo, the photo stays above them", async () => {
    await press(button("Разметить легенду")); await inMarkup(); await mark(PAPER, [0, 1, 2, 3].map(SQUARE)); await close("done");
    await loaded(LOW);
    const p = await stored();
    assert.deepEqual([marks(p), p.legendSource, await page.locator("main .row").count()], ["1 2 3 4", "photo", 4]);
  });
  await step("a marker, a tick and a mark added by hand", async () => {
    await press(page.locator("main .row").nth(0));
    await press(page.locator(".sheet .list button.row").nth(0)); await seen(() => !document.querySelector(".sheet"));
    await press(page.locator("main .check").nth(1)); await seen(() => document.querySelectorAll('.check[aria-pressed="true"]').length === 1);
    await press(await menuItem("Добавить метку без фото")); await page.locator(".sheet input").fill("★"); await press(page.locator(".sheet .btn.primary"));
    await seen(() => document.querySelectorAll("main .row").length === 5);
  });
  const kept = marks(await stored());
  await step("the finished picture is added next to the photo", async () => {
    const before = await stored();
    await choose(button("Добавить готовую картинку"), ANSWER);
    await loaded(TOP); await loaded(LOW);
    const p = await stored();
    assert.deepEqual([p.image, p.legendSource, p.entries], [before.image, before.legendSource, before.entries]);
  });
  await shot("3_marked_with_both");
  await step("the menu of a page with both", async () => { await press(page.locator(".burger")); await page.waitForSelector(".menu"); await shot("4_menu"); });

  await step("turning the photo turns the marks, turning the finished picture does not", async () => {
    const wide = (s) => page.evaluate((x) => { const i = document.querySelector(x); return i.naturalWidth > i.naturalHeight; }, s);
    const p0 = await stored();
    assert.equal(await wide(LOW), true);
    await press(page.locator(".legend .turn")); await seen((s) => { const i = document.querySelector(s); return i.naturalWidth > 0 && i.naturalWidth < i.naturalHeight; }, LOW);
    const p1 = await stored();
    p1.entries.slice(0, 4).forEach((e, i) => assert.ok(Math.hypot(e.pos[0] - (270 - p0.entries[i].pos[1]), e.pos[1] - p0.entries[i].pos[0]) < 0.01, "mark " + e.label));
    assert.equal(p1.answer, p0.answer);
    await press(page.locator(".pics .turn")); await seen((s) => { const i = document.querySelector(s); return i.naturalWidth > i.naturalHeight; }, TOP);
    const p2 = await stored();
    assert.deepEqual([p2.entries, p2.image], [p1.entries, p1.image]);
    await press(link("Доразметить")); await inMarkup(); await close("done"); // reads the colours again: they must be the same squares
    const p3 = await stored();
    p3.entries.slice(0, 4).forEach((e, i) => e.lab.forEach((v, k) => assert.ok(Math.abs(v - p0.entries[i].lab[k]) < 4, `colour of ${e.label}: ${p0.entries[i].lab} -> ${e.lab}`)));
    for (let i = 0; i < 3; i++) await press(page.locator(".pics .turn"));
    await seen((s) => { const i = document.querySelector(s); return i.naturalWidth > 0 && i.naturalWidth < i.naturalHeight; }, TOP); await page.waitForTimeout(900);
  });
  await step("a markup on the finished picture leaves the photo in place", async () => {
    const { image } = await stored();
    await press(await menuItem("Разметить по готовой картинке")); await inMarkup(); await mark(ANSWER_PAPER, [0, 1, 2, 3].map(ANSWER_SQUARE)); await close("done");
    const p = await stored();
    assert.deepEqual([p.image, p.legendSource, marks(p)], [image, "answer", kept]);
    assert.ok(await link("Разметить").isVisible());
  });
  await step("another finished picture: marks and choices stay, their places on the old one do not", async () => {
    const { answer } = await stored();
    await choose(await menuItem("Заменить готовую картинку"), PHOTO);
    let p = await stored();
    for (let i = 0; i < 60 && p.answer === answer; i++) { await page.waitForTimeout(50); p = await stored(); }
    assert.notEqual(p.answer, answer);
    assert.deepEqual([marks(p), p.entries.some((e) => e.pos), p.entries.slice(0, 4).every((e) => e.hex)], [kept, false, true]);
  });
  await step("a new markup of the photo that is stopped halfway drops nothing", async () => {
    await choose(await menuItem("Заменить фото легенды"), PHOTO); await seen(() => window.toasts.length); await page.waitForTimeout(500);
    await press(link("Разметить")); await inMarkup(); await mark(PAPER, [0, 1].map(SQUARE)); await close("done");
    const p = await stored();
    assert.deepEqual([marks(p), p.entries.map((e) => !!e.pos)], [kept, [true, true, false, false, false]]);
  });
  await step("the photo is removed, marks stay", async () => {
    await press(await menuItem("Убрать фото легенды")); await press(page.locator(".sheet .btn.danger"));
    await seen(() => !document.querySelector(".sheet") && !document.querySelector(".pic.low"));
    const p = await stored();
    assert.deepEqual([p.image, marks(p)], [null, kept]);
    assert.ok(await link("Добавить фото").isVisible());
  });
  await shot("5_marked_no_photo");
  await step("a photo added to a marked page is only shown", async () => {
    await choose(link("Добавить фото"), ANSWER); await loaded(LOW);
    assert.equal(await page.locator(".markup").count(), 0);
  });
  await shot("6_portrait_photo");
  await step("everything is there after a restart", async () => {
    await t.restart("#/p/demo12"); await loaded(LOW); await loaded(TOP);
    assert.equal(marks(await stored()), kept);
    assert.equal(await page.locator("main .row").count(), 5);
  });
});

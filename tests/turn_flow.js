// Browser script for tools/shoot.mjs: legend marks must stay on their squares when the picture is turned.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const db = await import("./js/store.js");
  const { decodeImage } = await import("./js/images.js");
  const page = async () => { const p = await db.get("projects", "demo10"); for (const k of ["answer", "answerThumb", "result"]) p[k] = await db.getPicture(p[k]); return p; };
  const menu = (label) => { document.querySelector(".burger").click(); [...document.querySelectorAll(".menu button")].find((b) => b.textContent === label).click(); };
  const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await wait(50); } throw new Error("timeout: " + fn); };
  /** Mean colour of a small patch around every mark, read from the stored picture. */
  const patches = async (blob, entries) => {
    const { ctx, w, h } = await decodeImage(blob, Infinity);
    return { size: [w, h], colors: entries.map((e) => {
      const d = ctx.getImageData(Math.floor(e.pos[0]) - 4, Math.floor(e.pos[1]) - 4, 9, 9).data, m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) m[c] += d[i + c] / 81;
      return m;
    }) };
  };
  const worst = (a, b) => Math.max(...a.colors.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - b.colors[i][k])))));
  const out = {};

  // 1. mark up on the finished picture, no turn: the reference
  const picks0 = (await page()).entries.filter((e) => e.pick).length;
  window.__mpDebug = null;
  menu("Разметить по готовой картинке");
  await until(() => window.__mpDebug);
  let d = window.__mpDebug;
  d.zoom(4); d.tapImage(600, 1632);
  for (let i = 0; i < 24; i++) d.tapImage(120.35 + 40.7 * i, 1594.5);
  d.finish(); await until(async () => (await page()).legendSource === "answer");
  await wait(200);
  const p1 = await page(), ref = await patches(p1.answer, p1.entries);
  out.reference = { size: ref.size, marks: p1.entries.length, picksKept: p1.entries.filter((e) => e.pick).length === picks0 };

  // 2. turn inside the markup («Доразметить легенду»), then finish
  window.__mpDebug = null;
  menu("Доразметить легенду");
  await until(() => window.__mpDebug);
  document.querySelector(".markup .turn").click();
  window.__mpDebug.finish(); await wait(900);
  const p2 = await page(), a2 = await patches(p2.answer, p2.entries);
  out.turnedInMarkup = { size: a2.size, worstColorShift: +worst(ref, a2).toFixed(1), sameHex: p2.entries.every((e, i) => e.hex === p1.entries[i].hex) };

  // 3. three quick taps on the page: a full circle in total
  for (let i = 0; i < 3; i++) document.querySelector(".answer-box .turn").click();
  await until(async () => { const p = await page(); return Math.abs(p.entries[0].pos[0] - p1.entries[0].pos[0]) < 0.01 && Math.abs(p.entries[0].pos[1] - p1.entries[0].pos[1]) < 0.01; });
  await wait(300);
  const p3 = await page(), a3 = await patches(p3.answer, p3.entries);
  const t3 = await decodeImage(p3.answerThumb, Infinity);
  out.threeQuickTaps = { size: a3.size, thumb: [t3.w, t3.h], worstColorShift: +worst(ref, a3).toFixed(1), marksBack: p3.entries.every((e, i) => Math.hypot(e.pos[0] - p1.entries[i].pos[0], e.pos[1] - p1.entries[i].pos[1]) < 0.01), kb: [p1.answer.size, p3.answer.size].map((n) => Math.round(n / 1024)) };

  // 4. turn once more from the menu and open the markup for a look
  menu("Повернуть готовую картинку"); await wait(900);
  window.__mpDebug = null;
  menu("Доразметить легенду");
  await until(() => window.__mpDebug);
  return JSON.stringify(out);
})()

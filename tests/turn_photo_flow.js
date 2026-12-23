// Browser script for tools/shoot.mjs: a legend photo turned during the markup, and turning a volume cover.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await wait(50); } throw new Error("timeout: " + fn); };
  const db = await import("./js/store.js");
  const { decodeImage } = await import("./js/images.js");
  const size = async (blob) => { const { w, h } = await decodeImage(blob, Infinity); return [w, h]; };
  const file = new File([await (await fetch("tests/legend_photo.jpg")).blob()], "photo.jpg", { type: "image/jpeg" });
  HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return;
    const dt = new DataTransfer(); dt.items.add(file); this.files = dt.files; this.dispatchEvent(new Event("change"));
  };
  const out = { file: await size(file) };

  window.__mpDebug = null;
  [...document.querySelectorAll("main button")].find((b) => b.textContent === "Сфотографировать легенду").click();
  await until(() => window.__mpDebug && document.querySelector(".markup canvas").width !== 300); // the stage has got its size: 300 is a canvas nobody has sized yet
  document.querySelector(".markup .turn").click();
  window.__mpDebug.tapImage(20, 20); window.__mpDebug.tapImage(200, 200); window.__mpDebug.finish();
  await until(async () => (await db.get("projects", "demo12")).entries.length);
  const p = await db.get("projects", "demo12");
  out.photo = { size: await size(await db.getPicture(p.image)), marks: p.entries.length, pos: p.entries[0].pos.map(Math.round), source: p.legendSource };

  location.hash = "#/b/book1"; await wait(500);
  document.querySelector(".cover").click();
  await until(async () => (await db.get("books", "book1")).cover);
  await wait(300);
  const before = await size(await db.getPicture((await db.get("books", "book1")).cover));
  document.querySelector(".cover").click(); await wait(200);
  [...document.querySelectorAll(".sheet button")].find((b) => b.textContent === "Повернуть обложку").click();
  await wait(900);
  const b = await db.get("books", "book1");
  const img = document.querySelector(".cover-full");
  out.cover = { before, after: await size(await db.getPicture(b.cover)), thumb: await size(await db.getPicture(b.coverThumb)), shown: [img.naturalWidth, img.naturalHeight], sheetOpen: !!document.querySelector(".sheet") };
  return JSON.stringify(out);
})()

// Browser script for tools/shoot.mjs: photo of the coloured page (add, turn, backup, remove).
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await wait(50); } throw new Error("timeout: " + fn); };
  const db = await import("./js/store.js");
  const { decodeImage, toJpeg } = await import("./js/images.js");
  const page = async () => { const p = await db.get("projects", "demo10"); for (const k of ["answer", "answerThumb", "result"]) p[k] = await db.getPicture(p[k]); return p; };
  const size = async (blob) => { const { w, h } = await decodeImage(blob, Infinity); return [w, h]; };
  const btn = (root, text) => [...document.querySelectorAll(root + " button")].find((b) => b.textContent === text);
  const menu = (label) => { document.querySelector(".burger").click(); const b = btn(".menu", label); if (b) b.click(); return !!b; };
  const ADD = "Добавить фото того, что получилось";
  const out = { offeredBeforeFinish: !!btn("main", ADD) };

  // a 12 Mpx "phone photo" of the coloured page
  const { canvas } = await decodeImage(await (await fetch("tests/demo_answer.jpg")).blob(), Infinity);
  const c = document.createElement("canvas"); c.width = 3024; c.height = 4032;
  const x = c.getContext("2d"); x.fillStyle = "#b9a48c"; x.fillRect(0, 0, c.width, c.height);
  x.translate(1512, 2016); x.rotate(-0.03); x.filter = "sepia(0.25) brightness(0.95)"; x.drawImage(canvas, -1310, -1800, 2620, 3600);
  const file = new File([await toJpeg(c, 0.9)], "result.jpg", { type: "image/jpeg" });
  HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return;
    const dt = new DataTransfer(); dt.items.add(file); this.files = dt.files; this.dispatchEvent(new Event("change"));
  };

  // tick everything: the page offers to add the photo
  window.scrollTo(0, 900); await wait(50);
  const y0 = window.scrollY;
  document.querySelector('.check[aria-pressed="false"]').click(); await wait(150);
  out.scrollAfterTick = [Math.round(y0), Math.round(window.scrollY)];
  for (let i = 0; i < 30 && document.querySelector('.check[aria-pressed="false"]'); i++) { document.querySelector('.check[aria-pressed="false"]').click(); await wait(40); }
  out.offeredWhenFinished = !!btn("main", ADD);

  const p0 = await page();
  let t = performance.now();
  btn("main", ADD).click(); await until(async () => (await page()).result); out.addMs = Math.round(performance.now() - t);
  await wait(200);
  const p1 = await page();
  out.added = { size: await size(p1.result), kb: Math.round(p1.result.size / 1024), cards: document.querySelectorAll(".pics.two .pic").length };

  t = performance.now();
  menu("Повернуть фото результата"); await until(async () => (await page()).result.size !== p1.result.size); out.turnMs = Math.round(performance.now() - t);
  const p2 = await page();
  out.turned = { result: await size(p2.result), answerUntouched: p2.answer.size === p0.answer.size, marksUntouched: JSON.stringify(p2.entries) === JSON.stringify(p0.entries) };

  await db.importAll(JSON.parse(JSON.stringify(await db.exportAll())));
  const p3 = await page();
  out.backup = p3.result instanceof Blob && p3.result.size === p2.result.size;

  await wait(200);
  menu("Убрать фото результата"); await wait(100);
  btn(".sheet", "Отмена").click(); await wait(100);
  out.keptOnCancel = !!(await page()).result;
  menu("Убрать фото результата"); await wait(100);
  btn(".sheet", "Убрать").click(); await wait(200);
  out.removed = (await page()).result === null;
  out.menuAdd = menu("Добавить фото результата"); await until(async () => (await page()).result); await wait(300);
  window.scrollTo(0, 0);
  return JSON.stringify(out);
})()

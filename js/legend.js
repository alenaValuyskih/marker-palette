// Legend markup: open a photo, tap the white paper once, then tap the legend squares in order.
import { h, legendSquare, ask, toast } from "./ui.js";
import { rgbToLab, labToHex, dominantColor, paperColor } from "./color.js";
import { nextLabel } from "./match.js";
import { uid } from "./store.js";

const MAX_SIDE = 2400;

/** Opens the system picker (camera or photo library on iPhone). Must be called inside a user gesture. */
export function pickImage() {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: "image/*", class: "pickfile" });
    input.addEventListener("change", () => { resolve(input.files?.[0] || null); input.remove(); }, { once: true });
    document.body.append(input);
    input.click();
  });
}

/** Decode a photo (EXIF orientation applied by the browser) into a canvas no larger than MAX_SIDE. */
async function decode(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), hgt = Math.round(img.naturalHeight * k);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = hgt;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, hgt);
    return { canvas, ctx, w, h: hgt };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toJpeg = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));

/**
 * Full-screen markup. Resolves with the updated project or null when cancelled.
 * @param {object} project  {title, image?:Blob, paper?:number[], entries:[]}
 * @param {Blob|null} newImage  a freshly picked photo, replaces the stored one
 */
export async function markup(project, newImage = null) {
  const src = await decode(newImage || project.image);
  const imageBlob = newImage ? await toJpeg(src.canvas) : project.image;
  const startNew = !!newImage;
  let paper = startNew ? null : project.paper || null;
  let entries = (startNew ? [] : project.entries || []).map((e) => ({ ...e }));
  const keepPicks = new Map((project.entries || []).map((e) => [e.label, e]));
  let selected = null;

  return new Promise((resolve) => {
    const hint = h("p", { class: "hint" });
    const stage = h("div", { class: "stage" });
    const canvas = h("canvas");
    stage.append(canvas);
    const chips = h("div", { class: "chips" });
    const actions = h("div", { class: "btn-row", style: { marginTop: "8px" } });
    const root = h("div", { class: "markup" },
      h("header", { class: "topbar" },
        h("button", { class: "back", onclick: () => finish(null) }, "Отмена"),
        hint),
      stage,
      h("div", { class: "tray" }, chips, actions));
    document.body.append(root);

    // ---- view transform
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    let view = { s: 1, x: 0, y: 0 };
    const ctx = canvas.getContext("2d");
    function fit() {
      const r = stage.getBoundingClientRect();
      canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
      const s = Math.min(r.width / src.w, r.height / src.h);
      view = { s, x: (r.width - src.w * s) / 2, y: (r.height - src.h * s) / 2 };
      draw();
    }
    const toImg = (px, py) => [(px - view.x) / view.s, (py - view.y) / view.s];
    const toScr = (ix, iy) => [ix * view.s + view.x, iy * view.s + view.y];
    // test hook (tests/markup only): drive taps in image coordinates
    if ("__mpDebug" in window) window.__mpDebug = { tapImage: (ix, iy) => onTap(...toScr(ix, iy)), zoom: (k) => { view.s *= k; draw(); }, entries: () => entries, paper: () => paper, finish: () => finish(true) };

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src.canvas, view.x, view.y, src.w * view.s, src.h * view.s);
      const mark = (ix, iy, text, color, sel) => {
        const [sx, sy] = toScr(ix, iy);
        const rr = Math.max(7, Math.min(13, 6 + view.s * 6));
        ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill();
        ctx.lineWidth = sel ? 4 : 2.5; ctx.strokeStyle = sel ? "#5b4bdb" : "#fff"; ctx.stroke();
        ctx.fillStyle = color === "#ffffff" ? "#262a33" : "#fff";
        ctx.font = `600 ${Math.round(rr)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(text, sx, sy + 0.5);
      };
      if (paper?.pos) mark(paper.pos[0], paper.pos[1], "Б", "#ffffff", false);
      for (const e of entries) mark(e.pos[0], e.pos[1], e.label, "rgba(38,42,51,0.82)", e === selected);
    }

    // ---- sampling
    function sampleAt(ix, iy, rScreen) {
      const r = Math.max(2, Math.round(rScreen / view.s));
      const x0 = Math.max(0, Math.round(ix - r)), y0 = Math.max(0, Math.round(iy - r));
      const w = Math.min(src.w - x0, 2 * r + 1), hh = Math.min(src.h - y0, 2 * r + 1);
      return src.ctx.getImageData(x0, y0, Math.max(1, w), Math.max(1, hh)).data;
    }
    function recolor(e) {
      e.lab = rgbToLab(e.rgb, paper.rgb).map((v) => Math.round(v * 10) / 10);
      e.hex = labToHex(e.lab);
    }

    function onTap(px, py) {
      const [ix, iy] = toImg(px, py);
      if (ix < 0 || iy < 0 || ix >= src.w || iy >= src.h) return;
      const hit = entries.find((e) => { const [sx, sy] = toScr(e.pos[0], e.pos[1]); return Math.hypot(sx - px, sy - py) < 18; });
      if (hit) { selected = hit === selected ? null : hit; render(); return; }
      if (!paper) {
        paper = { rgb: paperColor(sampleAt(ix, iy, 14)), pos: [ix, iy] };
        entries.forEach(recolor);
        render();
        return;
      }
      const label = nextLabel(entries.map((e) => e.label));
      const prev = keepPicks.get(label);
      const e = { id: prev?.id || uid(), label, rgb: dominantColor(sampleAt(ix, iy, 7)), pos: [ix, iy], pick: prev?.pick || null, done: prev?.done || false };
      recolor(e);
      entries.push(e);
      selected = null;
      render();
    }

    // ---- gestures: one finger pans, two fingers zoom, a short still touch is a tap
    const pts = new Map();
    let gesture = null;
    stage.addEventListener("pointerdown", (ev) => {
      stage.setPointerCapture(ev.pointerId);
      pts.set(ev.pointerId, [ev.offsetX, ev.offsetY]);
      if (pts.size === 1) gesture = { tap: true, t: performance.now(), start: [ev.offsetX, ev.offsetY], last: [ev.offsetX, ev.offsetY] };
      else gesture = { tap: false, pinch: pinchState() };
    });
    stage.addEventListener("pointermove", (ev) => {
      if (!pts.has(ev.pointerId)) return;
      pts.set(ev.pointerId, [ev.offsetX, ev.offsetY]);
      if (!gesture) return;
      if (pts.size >= 2) {
        const now = pinchState(), was = gesture.pinch || now;
        const k = now.d / was.d;
        const s = Math.min(Math.max(view.s * k, 0.05), 20);
        const kk = s / view.s;
        view.x = now.cx - (was.cx - view.x) * kk;
        view.y = now.cy - (was.cy - view.y) * kk;
        view.s = s;
        gesture.pinch = now; gesture.tap = false;
        draw();
      } else {
        const [x, y] = [ev.offsetX, ev.offsetY];
        if (Math.hypot(x - gesture.start[0], y - gesture.start[1]) > 8) gesture.tap = false;
        if (!gesture.tap) { view.x += x - gesture.last[0]; view.y += y - gesture.last[1]; draw(); }
        gesture.last = [x, y];
      }
    });
    const end = (ev) => {
      if (!pts.has(ev.pointerId)) return;
      pts.delete(ev.pointerId);
      if (gesture?.tap && pts.size === 0 && performance.now() - gesture.t < 500) onTap(ev.offsetX, ev.offsetY);
      if (pts.size === 0) gesture = null;
      else if (pts.size === 1) { const [p] = pts.values(); gesture = { tap: false, start: p, last: p }; }
    };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    function pinchState() {
      const [a, b] = [...pts.values()];
      return { d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 };
    }
    stage.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const k = Math.exp(-ev.deltaY * 0.0015);
      const s = Math.min(Math.max(view.s * k, 0.05), 20), kk = s / view.s;
      view.x = ev.offsetX - (ev.offsetX - view.x) * kk;
      view.y = ev.offsetY - (ev.offsetY - view.y) * kk;
      view.s = s; draw();
    }, { passive: false });

    // ---- tray
    function render() {
      hint.textContent = !paper
        ? "Тапни по белой бумаге рядом с легендой"
        : selected
          ? `Метка «${selected.label}»: переименуй или удали`
          : `Приблизь пальцами и тапни по квадрату «${nextLabel(entries.map((e) => e.label))}»`;
      chips.replaceChildren(...entries.map((e) => {
        const sq = legendSquare(e, e === selected ? "sel" : "");
        return h("button", { style: { border: 0, padding: 0, background: "none" }, "aria-label": "Метка " + e.label,
          onclick: () => { selected = e === selected ? null : e; render(); } }, sq);
      }));
      const btns = [];
      if (selected) {
        btns.push(h("button", { class: "btn", onclick: rename }, "Переименовать"));
        btns.push(h("button", { class: "btn danger", onclick: () => { entries = entries.filter((x) => x !== selected); selected = null; render(); } }, "Удалить"));
      } else {
        btns.push(h("button", { class: "btn", disabled: !paper, onclick: () => { paper = null; render(); } }, "Белое заново"));
        btns.push(h("button", { class: "btn primary", disabled: !entries.length, onclick: () => finish(true) }, `Готово (${entries.length})`));
      }
      actions.replaceChildren(...btns);
      draw();
    }
    async function rename() {
      const target = selected;
      const v = await ask("Новая метка", { value: target.label });
      if (!v) return;
      if (entries.some((e) => e !== target && e.label === v)) { toast(`Метка «${v}» уже есть`); return; }
      const prev = keepPicks.get(v);
      target.label = v;
      if (prev && !target.pick) { target.pick = prev.pick; target.done = prev.done; target.id = prev.id; }
      render();
    }

    function finish(ok) {
      window.removeEventListener("resize", fit);
      root.remove();
      if (!ok) return resolve(null);
      resolve({ ...project, image: imageBlob, paper, entries: entries.map(({ id, label, rgb, pos, lab, hex, pick, done }) => ({ id, label, rgb, pos, lab, hex, pick: pick || null, done: !!done })) });
    }

    window.addEventListener("resize", fit);
    requestAnimationFrame(() => { fit(); render(); });
  });
}

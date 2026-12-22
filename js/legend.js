// Legend markup: on a photo or on the finished picture, tap the white paper once, then the legend squares in order.
import { h, legendSquare, ask, toast, turnButton } from "./ui.js";
import { rgbToLab, labToHex, swatchColor, paperColor } from "./color.js";
import { nextLabel } from "./match.js";
import { uid } from "./store.js";
import { decodeImage, turnCanvas, turnPoint } from "./images.js";
import { panZoomStage } from "./viewer.js";

/** Opens the system picker (camera or photo library on iPhone). Must be called inside a user gesture. */
export function pickImage() {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: "image/*", class: "pickfile" });
    const done = () => { resolve(input.files?.[0] || null); input.remove(); };
    input.addEventListener("change", done, { once: true });
    input.addEventListener("cancel", done, { once: true });
    document.body.append(input);
    input.click();
  });
}

/** Distance between neighbouring marks: the median of the distances to the nearest one. Null for a single mark. */
export function markSpacing(points) {
  if (points.length < 2) return null;
  const nearest = points.map((p) => Math.min(...points.filter((q) => q !== p).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))).sort((a, b) => a - b);
  return nearest[nearest.length >> 1];
}

/**
 * Full-screen markup.
 * @param {object} project  page with {paper, entries}
 * @param {Blob} imageBlob  picture to mark up (legend photo or finished picture)
 * @param {boolean} fresh   start from scratch (a new picture) instead of continuing the current markup
 * @returns {Promise<{paper:object, entries:object[], turns:number}|null>} null when cancelled; turns = clockwise quarter
 *   turns made here, the marks are in the coordinates of the turned picture
 */
export async function markup(project, imageBlob, fresh) {
  let src = await decodeImage(imageBlob, 2400);
  let turns = 0;
  let paper = fresh ? null : project.paper || null;
  let entries = (fresh ? [] : project.entries || []).map((e) => ({ ...e }));
  const keepPicks = new Map((project.entries || []).map((e) => [e.label, e]));
  let selected = null;

  return new Promise((resolve) => {
    const hint = h("p", { class: "hint" });
    const stage = h("div", { class: "stage" });
    const chips = h("div", { class: "chips" });
    const actions = h("div", { class: "btn-row", style: { marginTop: "8px" } });
    const root = h("div", { class: "markup" },
      h("header", { class: "topbar" },
        h("div", { class: "bar" }, h("button", { class: "back", onclick: () => finish(false) }, "Отмена"), turnButton(turn)), hint),
      stage,
      h("div", { class: "tray" }, chips, actions));
    document.body.append(root);

    const mark = (ctx, api, ix, iy, text, color, sel) => {
      const [sx, sy] = api.toScr(ix, iy);
      const rr = Math.max(7, Math.min(13, 6 + api.view.s * 6));
      ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill();
      ctx.lineWidth = sel ? 4 : 2.5; ctx.strokeStyle = sel ? "#5b4bdb" : "#fff"; ctx.stroke();
      ctx.fillStyle = color === "#ffffff" ? "#262a33" : "#fff";
      ctx.font = `600 ${Math.round(rr)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(text, sx, sy + 0.5);
    };
    const stageApi = panZoomStage(stage, src.canvas, {
      onTap,
      overlay: (ctx, api) => {
        if (paper?.pos) mark(ctx, api, paper.pos[0], paper.pos[1], "Б", "#ffffff", false);
        for (const e of entries) if (e.pos) mark(ctx, api, e.pos[0], e.pos[1], e.label, "rgba(38,42,51,0.82)", e === selected);
      },
    });
    // test hook (tests/markup only): drive taps in image coordinates
    if ("__mpDebug" in window) window.__mpDebug = { toScr: stageApi.toScr, tapImage: (ix, iy) => onTap(...stageApi.toScr(ix, iy)), zoom: (k) => stageApi.zoom(k), entries: () => entries, paper: () => paper, turn, finish: () => finish(true) };

    function turn() {
      const { w, h: height } = src;
      const canvas = turnCanvas(src.canvas, 1);
      src = { canvas, ctx: canvas.getContext("2d"), w: canvas.width, h: canvas.height };
      if (paper?.pos) paper = { ...paper, pos: turnPoint(paper.pos, w, height, 1) };
      for (const e of entries) if (e.pos) e.pos = turnPoint(e.pos, w, height, 1);
      turns = (turns + 1) % 4;
      stageApi.setSource(canvas);
    }

    /** Pixels around a point of the picture, r pixels each way, cut at the picture's edges. */
    function patch([ix, iy], r) {
      const x = Math.floor(ix), y = Math.floor(iy);
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r);
      return src.ctx.getImageData(x0, y0, Math.min(src.w, x + r + 1) - x0, Math.min(src.h, y + r + 1) - y0).data;
    }
    const underFinger = () => Math.max(2, Math.round(14 / stageApi.view.s));
    /**
     * Read the colours of all marks. The patch must fit into a square whatever the zoom is, otherwise neighbours and
     * the picture win; the size of a square is known from the distance between the marks, so every new mark rereads all.
     */
    function readColors() {
      if (!paper) return;
      const marked = entries.filter((e) => e.pos);
      const spacing = markSpacing(marked.map((e) => e.pos));
      const r = spacing ? Math.max(2, Math.round(spacing * 0.35)) : underFinger();
      for (const e of marked) {
        e.rgb = swatchColor(patch(e.pos, r), paper.rgb);
        e.lab = rgbToLab(e.rgb, paper.rgb).map((v) => Math.round(v * 10) / 10);
        e.hex = labToHex(e.lab);
      }
    }

    function onTap(px, py) {
      const [ix, iy] = stageApi.toImg(px, py);
      if (ix < 0 || iy < 0 || ix >= src.w || iy >= src.h) return;
      const hit = entries.find((e) => { if (!e.pos) return false; const [sx, sy] = stageApi.toScr(e.pos[0], e.pos[1]); return Math.hypot(sx - px, sy - py) < 18; });
      if (hit) { selected = hit === selected ? null : hit; render(); return; }
      if (!paper) {
        paper = { rgb: paperColor(patch([ix, iy], underFinger())), pos: [ix, iy] };
        readColors();
        render();
        return;
      }
      const label = nextLabel(entries.map((e) => e.label));
      const prev = keepPicks.get(label);
      const e = { id: prev?.id || uid(), label, rgb: null, pos: [ix, iy], pick: prev?.pick || null, done: prev?.done || false };
      entries.push(e);
      readColors();
      selected = null;
      render();
    }

    function render() {
      hint.textContent = !paper
        ? "Тапни по белой бумаге рядом с легендой"
        : selected
          ? `Метка «${selected.label}»: переименуй или удали`
          : `Приблизь пальцами и тапни по квадрату «${nextLabel(entries.map((e) => e.label))}»`;
      chips.replaceChildren(...entries.map((e) => h("button", {
        style: { border: 0, padding: 0, background: "none" }, "aria-label": "Метка " + e.label,
        onclick: () => { selected = e === selected ? null : e; render(); },
      }, legendSquare(e, e === selected ? "sel" : ""))));
      const btns = [];
      if (selected) {
        btns.push(h("button", { class: "btn", onclick: rename }, "Переименовать"));
        btns.push(h("button", { class: "btn danger", onclick: () => { entries = entries.filter((x) => x !== selected); selected = null; render(); } }, "Удалить"));
      } else {
        btns.push(h("button", { class: "btn", disabled: !paper, onclick: () => { paper = null; render(); } }, "Белое заново"));
        btns.push(h("button", { class: "btn primary", disabled: !entries.length, onclick: () => finish(true) }, `Готово (${entries.length})`));
      }
      actions.replaceChildren(...btns);
      stageApi.draw();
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
      stageApi.destroy();
      root.remove();
      if (!ok) return resolve(null);
      resolve({ paper, turns, entries: entries.map(({ id, label, rgb, pos, lab, hex, pick, done }) => ({ id, label, rgb, pos, lab, hex, pick: pick || null, done: !!done })) });
    }

    readColors(); // marks read by an earlier version with a too wide patch are corrected by just opening the markup
    render();
  });
}

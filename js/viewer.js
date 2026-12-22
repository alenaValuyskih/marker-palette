// Pan-and-zoom stage for a picture: one finger pans, two fingers zoom, a short still touch is a tap.
// Used by the legend markup (taps sample colours) and by the full-screen picture viewer.
import { h, turnButton } from "./ui.js";
import { decodeImage, turnCanvas } from "./images.js";

/**
 * @param {HTMLElement} stage  positioned container that the canvas fills
 * @param {{width:number,height:number}} src  canvas or image to draw
 * @param {{onTap?:(x:number,y:number)=>void, overlay?:(ctx:CanvasRenderingContext2D, api:object)=>void, doubleTapZoom?:boolean}} opt
 */
export function panZoomStage(stage, src, { onTap = null, overlay = null, doubleTapZoom = false } = {}) {
  const canvas = h("canvas");
  stage.append(canvas);
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let view = { s: 1, x: 0, y: 0 };
  let fitScale = 1;
  let fitted = true; // the whole picture is shown: nobody has zoomed or moved it yet
  let size = { w: 0, h: 0 };

  const api = {
    get view() { return view; },
    toImg: (px, py) => [(px - view.x) / view.s, (py - view.y) / view.s],
    toScr: (ix, iy) => [ix * view.s + view.x, iy * view.s + view.y],
    fit, draw,
    /** Show another picture (the same one turned) on this stage. */
    setSource(next) { src = next; fit(); },
    zoom(k, cx, cy) { zoomAt(k, cx ?? stage.clientWidth / 2, cy ?? stage.clientHeight / 2); },
    destroy() { observer.disconnect(); canvas.remove(); },
  };

  function fit() {
    fitScale = Math.min(size.w / src.width, size.h / src.height);
    view = { s: fitScale, x: (size.w - src.width * fitScale) / 2, y: (size.h - src.height * fitScale) / 2 };
    fitted = true;
    draw();
  }

  /**
   * The canvas must always be as large as the stage it is shown in. The stage changes whenever a hint or buttons
   * appear around it; a canvas left at the old size is squeezed on the screen and touches miss what is drawn.
   */
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const was = size;
    size = { w: r.width, h: r.height };
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    if (fitted) return fit();
    fitScale = Math.min(size.w / src.width, size.h / src.height);
    view.x += (size.w - was.w) / 2; view.y += (size.h - was.h) / 2; // the middle stays in the middle
    draw();
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, view.x, view.y, src.width * view.s, src.height * view.s);
    overlay?.(ctx, api);
  }

  function zoomAt(k, cx, cy) {
    const s = Math.min(Math.max(view.s * k, fitScale * 0.5), fitScale * 40);
    const kk = s / view.s;
    view = { s, x: cx - (cx - view.x) * kk, y: cy - (cy - view.y) * kk };
    fitted = false;
    draw();
  }

  const pts = new Map();
  let gesture = null;
  let lastTap = null;
  const pinch = () => {
    const [a, b] = [...pts.values()];
    return { d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 };
  };

  stage.addEventListener("pointerdown", (ev) => {
    stage.setPointerCapture(ev.pointerId);
    pts.set(ev.pointerId, [ev.offsetX, ev.offsetY]);
    gesture = pts.size === 1
      ? { tap: true, t: performance.now(), start: [ev.offsetX, ev.offsetY], last: [ev.offsetX, ev.offsetY] }
      : { tap: false, pinch: pinch() };
  });
  stage.addEventListener("pointermove", (ev) => {
    if (!pts.has(ev.pointerId) || !gesture) return;
    pts.set(ev.pointerId, [ev.offsetX, ev.offsetY]);
    if (pts.size >= 2) {
      const now = pinch(), was = gesture.pinch || now;
      view.x += now.cx - was.cx; view.y += now.cy - was.cy;
      gesture.pinch = now; gesture.tap = false;
      zoomAt(now.d / was.d, now.cx, now.cy);
    } else {
      const [x, y] = [ev.offsetX, ev.offsetY];
      if (Math.hypot(x - gesture.start[0], y - gesture.start[1]) > 8) gesture.tap = false;
      if (!gesture.tap) { view.x += x - gesture.last[0]; view.y += y - gesture.last[1]; fitted = false; draw(); }
      gesture.last = [x, y];
    }
  });
  const end = (ev) => {
    if (!pts.has(ev.pointerId)) return;
    pts.delete(ev.pointerId);
    if (gesture?.tap && pts.size === 0 && performance.now() - gesture.t < 500) {
      const now = performance.now();
      if (doubleTapZoom && lastTap && now - lastTap.t < 320 && Math.hypot(ev.offsetX - lastTap.x, ev.offsetY - lastTap.y) < 30) {
        if (view.s > fitScale * 1.5) fit(); else zoomAt(3, ev.offsetX, ev.offsetY);
        lastTap = null;
      } else {
        lastTap = { t: now, x: ev.offsetX, y: ev.offsetY };
        onTap?.(ev.offsetX, ev.offsetY);
      }
    }
    if (pts.size === 0) gesture = null;
    else if (pts.size === 1) { const [p] = pts.values(); gesture = { tap: false, start: p, last: p }; }
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("wheel", (ev) => { ev.preventDefault(); zoomAt(Math.exp(-ev.deltaY * 0.0015), ev.offsetX, ev.offsetY); }, { passive: false });
  const observer = new ResizeObserver(resize); // calls once at the start, then on every change, before it is painted
  observer.observe(stage);
  return api;
}

/**
 * Full-screen picture with pinch zoom; double tap zooms in and back.
 * onTurn is called after each clockwise quarter turn: the caller stores the turned picture.
 */
export async function openImageViewer(blob, title, onTurn) {
  let { canvas } = await decodeImage(blob, 4096);
  const stage = h("div", { class: "stage" });
  const turn = () => { canvas = turnCanvas(canvas, 1); api.setSource(canvas); onTurn(); };
  const close = () => { api.destroy(); root.remove(); };
  const root = h("div", { class: "markup viewer", role: "dialog", "aria-label": title },
    h("header", { class: "topbar" },
      h("div", { class: "bar" }, h("button", { class: "back", onclick: close }, "Закрыть"), turnButton(turn)),
      h("p", { class: "hint" }, title)),
    stage);
  document.body.append(root);
  const api = panZoomStage(stage, canvas, { doubleTapZoom: true });
}

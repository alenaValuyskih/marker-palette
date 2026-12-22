// Small DOM helpers. Every user-provided string goes in as text, never as markup.
import { hexToRgb } from "./color.js";

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

/** Readable label colour on top of a swatch. */
export function inkOn(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? "#262a33" : "#ffffff";
}

/** Printed legend square with its label. */
export function legendSquare(entry, cls = "") {
  if (!entry.hex) return h("span", { class: "sq empty " + cls }, entry.label);
  return h("span", { class: "sq " + cls, style: { background: entry.hex, color: inkOn(entry.hex) } }, entry.label);
}

/** Acrylic dab of a marker (or an empty one for a manual code). */
export function dab(marker, cls = "") {
  if (!marker || !marker.hex) return h("span", { class: "dab none " + cls, "aria-hidden": "true" });
  const st = marker.status && marker.status !== "ok" ? " " + marker.status : "";
  return h("span", { class: "dab " + cls + st, style: { background: marker.hex }, "aria-hidden": "true" });
}

export function dots(level) {
  return h("span", { class: "dots", "aria-hidden": "true" }, [1, 2, 3].map((i) => h("b", { class: i <= level ? "on" : "" })));
}

let openSheet = null;

/** Bottom sheet. Returns a close() function. */
export function sheet(...content) {
  closeSheet();
  const scrim = h("div", { class: "scrim", onclick: () => closeSheet() });
  const panel = h("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, h("div", { class: "handle" }), ...content);
  document.body.append(scrim, panel);
  openSheet = { scrim, panel };
  const first = panel.querySelector("input, button");
  if (first && first.tagName === "INPUT") setTimeout(() => first.focus(), 250);
  return closeSheet;
}

export function closeSheet() {
  if (!openSheet) return;
  openSheet.scrim.remove();
  openSheet.panel.remove();
  openSheet = null;
}

export function toast(text, ms = 2200) {
  const el = h("div", { class: "toast", role: "status" }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}

/** Ask for a line of text in a sheet. Resolves with the text or null. */
export function ask(title, { value = "", placeholder = "", ok = "Сохранить" } = {}) {
  return new Promise((resolve) => {
    const input = h("input", { class: "field", value, placeholder, enterkeyhint: "done" });
    const done = (v) => { closeSheet(); resolve(v); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") done(input.value.trim() || null); });
    sheet(
      h("h2", {}, title),
      h("div", { style: { marginTop: "14px" } }, input),
      h("div", { class: "btn-row" },
        h("button", { class: "btn", onclick: () => done(null) }, "Отмена"),
        h("button", { class: "btn primary", onclick: () => done(input.value.trim() || null) }, ok)),
    );
  });
}

export function confirmSheet(title, text, ok = "Да", danger = false) {
  return new Promise((resolve) => {
    const done = (v) => { closeSheet(); resolve(v); };
    sheet(
      h("h2", {}, title),
      text ? h("p", { class: "meta", style: { fontSize: "15px" } }, text) : null,
      h("div", { class: "btn-row" },
        h("button", { class: "btn", onclick: () => done(false) }, "Отмена"),
        h("button", { class: "btn " + (danger ? "danger" : "primary"), onclick: () => done(true) }, ok)),
    );
  });
}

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

const ICONS = {
  menu: "M4 7h16M4 12h16M4 17h16",
  turn: "M22 4v6h-6M19.8 15a8.5 8.5 0 1 1-2-9L22 10",
};

function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", class: "icon", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

/** Round button that turns a picture a quarter clockwise. */
export const turnButton = (onTurn, cls = "") =>
  h("button", { class: "icon-btn turn " + cls, "aria-label": "Повернуть картинку", onclick: onTurn }, icon("turn"));

/**
 * Burger button with a drop-down menu.
 * @param {string} label  spoken name of the menu
 * @param {() => Array<Array<{label:string, run:()=>void, danger?:boolean}|null|false>>} groups  asked on every opening
 */
export const burger = (label, groups) =>
  h("button", { class: "icon-btn burger", "aria-label": label, "aria-haspopup": "menu", onclick: (ev) => dropMenu(ev.currentTarget, groups()) }, icon("menu"));

function dropMenu(anchor, groups) {
  closeSheet();
  const top = Math.round(anchor.getBoundingClientRect().bottom + 8);
  const scrim = h("div", { class: "scrim", onclick: () => closeSheet() });
  const panel = h("div", { class: "menu", role: "menu", style: { top: top + "px", maxHeight: `calc(100dvh - ${top + 16}px)` } },
    groups.map((items) => items.filter(Boolean)).filter((items) => items.length).map((items) =>
      h("div", { class: "menu-group", role: "group" }, items.map(({ label, run, danger }) =>
        // run inside the tap itself: the photo picker needs the user gesture
        h("button", { class: danger ? "danger" : "", role: "menuitem", onclick: () => { closeSheet(); run(); } }, label)))));
  document.body.append(scrim, panel);
  openSheet = { scrim, panel };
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

/**
 * Several text fields in one sheet. Resolves with {name: value} or null.
 * @param {Array<{name:string,label:string,value?:string,placeholder?:string,inputmode?:string}>} fields
 */
export function form(title, fields, ok = "Сохранить", valid = () => true) {
  return new Promise((resolve) => {
    const inputs = fields.map((f) => h("input", { class: "field", value: f.value || "", placeholder: f.placeholder || "", inputmode: f.inputmode || null, enterkeyhint: "next" }));
    const values = () => Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value.trim()]));
    const done = (v) => { closeSheet(); resolve(v); };
    const submit = () => { const v = values(); if (valid(v)) done(v); else inputs[0].focus(); };
    inputs.forEach((inp, i) => inp.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      if (i < inputs.length - 1) inputs[i + 1].focus(); else submit();
    }));
    sheet(
      h("h2", {}, title),
      fields.map((f, i) => h("label", { class: "meta", style: { display: "block", margin: "14px 4px 6px" } }, f.label, inputs[i])),
      h("div", { class: "btn-row" },
        h("button", { class: "btn", onclick: () => done(null) }, "Отмена"),
        h("button", { class: "btn primary", onclick: submit }, ok)),
    );
  });
}

/** Russian plural: plural(5, ["страница", "страницы", "страниц"]) -> "страниц". */
export function plural(n, [one, few, many]) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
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

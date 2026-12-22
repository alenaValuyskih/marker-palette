// Маркерница: раскраски, подбор маркеров, библиотека, резервная копия.
import { h, legendSquare, dab, dots, sheet, closeSheet, toast, ask, confirmSheet } from "./ui.js";
import * as db from "./store.js";
import { shortlist, remembered, closeness } from "./match.js";
import { markup, pickImage } from "./legend.js";

const app = document.getElementById("app");
const tabbar = document.getElementById("tabbar");

const state = { sets: [], markers: [], byId: new Map(), projects: [], picks: [], libraryVersion: null, persisted: false };
const STATUS_NEXT = { ok: "dry", dry: "missing", missing: "ok" };
const STATUS_WORD = { ok: "есть", dry: "засох", missing: "нет" };

// ---------------------------------------------------------------- data
async function loadAll() {
  const [sets, markers, projects, picks, ver] = await Promise.all([
    db.getAll("sets"), db.getAll("markers"), db.getAll("projects"), db.getAll("picks"), db.get("kv", "libraryVersion"),
  ]);
  state.sets = sets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.markers = markers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.byId = new Map(markers.map((m) => [m.id, m]));
  state.projects = projects.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  state.picks = picks;
  state.libraryVersion = ver?.value || null;
}

async function syncLibrary(force = false) {
  try {
    const res = await fetch("data/library.json", { cache: force ? "reload" : "default" });
    if (!res.ok) return false;
    const lib = await res.json();
    if (force || lib.version !== state.libraryVersion) { await db.seedLibrary(lib); return true; }
  } catch { /* offline: keep what is on the device */ }
  return false;
}

const setName = (id) => state.sets.find((s) => s.id === id)?.name || id;
const setOf = (id) => state.sets.find((s) => s.id === id);

function pickTitle(pick) {
  if (!pick) return null;
  if (pick.markerId) {
    const m = state.byId.get(pick.markerId);
    return m ? { code: m.code, where: setName(m.set) + (setOf(m.set)?.location ? ", " + setOf(m.set).location : ""), marker: m } : { code: pick.markerId, where: "" };
  }
  return { code: pick.manual, where: "свой код", marker: null };
}

async function saveProject(p) {
  p.updated = Date.now();
  await db.put("projects", p);
  const i = state.projects.findIndex((x) => x.id === p.id);
  if (i >= 0) state.projects[i] = p; else state.projects.unshift(p);
  state.projects.sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

// ---------------------------------------------------------------- routing
function route() {
  const parts = (location.hash.replace(/^#\/?/, "") || "").split("/");
  closeSheet();
  if (parts[0] === "p" && parts[1]) return viewProject(parts[1]);
  if (parts[0] === "markers") return viewMarkers(parts[1]);
  if (parts[0] === "backup") return viewBackup();
  return viewProjects();
}

function setTab(name) {
  for (const a of tabbar.querySelectorAll("a")) {
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

function screen(tab, header, ...body) {
  setTab(tab);
  app.replaceChildren(header, h("main", {}, ...body));
  window.scrollTo(0, 0);
}

function progressStrip(p) {
  return h("div", { class: "strip", "aria-hidden": "true" }, (p.entries || []).map((e) =>
    h("i", { class: e.done ? "done" : "todo", style: { background: e.hex || "#dfe3ea" } })));
}

// ---------------------------------------------------------------- projects
function viewProjects() {
  const header = h("header", { class: "topbar" }, h("h1", { class: "title" }, "Раскраски"));
  if (!state.projects.length) {
    return screen("projects", header, h("div", { class: "empty-state" },
      h("p", {}, "Пока ни одной раскраски. Заведи первую: дай ей название и сфотографируй легенду."),
      h("button", { class: "btn primary", onclick: newProject }, "Новая раскраска")));
  }
  const rows = state.projects.map((p) => {
    const done = p.entries.filter((e) => e.done).length;
    return h("a", { class: "row", href: "#/p/" + p.id, style: { flexDirection: "column", alignItems: "stretch", gap: "2px" } },
      h("div", { style: { display: "flex", justifyContent: "space-between", gap: "10px" } },
        h("span", { class: "code", style: { fontSize: "18px" } }, p.title),
        h("span", { class: "meta" }, p.entries.length ? `${done} из ${p.entries.length}` : "без легенды")),
      p.entries.length ? progressStrip(p) : null);
  });
  screen("projects", header, h("div", { class: "list" }, rows), h("button", { class: "fab", onclick: newProject }, "Новая раскраска"));
}

async function newProject() {
  const title = await ask("Название раскраски", { placeholder: "Например, Белоснежка, стр. 10", ok: "Создать" });
  if (!title) return;
  const p = { id: db.uid(), title, created: Date.now(), updated: Date.now(), entries: [], paper: null, image: null };
  await saveProject(p);
  location.hash = "#/p/" + p.id;
}

// ---------------------------------------------------------------- one project
function viewProject(id) {
  const p = state.projects.find((x) => x.id === id);
  if (!p) { location.hash = "#/"; return; }
  const done = p.entries.filter((e) => e.done).length;
  const header = h("header", { class: "topbar" },
    h("button", { class: "back", onclick: () => { location.hash = "#/"; } }, "‹ Раскраски"),
    h("h1", { class: "title", onclick: () => renameProject(p) }, p.title),
    h("p", { class: "subtitle" }, p.entries.length ? `Закрашено ${done} из ${p.entries.length}` : "Легенды пока нет"),
    p.entries.length ? progressStrip(p) : null);

  if (!p.entries.length) {
    return screen("projects", header, h("div", { class: "empty-state" },
      h("p", {}, "Сфотографируй легенду так, чтобы рядом было видно белую бумагу. Потом по очереди тапнешь по квадратам."),
      h("div", { class: "btn-row" },
        h("button", { class: "btn primary", onclick: () => legendFromPhoto(p) }, "Сфотографировать легенду")),
      h("div", { class: "btn-row" },
        h("button", { class: "btn ghost", onclick: () => addManual(p) }, "Добавить метку без фото"))));
  }

  const rows = p.entries.map((e) => {
    const t = pickTitle(e.pick);
    const check = h("button", { class: "check", "aria-pressed": e.done ? "true" : "false", "aria-label": e.done ? "Снять отметку" : "Отметить закрашенным",
      onclick: async (ev) => { ev.stopPropagation(); e.done = !e.done; await saveProject(p); viewProject(p.id); } });
    return h("div", { class: "row" + (e.done ? " done" : ""), role: "button", tabindex: "0",
      onclick: () => openPick(p, e), onkeydown: (ev) => { if (ev.key === "Enter") openPick(p, e); } },
      legendSquare(e),
      t ? dab(t.marker) : null,
      h("div", { class: "grow" },
        t ? h("div", { class: "code pickname" }, t.code) : h("div", { class: "meta", style: { fontSize: "15px" } }, "Выбрать маркер"),
        t?.where ? h("div", { class: "meta" }, t.where) : null),
      check);
  });
  screen("projects", header,
    h("div", { class: "list" }, rows),
    h("div", { class: "btn-row", style: { marginTop: "18px" } },
      h("button", { class: "btn", onclick: () => projectMenu(p) }, "Легенда и раскраска…")),
  );
  // screenshot helper for the demo data only: ?demo=1&pick=<entry id>
  const qs = new URLSearchParams(location.search);
  if (qs.has("demo") && qs.get("pick")) { const e = p.entries.find((x) => x.id === qs.get("pick")); if (e) openPick(p, e); }
}

async function renameProject(p) {
  const t = await ask("Название раскраски", { value: p.title });
  if (!t) return;
  p.title = t; await saveProject(p); viewProject(p.id);
}

async function legendFromPhoto(p) {
  const file = await pickImage();
  if (!file) return;
  const res = await markup(p, file);
  if (res) { await saveProject(res); }
  viewProject(p.id);
}

async function editLegend(p) {
  const res = await markup(p, null);
  if (res) await saveProject(res);
  viewProject(p.id);
}

async function addManual(p) {
  const label = await ask("Метка", { placeholder: "Например, 7 или ★", ok: "Добавить" });
  if (!label) return;
  if (p.entries.some((e) => e.label === label)) { toast(`Метка «${label}» уже есть`); return; }
  p.entries.push({ id: db.uid(), label, rgb: null, pos: null, lab: null, hex: null, pick: null, done: false });
  await saveProject(p);
  viewProject(p.id);
}

function projectMenu(p) {
  sheet(
    h("h2", {}, p.title),
    h("div", { class: "list", style: { marginTop: "12px" } },
      p.image ? h("button", { class: "btn wide", onclick: () => { closeSheet(); editLegend(p); } }, "Доразметить легенду на том же фото") : null,
      h("button", { class: "btn wide", onclick: () => { closeSheet(); legendFromPhoto(p); } }, p.image ? "Разметить заново по новому фото" : "Сфотографировать легенду"),
      h("button", { class: "btn wide", onclick: () => { closeSheet(); addManual(p); } }, "Добавить метку без фото"),
      h("button", { class: "btn wide", onclick: () => { closeSheet(); renameProject(p); } }, "Переименовать"),
      h("button", { class: "btn wide danger", onclick: async () => {
        closeSheet();
        if (!(await confirmSheet("Удалить раскраску?", "Твои выборы маркеров останутся в памяти подбора.", "Удалить", true))) return;
        await db.del("projects", p.id);
        state.projects = state.projects.filter((x) => x.id !== p.id);
        location.hash = "#/";
      } }, "Удалить раскраску")),
  );
}

// ---------------------------------------------------------------- picking a marker
const pickKey = (p, e) => `${p.id}:${e.id}`;

function openPick(p, e) {
  const ui = { sets: null, dry: false, query: "" };
  const body = h("div");
  const render = () => body.replaceChildren(...pickContent(p, e, ui, render));
  render();
  sheet(
    h("div", { class: "sheet-head" },
      legendSquare(e, "big"),
      h("div", {},
        h("h2", {}, "Метка «" + e.label + "»"),
        e.pick ? null : h("div", { class: "meta" }, "Маркер не выбран"))),
    body,
  );
}

function candidateRow(m, extra, onPick, current) {
  const set = setOf(m.set);
  return h("button", { class: "row", onclick: onPick, "aria-label": `${m.code}, ${set?.name || m.set}` },
    dab(m, "lg"),
    h("div", { class: "grow" },
      h("div", { class: "code" }, m.code, current ? h("span", { class: "badge", style: { marginLeft: "8px" } }, "выбран") : null),
      h("div", { class: "meta" }, (set?.name || m.set) + (set?.location ? ", " + set.location : "") + (m.status === "dry" ? ", засох" : ""))),
    extra);
}

function pickContent(p, e, ui, rerender) {
  const out = [];
  const choose = async (pick) => {
    e.pick = pick;
    await saveProject(p);
    const rec = { id: pickKey(p, e), lab: e.lab, markerId: pick.markerId || null, manual: pick.manual || null,
      projectId: p.id, projectTitle: p.title, label: e.label, ts: Date.now() };
    if (e.lab) { await db.put("picks", rec); state.picks = state.picks.filter((x) => x.id !== rec.id).concat(rec); }
    closeSheet();
    viewProject(p.id);
  };
  const curId = e.pick?.markerId;

  if (e.pick) {
    const t = pickTitle(e.pick);
    out.push(h("h3", { class: "section-h" }, "Сейчас выбран"));
    out.push(h("div", { class: "list" }, h("div", { class: "row" },
      dab(t.marker, "lg"),
      h("div", { class: "grow" }, h("div", { class: "code" }, t.code), t.where ? h("div", { class: "meta" }, t.where) : null))));
  }

  if (e.lab) {
    const mem = remembered(e.lab, state.picks.filter((x) => x.id !== pickKey(p, e)));
    if (mem.length) {
      out.push(h("h3", { class: "section-h" }, "Раньше для похожего цвета ты брала"));
      out.push(h("div", { class: "list" }, mem.map(({ pick }) => {
        const m = pick.markerId ? state.byId.get(pick.markerId) : null;
        const where = h("div", { class: "meta" }, `${pick.projectTitle || ""}, метка «${pick.label}»`);
        if (m) return candidateRow(m, null, () => choose({ markerId: m.id }), m.id === curId);
        return h("button", { class: "row", onclick: () => choose({ manual: pick.manual }) },
          dab(null, "lg"), h("div", { class: "grow" }, h("div", { class: "code" }, pick.manual), where));
      })));
    }

    out.push(h("h3", { class: "section-h" }, "Ближе всего по фото"));
    const chip = (label, on, fn) => h("button", { class: "chip", "aria-pressed": on ? "true" : "false", onclick: fn }, label);
    out.push(h("div", { class: "chips" },
      chip("Все наборы", !ui.sets, () => { ui.sets = null; rerender(); }),
      state.sets.map((s) => chip(s.name, ui.sets?.has(s.id), () => { ui.sets = new Set([s.id]); rerender(); })),
      chip("И засохшие", ui.dry, () => { ui.dry = !ui.dry; rerender(); })));
    const cands = shortlist(e.lab, state.markers, { sets: ui.sets, includeDry: ui.dry, limit: 8 });
    out.push(cands.length
      ? h("div", { class: "list" }, cands.map(({ marker, de }) => candidateRow(marker, dots(closeness(de).level), () => choose({ markerId: marker.id }), marker.id === curId)))
      : h("p", { class: "meta" }, "В выбранных наборах ничего похожего нет."));
    out.push(h("p", { class: "meta", style: { margin: "8px 4px 0" } }, "Цвета на экране приблизительные: сверяй с выкраской."));
  }

  out.push(h("h3", { class: "section-h" }, "Найти по коду"));
  const results = h("div", { class: "list" });
  const input = h("input", { class: "field", placeholder: "Например, P366 или CB906", value: ui.query, autocapitalize: "characters", autocomplete: "off", enterkeyhint: "search" });
  const fill = () => {
    ui.query = input.value.trim();
    const q = ui.query.toUpperCase();
    if (!q) { results.replaceChildren(); return; }
    const found = state.markers.filter((m) => m.code.toUpperCase().includes(q))
      .sort((a, b) => (a.code.toUpperCase() === q ? -1 : 0) - (b.code.toUpperCase() === q ? -1 : 0)).slice(0, 12);
    const rows = found.map((m) => candidateRow(m, null, () => choose({ markerId: m.id }), m.id === curId));
    if (!found.some((m) => m.code.toUpperCase() === q)) {
      rows.push(h("button", { class: "row", onclick: () => choose({ manual: ui.query }) },
        dab(null, "lg"), h("div", { class: "grow" }, h("div", { class: "code" }, ui.query), h("div", { class: "meta" }, "Записать как свой маркер (например, из другого набора)"))));
    }
    results.replaceChildren(...rows);
  };
  input.addEventListener("input", fill);
  out.push(input, h("div", { style: { marginTop: "8px" } }, results));
  if (ui.query) setTimeout(fill);

  if (e.pick) {
    out.push(h("div", { class: "btn-row" }, h("button", { class: "btn danger wide", onclick: async () => {
      e.pick = null; await saveProject(p);
      await db.del("picks", pickKey(p, e)); state.picks = state.picks.filter((x) => x.id !== pickKey(p, e));
      closeSheet(); viewProject(p.id);
    } }, "Убрать выбор")));
  }
  return out;
}

// ---------------------------------------------------------------- markers library
function viewMarkers(setId) {
  const sid = setId && state.sets.some((s) => s.id === setId) ? setId : state.sets[0]?.id;
  const set = setOf(sid);
  const header = h("header", { class: "topbar" },
    h("h1", { class: "title" }, "Маркеры"),
    h("div", { class: "chips", style: { marginTop: "8px" } }, state.sets.map((s) =>
      h("button", { class: "chip", "aria-pressed": s.id === sid ? "true" : "false", onclick: () => { location.hash = "#/markers/" + s.id; } }, s.name))));
  if (!set) return screen("markers", header, h("p", { class: "empty-state" }, "Библиотека ещё не загрузилась. Открой приложение с интернетом один раз."));

  const loc = h("input", { class: "field", placeholder: "Например, верхний ящик", value: set.location || "" });
  loc.addEventListener("change", async () => { set.location = loc.value.trim(); await db.put("sets", set); toast("Сохранено"); });
  const search = h("input", { class: "field", placeholder: "Найти код", autocomplete: "off", autocapitalize: "characters" });
  const grid = h("div", { class: "mgrid" });
  const counts = h("p", { class: "meta", style: { margin: "6px 4px 10px" } });
  const draw = () => {
    const q = search.value.trim().toUpperCase();
    const list = state.markers.filter((m) => m.set === sid && (!q || m.code.toUpperCase().includes(q)));
    const all = state.markers.filter((m) => m.set === sid);
    const n = (st) => all.filter((m) => m.status === st).length;
    counts.textContent = `${all.length} маркеров: есть ${n("ok")}, засохло ${n("dry")}, нет ${n("missing")}. Нажми на маркер, чтобы сменить отметку.`;
    grid.replaceChildren(...list.map((m) => h("button", { class: "mcell" + (m.status !== "ok" ? " " + m.status : ""), "aria-label": `${m.code}: ${STATUS_WORD[m.status]}`,
      onclick: async () => { m.status = STATUS_NEXT[m.status] || "ok"; await db.put("markers", m); draw(); } },
      dab(m), h("span", { class: "code", style: { fontSize: "14px" } }, m.code),
      h("span", { class: "meta", style: { fontSize: "11px" } }, m.status === "ok" ? (m.flags.includes("metallic") ? "металлик" : " ") : STATUS_WORD[m.status]))));
  };
  search.addEventListener("input", draw);
  draw();
  screen("markers", header,
    h("label", { class: "meta", style: { display: "block", margin: "4px 4px 6px" } }, "Где лежит " + set.name), loc,
    h("div", { style: { marginTop: "12px" } }, search), counts, grid);
}

// ---------------------------------------------------------------- backup
async function viewBackup() {
  const header = h("header", { class: "topbar" }, h("h1", { class: "title" }, "Резервная копия"));
  const fileIn = h("input", { type: "file", accept: "application/json,.json", class: "pickfile" });
  fileIn.addEventListener("change", async () => {
    const f = fileIn.files?.[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const n = data.projects?.length ?? 0;
      if (!(await confirmSheet("Загрузить копию?", `Всё, что сейчас в приложении, заменится копией от ${new Date(data.exported).toLocaleString("ru-RU")} (раскрасок: ${n}).`, "Заменить", true))) return;
      await db.importAll(data);
      await loadAll(); await syncLibrary(); await loadAll();
      toast("Копия загружена");
      viewBackup();
    } catch (err) { toast("Не получилось: " + err.message, 4000); }
  });
  const stat = (k, v) => h("div", { class: "row", style: { minHeight: "48px" } }, h("span", { class: "grow" }, k), h("span", { class: "code", style: { fontSize: "16px" } }, v));
  screen("backup", header,
    h("p", { style: { margin: "4px 4px 14px" } }, "Все данные хранятся только на этом телефоне. Сохраняй копию после каждой раскраски: её можно положить в «Файлы» или iCloud Drive."),
    h("div", { class: "list" },
      h("button", { class: "btn primary wide", onclick: exportBackup }, "Сохранить копию"),
      h("button", { class: "btn wide", onclick: () => fileIn.click() }, "Загрузить копию"), fileIn),
    h("h3", { class: "section-h" }, "Что сейчас в приложении"),
    h("div", { class: "list" },
      stat("Раскрасок", String(state.projects.length)),
      stat("Запомненных выборов", String(state.picks.length)),
      stat("Маркеров в библиотеке", String(state.markers.length)),
      stat("Версия библиотеки", state.libraryVersion || "нет"),
      stat("Защита от очистки", state.persisted ? "включена" : "нет")),
    h("div", { class: "btn-row" }, h("button", { class: "btn wide", onclick: async () => {
      const changed = await syncLibrary(true); await loadAll();
      toast(changed ? "Библиотека обновлена" : "Нет связи с сервером"); viewBackup();
    } }, "Обновить библиотеку маркеров")),
  );
}

async function exportBackup() {
  const data = await db.exportAll();
  const name = `markernitsa-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data)], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Маркерница: копия" }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = h("a", { href: URL.createObjectURL(file), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------------------------------------------------------- start
async function start() {
  await db.openDB();
  await loadAll();
  if (await syncLibrary()) await loadAll();
  if (new URLSearchParams(location.search).has("demo") && !state.projects.length) await loadDemo();
  window.addEventListener("hashchange", route);
  route();
  state.persisted = await db.requestPersistence();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

async function loadDemo() {
  try {
    const demo = await (await fetch("tests/demo.json")).json();
    for (const p of demo.projects) await db.put("projects", p);
    for (const k of demo.picks || []) await db.put("picks", k);
    await loadAll();
  } catch { /* demo is optional */ }
}

start().catch((err) => {
  app.replaceChildren(h("main", {}, h("p", { class: "empty-state" }, "Не получилось запустить: " + err.message)));
});

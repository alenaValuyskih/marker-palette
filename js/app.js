// Маркерница: тома и страницы раскрасок, подбор маркеров, библиотека, резервная копия.
import { h, legendSquare, dab, dots, sheet, closeSheet, toast, ask, form, plural, confirmSheet, burger, turnButton } from "./ui.js";
import * as db from "./store.js";
import { shortlist, remembered, closeness } from "./match.js";
import { markup, pickImage } from "./legend.js";
import { downscale, turnImage, turnPoint, revokeBlobUrls } from "./images.js";
import { pictureImg, showPicture } from "./pictures.js";
import { openImageViewer } from "./viewer.js";

const VERSION = 8; // the same number as in sw.js

const app = document.getElementById("app");
const tabbar = document.getElementById("tabbar");

const state = { sets: [], markers: [], byId: new Map(), books: [], projects: [], picks: [], libraryVersion: null, persisted: false };
const STATUS_NEXT = { ok: "dry", dry: "missing", missing: "ok" };
const STATUS_WORD = { ok: "есть", dry: "засох", missing: "нет" };
const PAGES = ["страница", "страницы", "страниц"];

// ---------------------------------------------------------------- data
async function loadAll() {
  const [sets, markers, books, projects, picks, ver] = await Promise.all([
    db.getAll("sets"), db.getAll("markers"), db.getAll("books"), db.getAll("projects"), db.getAll("picks"), db.get("kv", "libraryVersion"),
  ]);
  state.sets = sets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.markers = markers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.byId = new Map(markers.map((m) => [m.id, m]));
  state.books = books.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  state.projects = projects;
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

/** Pages made before volumes existed go to a volume «Разное»; their title becomes the page name. */
async function migrateOrphans() {
  const orphans = state.projects.filter((p) => !p.bookId || !state.books.some((b) => b.id === p.bookId));
  if (!orphans.length) return;
  let misc = state.books.find((b) => b.title === "Разное");
  if (!misc) { misc = { id: db.uid(), title: "Разное", created: Date.now(), updated: Date.now() }; await db.put("books", misc); }
  for (const p of orphans) {
    p.bookId = misc.id;
    if (p.page == null && p.name == null) { p.page = ""; p.name = p.title || ""; }
    await db.put("projects", p);
  }
  await loadAll();
}

const setName = (id) => state.sets.find((s) => s.id === id)?.name || id;
const setOf = (id) => state.sets.find((s) => s.id === id);
const bookOf = (id) => state.books.find((b) => b.id === id);
const pagesOf = (bookId) => state.projects.filter((p) => p.bookId === bookId).sort(byPage);

function byPage(a, b) {
  const na = parseFloat(a.page), nb = parseFloat(b.page);
  const fa = Number.isFinite(na) ? na : Infinity, fb = Number.isFinite(nb) ? nb : Infinity;
  return fa - fb || String(a.page || a.name || "").localeCompare(String(b.page || b.name || ""), "ru", { numeric: true });
}

/** "Стр. 10, Белоснежка" / "Стр. 10" / "Белоснежка". */
function pageLabel(p) {
  const num = p.page ? `Стр. ${p.page}` : "";
  return [num, p.name].filter(Boolean).join(", ") || "Без названия";
}

function pickTitle(pick) {
  if (!pick) return null;
  if (pick.markerId) {
    const m = state.byId.get(pick.markerId);
    return m ? { code: m.code, where: setName(m.set) + (setOf(m.set)?.location ? ", " + setOf(m.set).location : ""), marker: m } : { code: pick.markerId, where: "" };
  }
  return { code: pick.manual, where: "свой код", marker: null };
}

/**
 * Write a record to the device. When that fails, the screen returns to what is really stored: nothing may look saved
 * when it is not. The message is shown by the handler of unhandled rejections.
 */
async function save(name, rec) {
  try {
    await db.put(name, rec);
  } catch (err) {
    await loadAll().then(route, () => {});
    throw new Error(`изменение не сохранилось, попробуй ещё раз (${err.message})`);
  }
}

async function saveProject(p) {
  p.updated = Date.now();
  await save("projects", p);
  const i = state.projects.findIndex((x) => x.id === p.id);
  if (i >= 0) state.projects[i] = p; else state.projects.push(p);
  const b = bookOf(p.bookId);
  if (b) await saveBook(b);
}

async function saveBook(b) {
  b.updated = Date.now();
  await save("books", b);
  if (!state.books.includes(b)) state.books.push(b);
  state.books.sort((a, c) => (c.updated || 0) - (a.updated || 0));
}

// ---------------------------------------------------------------- routing
function route() {
  const [kind, id] = (location.hash.replace(/^#\/?/, "") || "").split("/");
  closeSheet();
  for (const v of document.querySelectorAll(".viewer")) v.remove();
  if (kind === "p" && id) return viewPage(id);
  if (kind === "b" && id) return viewBook(id);
  if (kind === "markers") return viewMarkers(id);
  if (kind === "backup") return viewBackup();
  return viewBooks();
}

function setTab(name) {
  for (const a of tabbar.querySelectorAll("a")) {
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

let shownHash = null;

/** Put a screen on. A redraw of the same screen (a mark ticked, a marker chosen) keeps the scroll position. */
function screen(tab, header, ...body) {
  const main = h("main", {}, ...body);
  revokeBlobUrls(new Set([...header.querySelectorAll("img"), ...main.querySelectorAll("img")].map((i) => i.src)));
  setTab(tab);
  app.replaceChildren(header, main);
  if (location.hash !== shownHash) window.scrollTo(0, 0);
  shownHash = location.hash;
}

function progressStrip(p) {
  return h("div", { class: "strip", "aria-hidden": "true" }, (p.entries || []).map((e) =>
    h("i", { class: e.done ? "done" : "todo", style: { background: e.hex || "#dfe3ea" } })));
}

/** Portrait thumbnail of a page: its finished picture, or a mosaic of its legend colours. */
function pageThumb(p, cls = "") {
  if (p?.answerThumb) return pictureImg(p.answerThumb, "", "thumb " + cls);
  const colors = (p?.entries || []).filter((e) => e.hex).slice(0, 12).map((e) => e.hex);
  return h("span", { class: "thumb mosaic " + cls, "aria-hidden": "true" }, colors.map((c) => h("i", { style: { background: c } })));
}

/** Cover of a volume: its own picture, else the finished picture of the page changed last, else that page's legend colours. */
const bookCover = (b) => {
  if (b.coverThumb) return pictureImg(b.coverThumb, "", "thumb");
  const pages = pagesOf(b.id);
  const withPic = pages.filter((p) => p.answerThumb).sort((x, y) => (y.updated || 0) - (x.updated || 0))[0];
  return pageThumb(withPic || pages.sort((x, y) => (y.updated || 0) - (x.updated || 0))[0]);
};

// ---------------------------------------------------------------- volumes
function viewBooks() {
  const header = h("header", { class: "topbar" }, h("h1", { class: "title" }, "Раскраски"));
  if (!state.books.length) {
    return screen("projects", header, h("div", { class: "empty-state" },
      h("p", {}, "Заведи первый том, например «Disney Принцессы, том 1». Страницы раскрасок добавляются внутрь тома."),
      h("button", { class: "btn primary", onclick: newBook }, "Новый том")));
  }
  const rows = state.books.map((b) => {
    const pages = pagesOf(b.id);
    const done = pages.filter((p) => p.entries.length && p.entries.every((e) => e.done)).length;
    return h("a", { class: "row", href: "#/b/" + b.id },
      bookCover(b),
      h("div", { class: "grow" },
        h("div", { class: "code", style: { fontSize: "18px" } }, b.title),
        h("div", { class: "meta" }, pages.length
          ? `${pages.length} ${plural(pages.length, PAGES)}` + (done ? `, готово ${done}` : "")
          : "пока пусто")));
  });
  screen("projects", header, h("div", { class: "list" }, rows), h("button", { class: "fab", onclick: newBook }, "Новый том"));
}

async function newBook() {
  const title = await ask("Название тома", { placeholder: "Например, Disney Принцессы, том 1", ok: "Создать" });
  if (!title) return;
  const b = { id: db.uid(), title, created: Date.now(), updated: Date.now() };
  await saveBook(b);
  location.hash = "#/b/" + b.id;
}

function viewBook(id) {
  const b = bookOf(id);
  if (!b) { location.hash = "#/"; return; }
  const pages = pagesOf(b.id);
  const header = h("header", { class: "topbar" },
    h("div", { class: "bar" },
      h("button", { class: "back", onclick: () => { location.hash = "#/"; } }, "‹ Раскраски"),
      burger("Меню тома", () => bookMenu(b))),
    h("div", { class: "book-head" },
      h("button", { class: "cover", "aria-label": b.cover ? "Обложка тома" : "Добавить обложку тома", onclick: () => editCover(b) },
        bookCover(b), b.cover ? null : h("span", { class: "cover-add", "aria-hidden": "true" })),
      h("div", { class: "grow" },
        h("h1", { class: "title", onclick: () => renameBook(b) }, b.title),
        h("p", { class: "subtitle" }, pages.length ? `${pages.length} ${plural(pages.length, PAGES)}` : "Страниц пока нет"))));
  if (!pages.length) {
    return screen("projects", header, h("div", { class: "empty-state" },
      h("p", {}, "Добавь страницу: номер, название по желанию и готовую картинку, чтобы сразу было видно, какая это раскраска."),
      h("button", { class: "btn primary", onclick: () => newPage(b) }, "Новая страница")));
  }
  const rows = pages.map((p) => {
    const done = p.entries.filter((e) => e.done).length;
    return h("a", { class: "row", href: "#/p/" + p.id },
      pageThumb(p),
      h("div", { class: "grow" },
        h("div", { class: "code" }, p.page ? `Стр. ${p.page}` : (p.name || "Без номера")),
        p.page && p.name ? h("div", { class: "meta" }, p.name) : null,
        p.entries.length ? progressStrip(p) : null),
      h("span", { class: "meta", style: { flex: "none" } }, p.entries.length ? `${done} из ${p.entries.length}` : "нет легенды"));
  });
  screen("projects", header, h("div", { class: "list" }, rows), h("button", { class: "fab", onclick: () => newPage(b) }, "Новая страница"));
}

async function renameBook(b) {
  const t = await ask("Название тома", { value: b.title });
  if (!t) return;
  b.title = t; await saveBook(b); viewBook(b.id);
}

/** Tap on the cover: no own picture yet -> straight to the photo picker, otherwise show it with replace / remove. */
function editCover(b) {
  if (!b.cover) return attachCover(b);
  const img = h("img", { class: "cover-full" });
  showPicture(img, b.cover, "Обложка: " + b.title);
  sheet(
    h("h2", {}, "Обложка тома"),
    img,
    h("div", { class: "list" },
      h("button", { class: "btn wide", onclick: async () => { await turnCover(b); await showPicture(img, b.cover); } }, "Повернуть обложку"),
      h("button", { class: "btn wide", onclick: () => { closeSheet(); attachCover(b); } }, "Заменить обложку"),
      h("button", { class: "btn wide danger", onclick: async () => {
        closeSheet();
        b.cover = null; b.coverThumb = null;
        await saveBook(b); viewBook(b.id);
      } }, "Убрать обложку")),
  );
}

const attachCover = (b) => undisturbed(async () => {
  const pic = await pickPicture(1200);
  if (!pic) return;
  b.cover = pic.full; b.coverThumb = pic.thumb;
  await saveBook(b);
  viewBook(b.id);
});

const turnCover = (b) => queueTurn(async () => {
  const { blob } = await turnImage(await db.getPicture(b.cover), 1);
  const [cover, coverThumb] = [await db.addPicture(blob), await addThumb(blob)];
  Object.assign(b, { cover, coverThumb });
  await saveBook(b);
  if (location.hash === "#/b/" + b.id) viewBook(b.id);
});

/** Groups of the volume's burger menu. */
const bookMenu = (b) => [
  [
    { label: "Новая страница", run: () => newPage(b) },
  ], [
    { label: b.cover ? "Обложка тома" : "Добавить обложку", run: () => editCover(b) },
    { label: "Переименовать том", run: () => renameBook(b) },
  ], [
    { label: "Удалить том", danger: true, run: () => deleteBook(b) },
  ],
];

async function deleteBook(b) {
  const n = pagesOf(b.id).length;
  if (!(await confirmSheet("Удалить том?", n ? `Вместе с ним удалятся ${n} ${plural(n, PAGES)}. Выборы маркеров останутся в памяти подбора.` : "", "Удалить", true))) return;
  for (const p of pagesOf(b.id)) await db.del("projects", p.id);
  await db.del("books", b.id);
  await loadAll();
  location.hash = "#/";
}

const pageFields = (p = {}) => [
  { name: "page", label: "Номер страницы", value: p.page || "", placeholder: "Например, 10", inputmode: "numeric" },
  { name: "name", label: "Название, если хочешь", value: p.name || "", placeholder: "Например, Белоснежка" },
];

async function newPage(b) {
  const v = await form("Новая страница", pageFields(), "Создать", (x) => x.page || x.name);
  if (!v) return;
  const p = { id: db.uid(), bookId: b.id, page: v.page, name: v.name, created: Date.now(), updated: Date.now(),
    entries: [], paper: null, image: null, legendSource: null, answer: null, answerThumb: null };
  await saveProject(p);
  location.hash = "#/p/" + p.id;
}

// ---------------------------------------------------------------- one page
/** Picture of a page: a tap opens it full screen, the round button in the corner turns it. */
function pictureCard(p, key, name, { caption = null, cls = "", corner = true } = {}) {
  const turn = () => turnPicture(p, key);
  return h("figure", { class: "pic " + cls },
    h("div", { class: "answer-box" },
      h("button", { class: "answer", onclick: async () => openImageViewer(await db.getPicture(p[key]), pageLabel(p), turn), "aria-label": "Открыть: " + name },
        pictureImg(p[key], name + ": " + pageLabel(p))),
      corner ? turnButton(turn) : null),
    caption ? h("figcaption", { class: "meta" }, caption) : null);
}

function viewPage(id) {
  const p = state.projects.find((x) => x.id === id);
  if (!p) { location.hash = "#/"; return; }
  const b = bookOf(p.bookId);
  const done = p.entries.filter((e) => e.done).length;
  const header = h("header", { class: "topbar" },
    h("div", { class: "bar" },
      h("button", { class: "back", onclick: () => { location.hash = b ? "#/b/" + b.id : "#/"; } }, "‹ " + (b?.title || "Раскраски")),
      burger("Меню страницы", () => pageMenu(p))),
    h("h1", { class: "title", onclick: () => editPage(p) }, pageLabel(p)),
    h("p", { class: "subtitle" }, p.entries.length ? `Закрашено ${done} из ${p.entries.length}` : "Легенды пока нет"),
    p.entries.length ? progressStrip(p) : null);

  const hasAnswer = !!p.answer, hasResult = !!p.result;
  const finished = p.entries.length > 0 && done === p.entries.length;
  const picture = h("div", { class: "pics" + (hasAnswer && hasResult ? " two" : "") },
    hasAnswer
      ? pictureCard(p, "answer", "Готовая картинка", { caption: hasResult ? "Как задумано" : null })
      : h("button", { class: "answer-add", onclick: () => attachAnswer(p) }, "Добавить готовую картинку"),
    hasResult
      ? pictureCard(p, "result", "Фото результата", { caption: "Что получилось" })
      : finished ? h("button", { class: "answer-add", onclick: () => attachResult(p) }, "Добавить фото того, что получилось") : null);

  if (!p.entries.length) return screen("projects", header, picture, legendBlock(p));

  const rows = p.entries.map((e) => {
    const t = pickTitle(e.pick);
    const check = h("button", { class: "check", "aria-pressed": e.done ? "true" : "false", "aria-label": e.done ? "Снять отметку" : "Отметить закрашенным",
      onclick: (ev) => { ev.stopPropagation(); toggleDone(p, e); } });
    return h("div", { class: "row" + (e.done ? " done" : ""), role: "button", tabindex: "0",
      onclick: () => openPick(p, e), onkeydown: (ev) => { if (ev.key === "Enter") openPick(p, e); } },
      legendSquare(e),
      t ? dab(t.marker) : null,
      h("div", { class: "grow" },
        t ? h("div", { class: "code pickname" }, t.code) : h("div", { class: "meta", style: { fontSize: "15px" } }, "Выбрать маркер"),
        t?.where ? h("div", { class: "meta" }, t.where) : null),
      check);
  });
  screen("projects", header, picture, legendBlock(p), h("div", { class: "list" }, rows));
  // screenshot helper for the demo data only: ?demo=1&pick=<entry id>
  const qs = new URLSearchParams(location.search);
  if (qs.has("demo") && qs.get("pick")) { const e = p.entries.find((x) => x.id === qs.get("pick")); if (e) openPick(p, e); }
}

/** «Легенда» of a page: its photo and the way to its marks. The finished picture is only a guide and stands apart. */
function legendBlock(p) {
  const marked = p.entries.length > 0;
  const onPhoto = canCorrect(p) && markedKey(p) === "image";
  const link = (label, run) => h("button", { class: "link", onclick: run }, label);
  const head = h("div", { class: "section-row" },
    h("h2", { class: "section-h" }, "Легенда"),
    marked && !p.image ? link("Добавить фото", () => attachLegend(p)) : null,
    marked && p.image && !onPhoto ? link("Разметить", () => markLegend(p, "image", true)) : null,
    marked && (onPhoto || !p.image) && canCorrect(p) ? link("Доразметить", () => correctLegend(p)) : null,
    // not in the corner of the photo as elsewhere: there it would cover the last squares
    p.image ? turnButton(() => turnPicture(p, "image")) : null);
  const photo = p.image ? pictureCard(p, "image", "Фото легенды", { cls: marked ? "low" : "", corner: false }) : null;
  if (marked) return h("section", { class: "legend" }, head, photo);
  return h("section", { class: "legend" }, head, photo,
    h("p", { class: "legend-hint" }, p.image
      ? "Тапни по белой бумаге рядом с легендой, потом по квадратам по порядку."
      : "Сфотографируй легенду так, чтобы рядом было видно белую бумагу. Потом по очереди тапнешь по квадратам."),
    h("div", { class: "list" },
      p.image
        ? h("button", { class: "btn primary wide", onclick: () => markLegend(p, "image", true) }, "Разметить легенду")
        : h("button", { class: "btn primary wide", onclick: () => attachLegend(p) }, "Сфотографировать легенду"),
      h("button", { class: "btn ghost wide", onclick: () => addManual(p) }, "Добавить метку без фото")));
}

async function toggleDone(p, e) {
  e.done = !e.done;
  await saveProject(p);
  viewPage(p.id);
  // the last mark: show the offer to add a photo of the result, it is at the top
  if (e.done && !p.result && p.entries.every((x) => x.done)) window.scrollTo({ top: 0, behavior: "smooth" });
}

async function editPage(p) {
  const v = await form("Страница", pageFields(p), "Сохранить", (x) => x.page || x.name);
  if (!v) return;
  p.page = v.page; p.name = v.name;
  await saveProject(p); viewPage(p.id);
}

/** Store the small copy of a picture for the lists. Returns its id. */
const addThumb = async (blob) => db.addPicture(await downscale(blob, 360, 0.8));

/** Pick a picture and store it. Returns the ids of its copies. Call straight from a tap: the photo picker needs the user gesture. */
async function pickPicture(maxSide, withThumb = true) {
  const file = await pickImage();
  if (!file) return null;
  toast("Сохраняю картинку…", 1200);
  const full = await downscale(file, maxSide, 0.85).catch(() => null);
  if (!full) { toast("Не получилось открыть эту картинку", 4000); return null; }
  return { full: await db.addPicture(full), thumb: withThumb ? await addThumb(full) : null };
}

/** Finished picture of the page. */
const attachAnswer = (p) => undisturbed(async () => {
  const pic = await pickPicture(2000);
  if (!pic) return;
  releaseMarks(p, "answer");
  p.answer = pic.full; p.answerThumb = pic.thumb;
  await saveProject(p);
  viewPage(p.id);
});

/** Photo of the coloured page: what came out of it. */
const attachResult = (p) => undisturbed(async () => {
  const pic = await pickPicture(2000, false);
  if (!pic) return;
  p.result = pic.full;
  await saveProject(p);
  viewPage(p.id);
});

let turning = Promise.resolve();

/** Picture turns run one after another: quick repeated taps all count and never overlap. */
function queueTurn(job) {
  turning = turning.then(() => undisturbed(job)).catch(() => toast("Не получилось повернуть картинку", 4000));
  return turning;
}

/**
 * Turn a picture of the page a quarter clockwise; the marks placed on it turn along.
 * @param {"image"|"answer"|"result"} key
 */
const turnPicture = (p, key) => queueTurn(async () => {
  const { blob, w, h: height } = await turnImage(await db.getPicture(p[key]), 1);
  const turned = await db.addPicture(blob);
  if (key === "answer") p.answerThumb = await addThumb(blob);
  if (key === markedKey(p)) {
    if (p.paper?.pos) p.paper = { ...p.paper, pos: turnPoint(p.paper.pos, w, height, 1) };
    for (const e of p.entries) if (e.pos) e.pos = turnPoint(e.pos, w, height, 1);
  }
  p[key] = turned;
  await saveProject(p);
  if (location.hash === "#/p/" + p.id) viewPage(p.id);
});

/** The picture of the page that the marks lie on: the legend photo, or the finished picture of volumes with the legend in the answers. */
const markedKey = (p) => (p.legendSource === "answer" ? "answer" : "image");

/** The marks still have their places on a picture, so more of them can be added there. */
const canCorrect = (p) => !!p[markedKey(p)] && p.entries.some((e) => e.pos);

/** The picture is being replaced or removed: marks placed on it keep colours and choices but lose their places. */
function releaseMarks(p, key) {
  if (key !== markedKey(p)) return;
  p.paper = null; p.legendSource = null;
  for (const e of p.entries) e.pos = null;
}

/**
 * Legend markup on a picture of the page. A picture turned during the markup is stored turned as well,
 * so that the marks stay on their squares.
 * @param {"image"|"answer"} key  the legend photo or the finished picture
 * @param {boolean} fresh  a new markup, not a correction of the current one
 */
const markLegend = (p, key, fresh) => undisturbed(async () => {
  await turning;
  const picture = await db.getPicture(p[key]);
  if (!picture) return toast("Картинка потерялась, добавь её заново", 4000);
  const res = await markup(p, picture, fresh);
  if (res) {
    const { turns, paper, entries } = res;
    if (turns) {
      const { blob } = await turnImage(picture, turns);
      const [full, thumb] = [await db.addPicture(blob), key === "answer" ? await addThumb(blob) : null];
      p[key] = full;
      if (thumb) p.answerThumb = thumb;
    }
    // marks that had no place on any picture (added by hand, or their photo was replaced) are not dropped by a new markup
    const unplaced = fresh ? p.entries.filter((e) => !e.pos && !entries.some((x) => x.label === e.label)) : [];
    Object.assign(p, { paper, entries: [...entries, ...unplaced], legendSource: key === "answer" ? "answer" : "photo" });
    await saveProject(p);
    await refreshMemory(p);
  }
  viewPage(p.id);
});

const correctLegend = (p) => markLegend(p, markedKey(p), false);

/** Photo of the legend. On a page without marks the markup opens at once. */
const attachLegend = (p) => undisturbed(async () => {
  const pic = await pickPicture(2400, false);
  if (!pic) return;
  releaseMarks(p, "image");
  p.image = pic.full;
  await saveProject(p);
  viewPage(p.id);
  if (!p.entries.length) await markLegend(p, "image", true);
});

async function removeLegendPhoto(p) {
  const placed = canCorrect(p) && markedKey(p) === "image";
  if (!(await confirmSheet("Убрать фото легенды?", placed ? "Метки и маркеры останутся, но доразметить легенду будет не на чем." : "", "Убрать", true))) return;
  releaseMarks(p, "image");
  p.image = null;
  await saveProject(p);
  viewPage(p.id);
}

async function addManual(p) {
  const label = await ask("Метка", { placeholder: "Например, 7 или ★", ok: "Добавить" });
  if (!label) return;
  if (p.entries.some((e) => e.label === label)) { toast(`Метка «${label}» уже есть`); return; }
  p.entries.push({ id: db.uid(), label, rgb: null, pos: null, lab: null, hex: null, pick: null, done: false });
  await saveProject(p);
  viewPage(p.id);
}

/** Groups of the page's burger menu: marks, legend photo, finished picture, photo of the result, the page itself. */
function pageMenu(p) {
  const marked = p.entries.length > 0;
  return [
    [
      canCorrect(p) && { label: "Доразметить легенду", run: () => correctLegend(p) },
      p.image && { label: marked ? "Разметить заново" : "Разметить легенду", run: () => markLegend(p, "image", true) },
      p.answer && { label: "Разметить по готовой картинке", run: () => markLegend(p, "answer", true) },
      { label: "Добавить метку без фото", run: () => addManual(p) },
    ], [
      { label: p.image ? "Заменить фото легенды" : marked ? "Добавить фото легенды" : "Сфотографировать легенду", run: () => attachLegend(p) },
      p.image && { label: "Убрать фото легенды", danger: true, run: () => removeLegendPhoto(p) },
    ], [
      p.answer && { label: "Повернуть готовую картинку", run: () => turnPicture(p, "answer") },
      { label: p.answer ? "Заменить готовую картинку" : "Добавить готовую картинку", run: () => attachAnswer(p) },
      p.answer && { label: "Убрать готовую картинку", danger: true, run: () => removeAnswer(p) },
    ], [
      p.result && { label: "Повернуть фото результата", run: () => turnPicture(p, "result") },
      { label: p.result ? "Заменить фото результата" : "Добавить фото результата", run: () => attachResult(p) },
      p.result && { label: "Убрать фото результата", danger: true, run: () => removeResult(p) },
    ], [
      { label: "Номер и название", run: () => editPage(p) },
      state.books.length > 1 && { label: "Перенести в другой том", run: () => moveToBook(p) },
      { label: "Удалить страницу", danger: true, run: () => deletePage(p) },
    ],
  ];
}

async function removeAnswer(p) {
  if (canCorrect(p) && markedKey(p) === "answer" && !(await confirmSheet("Убрать картинку?", "Легенда размечена на ней: метки останутся, но доразметить их будет не на чем.", "Убрать", true))) return;
  releaseMarks(p, "answer");
  p.answer = null; p.answerThumb = null;
  await saveProject(p);
  viewPage(p.id);
}

async function removeResult(p) {
  // a photo taken right from the picker may exist only here
  if (!(await confirmSheet("Убрать фото результата?", "Если его нет в галерее телефона, вернуть его будет неоткуда.", "Убрать", true))) return;
  p.result = null;
  await saveProject(p);
  viewPage(p.id);
}

async function deletePage(p) {
  if (!(await confirmSheet("Удалить страницу?", "Выборы маркеров останутся в памяти подбора.", "Удалить", true))) return;
  await db.del("projects", p.id);
  state.projects = state.projects.filter((x) => x.id !== p.id);
  location.hash = "#/b/" + p.bookId;
}

function moveToBook(p) {
  sheet(
    h("h2", {}, "В какой том?"),
    h("div", { class: "list", style: { marginTop: "12px" } }, state.books.filter((b) => b.id !== p.bookId).map((b) =>
      h("button", { class: "row", onclick: async () => {
        p.bookId = b.id; await saveProject(p); closeSheet(); toast("Перенесено в «" + b.title + "»"); viewPage(p.id);
      } }, bookCover(b), h("div", { class: "grow" }, h("div", { class: "code" }, b.title))))),
  );
}

// ---------------------------------------------------------------- picking a marker
const pickKey = (p, e) => `${p.id}:${e.id}`;

/** Remember the marker chosen for a legend colour: later pages with a similar colour offer it. */
async function remember(p, e, ts = Date.now()) {
  const rec = { id: pickKey(p, e), lab: e.lab, markerId: e.pick.markerId || null, manual: e.pick.manual || null,
    projectId: p.id, projectTitle: [bookOf(p.bookId)?.title, pageLabel(p)].filter(Boolean).join(", "), label: e.label, ts };
  await save("picks", rec);
  state.picks = state.picks.filter((x) => x.id !== rec.id).concat(rec);
}

async function forget(id) {
  await db.del("picks", id);
  state.picks = state.picks.filter((x) => x.id !== id);
}

/** After a new markup the choices of the page are remembered with the newly read colours, those of removed marks go. */
async function refreshMemory(p) {
  const old = new Map(state.picks.filter((x) => x.projectId === p.id).map((x) => [x.id, x]));
  for (const e of p.entries) {
    if (!e.pick || !e.lab) continue;
    const id = pickKey(p, e);
    await remember(p, e, old.get(id)?.ts);
    old.delete(id);
  }
  for (const id of old.keys()) await forget(id);
}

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
    if (e.lab) await remember(p, e);
    closeSheet();
    viewPage(p.id);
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
      await forget(pickKey(p, e));
      closeSheet(); viewPage(p.id);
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
  loc.addEventListener("change", async () => { set.location = loc.value.trim(); await save("sets", set); toast("Сохранено"); });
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
      onclick: async () => { m.status = STATUS_NEXT[m.status] || "ok"; await save("markers", m); draw(); } },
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
      if (!(await confirmSheet("Загрузить копию?", `Всё, что сейчас в приложении, заменится копией от ${new Date(data.exported).toLocaleString("ru-RU")} (страниц: ${n}).`, "Заменить", true))) return;
      await undisturbed(async () => {
        await db.importAll(data);
        await loadAll(); await syncLibrary(); await loadAll(); await migrateOrphans();
      });
      toast("Копия загружена");
      viewBackup();
    } catch (err) { toast("Не получилось: " + err.message, 4000); }
  });
  const stat = (k, v) => h("div", { class: "row", style: { minHeight: "48px" } }, h("span", { class: "grow" }, k), h("span", { class: "code", style: { fontSize: "16px" } }, v));
  screen("backup", header,
    h("p", { style: { margin: "4px 4px 14px" } }, "Все данные хранятся только на этом телефоне. Сохраняй копию после каждой раскраски: её можно положить в «Файлы» или iCloud Drive. Обложки и готовые картинки входят в копию, поэтому файл может быть большим."),
    h("div", { class: "list" },
      h("button", { class: "btn primary wide", onclick: exportBackup }, "Сохранить копию"),
      h("button", { class: "btn wide", onclick: () => fileIn.click() }, "Загрузить копию"), fileIn),
    h("h3", { class: "section-h" }, "Что сейчас в приложении"),
    h("div", { class: "list" },
      stat("Томов", String(state.books.length)),
      stat("Страниц", String(state.projects.length)),
      stat("Запомненных выборов", String(state.picks.length)),
      stat("Маркеров в библиотеке", String(state.markers.length)),
      stat("Версия приложения", String(VERSION)),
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

// ---------------------------------------------------------------- updates
let jobs = 0;
let updateReady = false;

/** Run a job the app must not restart in the middle of: picking, marking up, turning or saving a picture. */
async function undisturbed(job) {
  jobs++;
  try { return await job(); } finally { jobs--; applyUpdate(); }
}

/** Restart into the installed new version, unless something is open or being typed: then at the next quiet moment. */
function applyUpdate() {
  if (!updateReady || jobs || document.querySelector(".sheet, .menu, .markup") || document.activeElement instanceof HTMLInputElement) return;
  updateReady = false;
  location.reload();
}

async function keepUpdated() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  let controlled = !!sw.controller; // false on the very first visit: the page is as new as the worker
  sw.addEventListener("controllerchange", () => { updateReady = controlled; controlled = true; applyUpdate(); });
  window.addEventListener("hashchange", applyUpdate);
  const reg = await sw.register("sw.js").catch(() => null);
  // an app on the home screen is often resumed, not started: look for a new version then as well
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    applyUpdate();
    reg?.update().catch(() => {});
  });
}

/** @param {number} lost  pictures that could not be read while the storage was being converted */
function announceVersion(lost) {
  const last = localStorage.getItem("version");
  localStorage.setItem("version", String(VERSION));
  const news = [
    last !== String(VERSION) && state.books.length ? `Маркерница обновилась: версия ${VERSION}` : "",
    lost ? `Не удалось прочитать картинок: ${lost}. Добавь их заново, метки и маркеры на месте` : "",
  ].filter(Boolean);
  if (news.length) toast(news.join(". "), lost ? 9000 : 4000);
}

// ---------------------------------------------------------------- start
async function start() {
  const lost = await db.movePicturesOut();
  await db.dropUnusedPictures();
  await loadAll();
  if (await syncLibrary()) await loadAll();
  if (new URLSearchParams(location.search).has("demo") && !state.projects.length) await loadDemo();
  await migrateOrphans();
  window.addEventListener("hashchange", route);
  route();
  announceVersion(lost);
  keepUpdated();
  state.persisted = await db.requestPersistence();
}

async function loadDemo() {
  try {
    const demo = await (await fetch("tests/demo.json")).json();
    for (const b of demo.books || []) await db.put("books", b);
    for (const p of demo.projects) {
      if (p.answerFile) {
        const res = await fetch(p.answerFile).catch(() => null);
        if (res?.ok) { const blob = await res.blob(); p.answer = await db.addPicture(await downscale(blob, 2000)); p.answerThumb = await addThumb(blob); }
        delete p.answerFile;
      }
      await db.put("projects", p);
    }
    for (const k of demo.picks || []) await db.put("picks", k);
    await loadAll();
  } catch { /* demo is optional */ }
}

// a failed action must say so: silence looks as if the app ignored the tap
window.addEventListener("unhandledrejection", (ev) => toast("Не получилось: " + (ev.reason?.message || ev.reason), 6000));

start().catch((err) => {
  app.replaceChildren(h("main", {}, h("p", { class: "empty-state" }, "Не получилось запустить: " + err.message)));
});

// IndexedDB storage. Everything lives on the device; export/import gives a backup file.
const DB_NAME = "marker-palette";
const DB_VERSION = 2;
const STORES = { kv: "key", sets: "id", markers: "id", books: "id", projects: "id", picks: "id" };
/** Picture fields per store: kept as Blobs on the device, as data URLs in a backup. */
const BLOB_KEYS = {
  books: ["cover", "coverThumb"],
  projects: ["image", "answer", "answerThumb", "result"],
};

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = "readonly") {
  const db = await openDB();
  return db.transaction(name, mode).objectStore(name);
}

export const getAll = async (name) => wrap((await store(name)).getAll());
export const get = async (name, key) => wrap((await store(name)).get(key));
export const put = async (name, value) => wrap((await store(name, "readwrite")).put(value));
export const del = async (name, key) => wrap((await store(name, "readwrite")).delete(key));

/** Write many records in one transaction. */
export async function putMany(name, values) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(name, "readwrite");
    const os = tx.objectStore(name);
    for (const v of values) os.put(v);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearStore(name) {
  return wrap((await store(name, "readwrite")).clear());
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/**
 * Merge a library version into the device: new sets/markers are added, colours and flags of known ones
 * are refreshed, the user's statuses and set locations are kept.
 */
export async function seedLibrary(lib) {
  const [sets, markers] = await Promise.all([getAll("sets"), getAll("markers")]);
  const setById = new Map(sets.map((s) => [s.id, s]));
  const mById = new Map(markers.map((m) => [m.id, m]));
  const newSets = lib.sets.map((s, i) => ({ ...s, order: i, location: setById.get(s.id)?.location ?? "" }));
  const newMarkers = lib.markers.map((m, i) => {
    const id = `${m.set}:${m.code}`;
    const old = mById.get(id);
    return { id, set: m.set, code: m.code, order: i, lab: m.lab, hex: m.hex, flags: m.flags || [], status: old?.status || "ok", custom: false };
  });
  await putMany("sets", newSets);
  await putMany("markers", newMarkers);
  await put("kv", { key: "libraryVersion", value: lib.version });
}

/** Persistent storage: asks the browser not to evict our data. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) return await navigator.storage.persist();
    return true;
  } catch { return false; }
}

const blobToDataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

async function dataURLToBlob(url) {
  const [head, b64] = url.split(",");
  const mime = /data:([^;]+)/.exec(head)?.[1] || "image/jpeg";
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

/** Copies of a store's records with their pictures turned into data URLs. */
async function packPictures(name, records) {
  const out = [];
  for (const rec of records) {
    const copy = { ...rec };
    for (const k of BLOB_KEYS[name]) if (rec[k] instanceof Blob) copy[k] = await blobToDataURL(rec[k]);
    out.push(copy);
  }
  return out;
}

/** The reverse of packPictures. */
async function unpackPictures(name, records) {
  const out = [];
  for (const rec of records) {
    const copy = { ...rec };
    for (const k of BLOB_KEYS[name]) if (typeof rec[k] === "string" && rec[k].startsWith("data:")) copy[k] = await dataURLToBlob(rec[k]);
    out.push(copy);
  }
  return out;
}

/** Full backup as a plain object (pictures embedded as data URLs). */
export async function exportAll() {
  const [sets, markers, books, projects, picks] = await Promise.all(["sets", "markers", "books", "projects", "picks"].map(getAll));
  return {
    app: "marker-palette", format: 2, exported: new Date().toISOString(), sets, markers,
    books: await packPictures("books", books), projects: await packPictures("projects", projects), picks,
  };
}

/** Restore a backup, replacing everything on the device. */
export async function importAll(data) {
  if (data?.app !== "marker-palette") throw new Error("Это не резервная копия «Маркерницы»");
  // decode the pictures first: a damaged backup must fail before anything on the device is erased
  const books = await unpackPictures("books", data.books || []);
  const projects = await unpackPictures("projects", data.projects || []);
  for (const name of ["sets", "markers", "books", "projects", "picks"]) await clearStore(name);
  await putMany("sets", data.sets || []);
  await putMany("markers", data.markers || []);
  await putMany("books", books);
  await putMany("projects", projects);
  await putMany("picks", data.picks || []);
}

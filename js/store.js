// IndexedDB storage. Everything lives on the device; export/import gives a backup file.
const DB_NAME = "marker-palette";
const DB_VERSION = 3;
const STORES = { kv: "key", sets: "id", markers: "id", books: "id", projects: "id", picks: "id", pictures: "id" };
/**
 * Fields that hold the id of a picture, per store. The pictures themselves are separate records {id, type, bytes} that
 * are never changed: a changed picture is a new record. They are bytes and not Blobs on purpose: Safari keeps a stored
 * Blob in a file and drops that file when its record is saved again, after that nothing with this Blob can be saved.
 */
const PICTURE_KEYS = {
  books: ["cover", "coverThumb"],
  projects: ["image", "answer", "answerThumb", "result"],
};

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  const opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => forget(opening);
      db.onversionchange = () => { db.close(); forget(opening); };
      resolve(db);
    };
    req.onerror = () => { forget(opening); reject(req.error); };
  });
  dbPromise = opening;
  return opening;
}

/** The next request opens the database anew. */
function forget(connection) {
  if (dbPromise === connection) dbPromise = null;
}

/** iOS may cut the connection while the app is in the background; every request on it fails from then on. */
const connectionLost = (err) => err?.name === "InvalidStateError" || /connection/i.test(err?.message || "");

/**
 * Run requests in one transaction: all of them are written or none. Resolves when it is complete, with the result of
 * the request returned by job. A lost connection is opened again and the transaction repeated once.
 * @param {string[]} names
 * @param {"readonly"|"readwrite"} mode
 * @param {(store:(name:string)=>IDBObjectStore)=>IDBRequest|void} job
 */
async function transact(names, mode, job) {
  for (let attempt = 1; ; attempt++) {
    const connection = openDB();
    const db = await connection;
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(names, mode);
        let req = null;
        tx.oncomplete = () => resolve(req?.result);
        tx.onabort = () => reject(tx.error || new Error("запись в базу прервана"));
        try { req = job((name) => tx.objectStore(name)); } catch (err) { reject(err); tx.abort(); }
      });
    } catch (err) {
      if (attempt > 1 || !connectionLost(err)) throw err;
      db.close();
      forget(connection);
    }
  }
}

export const getAll = (name) => transact([name], "readonly", (store) => store(name).getAll());
export const get = (name, key) => transact([name], "readonly", (store) => store(name).get(key));
export const put = (name, value) => transact([name], "readwrite", (store) => store(name).put(value));
export const del = (name, key) => transact([name], "readwrite", (store) => store(name).delete(key));

/** Write many records in one transaction. */
export const putMany = (name, values) => transact([name], "readwrite", (store) => { for (const v of values) store(name).put(v); });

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

// ---------------------------------------------------------------- pictures
const packPicture = async (blob) => ({ id: uid(), type: blob.type || "image/jpeg", bytes: await blob.arrayBuffer() });

/** Store a picture. Returns its id for a page or a volume. */
export async function addPicture(blob) {
  const pic = await packPicture(blob);
  await put("pictures", pic);
  return pic.id;
}

/** Stored picture as a Blob, null when there is none. */
export async function getPicture(id) {
  const pic = id ? await get("pictures", id) : null;
  return pic ? new Blob([pic.bytes], { type: pic.type }) : null;
}

/** Ids of the pictures that the given volumes and pages show. */
function usedPictures(records) {
  const used = new Set();
  for (const [name, keys] of Object.entries(PICTURE_KEYS)) for (const rec of records[name]) for (const k of keys) if (rec[k]) used.add(rec[k]);
  return used;
}

/** Delete replaced pictures and those of deleted pages. Only at the start, while nothing is being added. */
export async function dropUnusedPictures() {
  const [books, projects, ids] = await Promise.all([getAll("books"), getAll("projects"),
    transact(["pictures"], "readonly", (store) => store("pictures").getAllKeys())]);
  const used = usedPictures({ books, projects });
  const unused = ids.filter((id) => !used.has(id));
  if (unused.length) await transact(["pictures"], "readwrite", (store) => { for (const id of unused) store("pictures").delete(id); });
}

/**
 * Up to version 6 pictures were Blobs inside pages and volumes. Move them out; one that Safari has already lost is
 * taken off its page, everything else of the page stays.
 * @returns {Promise<number>} how many pictures were lost (previews not counted)
 */
export async function movePicturesOut() {
  const pictures = [], changed = { books: [], projects: [] };
  let lost = 0;
  // everything is read before the first write: a write is what makes Safari drop the files
  for (const [name, keys] of Object.entries(PICTURE_KEYS)) {
    for (const rec of await getAll(name)) {
      const old = keys.filter((k) => rec[k] instanceof Blob);
      for (const k of old) {
        const pic = await packPicture(rec[k]).catch(() => null);
        if (pic) pictures.push(pic); else if (!k.endsWith("Thumb")) lost++;
        rec[k] = pic?.id ?? null;
      }
      if (old.length) changed[name].push(rec);
    }
  }
  if (changed.books.length || changed.projects.length) {
    await transact(["pictures", "books", "projects"], "readwrite", (store) => {
      for (const pic of pictures) store("pictures").put(pic);
      for (const name of ["books", "projects"]) for (const rec of changed[name]) store(name).put(rec);
    });
  }
  return lost;
}

// ---------------------------------------------------------------- backup
const toDataURL = ({ type, bytes }) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(new Blob([bytes], { type }));
});

function fromDataURL(url, id = uid()) {
  const [head, b64] = url.split(",");
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return { id, type: /data:([^;]+)/.exec(head)?.[1] || "image/jpeg", bytes: arr.buffer };
}

/** Full backup as a plain object: pictures are data URLs. */
export async function exportAll() {
  const [sets, markers, books, projects, picks, pictures] = await Promise.all(["sets", "markers", "books", "projects", "picks", "pictures"].map(getAll));
  const used = usedPictures({ books, projects });
  return {
    app: "marker-palette", format: 3, exported: new Date().toISOString(), sets, markers, books, projects, picks,
    pictures: await Promise.all(pictures.filter((p) => used.has(p.id)).map(async (p) => ({ id: p.id, data: await toDataURL(p) }))),
  };
}

/** Restore a backup, replacing everything on the device. A damaged backup fails before anything is erased. */
export async function importAll(data) {
  if (data?.app !== "marker-palette") throw new Error("Это не резервная копия «Маркерницы»");
  const pictures = (data.pictures || []).map((p) => fromDataURL(p.data, p.id));
  // up to format 2 the pictures were inside the pages and volumes
  const unpack = (name) => (data[name] || []).map((rec) => {
    const copy = { ...rec };
    for (const k of PICTURE_KEYS[name]) {
      if (!String(rec[k] || "").startsWith("data:")) continue;
      const pic = fromDataURL(rec[k]);
      pictures.push(pic);
      copy[k] = pic.id;
    }
    return copy;
  });
  const records = { sets: data.sets || [], markers: data.markers || [], books: unpack("books"), projects: unpack("projects"), picks: data.picks || [], pictures };
  await transact(Object.keys(records), "readwrite", (store) => {
    for (const [name, list] of Object.entries(records)) { store(name).clear(); for (const rec of list) store(name).put(rec); }
  });
}

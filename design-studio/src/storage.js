// Local persistence in the browser (IndexedDB). Falls back to memory if unavailable.
const DB_NAME = 'lai-studio';
const DB_VERSION = 3;
const STORES = ['designs', 'uploads', 'versions', 'orgtemplates'];

let dbPromise = null;
const memory = { designs: new Map(), uploads: new Map(), versions: new Map(), orgtemplates: new Map() };

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const s of STORES) {
          if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function op(store, kind, arg) {
  const db = await openDB();
  if (!db) {
    const m = memory[store];
    if (kind === 'getAll') return [...m.values()];
    if (kind === 'get') return m.get(arg);
    if (kind === 'put') return void m.set(arg.id, arg);
    if (kind === 'delete') return void m.delete(arg);
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, kind === 'get' || kind === 'getAll' ? 'readonly' : 'readwrite');
    const s = tx.objectStore(store);
    const req = kind === 'getAll' ? s.getAll() : s[kind](arg);
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const getAll = (store) => op(store, 'getAll');
const get = (store, id) => op(store, 'get', id);
const put = (store, v) => op(store, 'put', v);
const del = (store, id) => op(store, 'delete', id);

// The pages (with every picture as a data URL) are kept as one Blob in the record, not as strings:
// - IndexedDB refuses a record over ~133 MB of serialized strings (UTF-16), which a deck of 12 slides
//   with photos already reached — the design could no longer be saved at all;
// - a Blob is stored as UTF-8 beside the record, so listing designs / checking the revision does not
//   have to read every page. Records saved before this (with a `pages` array) still open as they are.
// Each page's JSON becomes its own Blob, and a page whose JSON did not change since the last save reuses its
// Blob: saving after an edit only encodes the edited page (re-encoding a whole 68 MB deck froze the editor).
const blobCache = new Map(); // page id → { json, blob }
function pageBlob(p) {
  const c = blobCache.get(p.id);
  if (c && c.json === p.json) return c.blob;
  const blob = new Blob([p.json], { type: 'application/json' });
  blobCache.set(p.id, { json: p.json, blob });
  return blob;
}
const packPages = (pages) => pages.map(({ json, ...meta }) => ({ ...meta, jsonBlob: pageBlob({ id: meta.id, json }) }));
async function unpackPages(packed) {
  if (packed instanceof Blob) return JSON.parse(await packed.text()); // older packed form (one Blob for all pages)
  return Promise.all(packed.map(async ({ jsonBlob, ...meta }) => {
    const json = await jsonBlob.text();
    blobCache.set(meta.id, { json, blob: jsonBlob });
    return { ...meta, json };
  }));
}

function pack(d) {
  if (!d || !Array.isArray(d.pages) || typeof Blob === 'undefined') return d;
  const { pages, ...rest } = d;
  return { ...rest, pageCount: pages.length, pagesBlob: packPages(pages) };
}
/**
 * pack() for saving: each changed page's Blob is made in its own task. Making them all at once (after duplicating
 * a photo page 10×: 10 × 20 MB) froze the editor for about a second right when the autosave ran.
 */
async function packAsync(d) {
  if (!d || !Array.isArray(d.pages) || typeof Blob === 'undefined') return d;
  const { pages, ...rest } = d;
  const list = pages.slice();
  return { ...rest, pageCount: list.length, pagesBlob: await packPagesAsync(list) };
}
async function packPagesAsync(pages) {
  const out = [];
  for (const { json, ...meta } of pages) {
    const fresh = !(blobCache.get(meta.id)?.json === json);
    out.push({ ...meta, jsonBlob: pageBlob({ id: meta.id, json }) });
    if (fresh) await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}
async function unpack(rec) {
  if (!rec || !rec.pagesBlob) return rec;
  const { pagesBlob, pageCount, ...rest } = rec;
  return { ...rest, pages: await unpackPages(pagesBlob) };
}
/** Number of pages of a listed design (listing does not read the pages). */
export const pageCountOf = (d) => d.pageCount ?? d.pages?.length ?? 0;

/** Every design, newest first — metadata only (name, size, thumbnail, page count…), not the pages. */
export const listDesigns = async () => ((await getAll('designs')) || []).sort((a, b) => b.updatedAt - a.updatedAt);
export const getDesign = async (id) => unpack(await get('designs', id));
/** The stored record without reading its pages (for the revision check before saving). */
export const getDesignMeta = (id) => get('designs', id);
export const saveDesign = async (d) => put('designs', await packAsync(d));
export const deleteDesign = (id) => del('designs', id);

/**
 * The picture of an upload as a data URL. Uploads made before keep it in `url`; new ones keep the file as a Blob
 * (stored beside the record, not read when the list is shown) and only a small `thumb` for the panel.
 */
const uploadURLs = new Map();
export function uploadURL(u) {
  if (!u) return Promise.resolve(null);
  if (u.url) return Promise.resolve(u.url);
  if (!u.blob) return Promise.resolve(null);
  if (!uploadURLs.has(u.id)) {
    uploadURLs.set(u.id, new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => { uploadURLs.delete(u.id); reject(fr.error); };
      fr.readAsDataURL(u.blob);
    }));
  }
  return uploadURLs.get(u.id);
}
export const listUploads = async () => ((await getAll('uploads')) || []).sort((a, b) => b.createdAt - a.createdAt);
export const saveUpload = (u) => put('uploads', u);
export const deleteUpload = (id) => del('uploads', id);

// Company templates (brand kit): stored like designs, pages packed as Blobs
export const listOrgTemplates = async () => ((await getAll('orgtemplates')) || []).sort((a, b) => b.createdAt - a.createdAt);
export const getOrgTemplate = async (id) => unpack(await get('orgtemplates', id));
export const saveOrgTemplate = async (t) => put('orgtemplates', await packAsync(t));
export const deleteOrgTemplate = (id) => del('orgtemplates', id);

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const MAX_VERSIONS = 30;
/** Versions of a design, newest first. `v.snapshot.pages` is not read here: use loadVersionPages(v). */
export const listVersions = async (designId) => ((await getAll('versions')) || []).filter((v) => v.designId === designId).sort((a, b) => b.createdAt - a.createdAt);
export const versionPageCount = (v) => v.snapshot.pageCount ?? v.snapshot.pages?.length ?? 0;
export const loadVersionPages = async (v) => (v.snapshot.pagesBlob ? unpackPages(v.snapshot.pagesBlob) : JSON.parse(JSON.stringify(v.snapshot.pages)));
export async function saveVersion(design, label = '') {
  const v = {
    id: uid(), designId: design.id, label, createdAt: Date.now(), thumb: design.thumb || null,
    // doc = header/footer, page numbers, watermark, border (document setup) — part of the design's look
    snapshot: { ...JSON.parse(JSON.stringify({ name: design.name, width: design.width, height: design.height, mm: design.mm || null, doc: design.doc || null })), pageCount: design.pages.length, pagesBlob: typeof Blob === 'undefined' ? null : await packPagesAsync(design.pages.slice()) },
  };
  if (typeof Blob === 'undefined') { v.snapshot.pages = JSON.parse(JSON.stringify(design.pages)); delete v.snapshot.pagesBlob; }
  await put('versions', v);
  const all = await listVersions(design.id);
  for (const old of all.slice(MAX_VERSIONS)) await del('versions', old.id);
  return v;
}
export const deleteVersion = (id) => del('versions', id);
export async function deleteVersionsOf(designId) {
  for (const v of await listVersions(designId)) await del('versions', v.id);
}

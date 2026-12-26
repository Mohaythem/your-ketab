// Disk-backed Recent files store: lightweight metadata only in localStorage (zero file bytes in IndexedDB).

export const RECENT_KEY = 'sparrr.recentFiles';
export const RECENT_MAX = 20;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Normalize a file path for cross-platform equality comparison. */
export function normalizePath(filePath) {
  if (typeof filePath !== 'string') return '';
  let p = filePath.trim().replace(/\\/g, '/');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  if (/^[A-Za-z]:\//.test(p)) p = p.toLowerCase();
  return p;
}

/** Basename (filename with extension) from a POSIX or Windows path. */
export function basenameOf(filePath) {
  if (typeof filePath !== 'string') return '';
  const cleaned = filePath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!cleaned) return '';
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

/** Quiet parent folder hint for UI sub-rows (e.g. "Lectures" or "~/Documents"). */
export function folderHintOf(filePath) {
  if (typeof filePath !== 'string') return '';
  const cleaned = filePath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  if (idx <= 0) return '';
  const dir = cleaned.slice(0, idx);
  const parts = dir.split('/').filter(Boolean);
  if (!parts.length) return '';
  return parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : parts[parts.length - 1];
}

function titleFromName(name) {
  return String(name || '')
    .replace(/\.(?:pdf|epub|txt|text|md|markdown)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const path = typeof raw.path === 'string' ? raw.path.trim() : '';
  if (!path) return null;
  const name = (typeof raw.name === 'string' && raw.name.trim()) || basenameOf(path) || path;
  const title = (typeof raw.title === 'string' && raw.title.trim()) || titleFromName(name) || name;
  const author = typeof raw.author === 'string' ? raw.author.trim() : '';
  const pages = Number.isFinite(raw.pages) && raw.pages >= 0 ? Math.floor(raw.pages) : 0;
  const spread = Number.isFinite(raw.spread) && raw.spread >= 0 ? Math.floor(raw.spread) : 0;
  const rtl = !!raw.rtl;
  const openedAt = Number.isFinite(raw.openedAt) && raw.openedAt > 0 ? Math.floor(raw.openedAt) : 0;
  return { path, name, title, author, pages, spread, rtl, openedAt };
}

function dedupeAndCap(list) {
  const seen = new Set();
  const out = [];
  const sorted = [...(Array.isArray(list) ? list : [])]
    .map(normalizeEntry)
    .filter(Boolean)
    .sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0));
  for (const item of sorted) {
    const key = normalizePath(item.path);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= RECENT_MAX) break;
  }
  return out;
}

/** Load recent external files list (newest first, max 20). */
export function loadRecent(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = JSON.parse(storage.getItem(RECENT_KEY) || '[]');
    return dedupeAndCap(raw);
  } catch {
    return [];
  }
}

/** Persist recent external files list (deduped, newest first, max 20). */
export function saveRecent(list, storage = defaultStorage()) {
  const clean = dedupeAndCap(list);
  if (storage) {
    try {
      storage.setItem(RECENT_KEY, JSON.stringify(clean));
    } catch {}
  }
  return clean;
}

/** Find a recent entry by file path. Accepts either an array of entries or a storage object. */
export function findRecentByPath(filePath, storageOrList = defaultStorage()) {
  const key = normalizePath(filePath);
  if (!key) return null;
  const list = Array.isArray(storageOrList) ? storageOrList : loadRecent(storageOrList);
  return list.find((item) => normalizePath(item.path) === key) || null;
}

/** Record (upsert) an external file in Recent, moving it to the top (newest first). */
export function recordRecent(entry, storage = defaultStorage()) {
  if (!entry || typeof entry.path !== 'string' || !entry.path.trim()) return loadRecent(storage);
  const key = normalizePath(entry.path);
  const existing = loadRecent(storage);
  const prev = existing.find((item) => normalizePath(item.path) === key) || null;
  const merged = normalizeEntry({
    ...prev,
    ...entry,
    spread: entry.spread != null ? entry.spread : prev ? prev.spread : 0,
    rtl: entry.rtl != null ? !!entry.rtl : prev ? prev.rtl : false,
    openedAt: entry.openedAt != null ? entry.openedAt : Date.now(),
  });
  if (!merged) return existing;
  const rest = existing.filter((item) => normalizePath(item.path) !== key);
  return saveRecent([merged, ...rest], storage);
}

/** Update progress or metadata fields on an existing Recent entry by path. */
export function updateRecentProgress(filePath, patch, storage = defaultStorage()) {
  const key = normalizePath(filePath);
  const existing = loadRecent(storage);
  if (!key || !patch || typeof patch !== 'object') return existing;
  const idx = existing.findIndex((item) => normalizePath(item.path) === key);
  if (idx < 0) return existing;
  const prev = existing[idx];
  const updated = normalizeEntry({
    ...prev,
    ...patch,
    path: prev.path,
    openedAt: patch.openedAt != null ? patch.openedAt : prev.openedAt || Date.now(),
  });
  if (!updated) return existing;
  const next = [...existing];
  next[idx] = updated;
  return saveRecent(next, storage);
}

/** Remove a file from Recent by path. */
export function removeRecent(filePath, storage = defaultStorage()) {
  const key = normalizePath(filePath);
  const existing = loadRecent(storage);
  if (!key) return existing;
  const filtered = existing.filter((item) => normalizePath(item.path) !== key);
  return saveRecent(filtered, storage);
}

/**
 * Match an externally opened file against existing Library book metas:
 * 1) Exact normalized `externalPath` match.
 * 2) Fallback: case-insensitive `fileName` + exact `size` (bytes) match.
 * Returns `{ meta, matchedBy: 'path' | 'fileNameSize' }` or `null`.
 */
export function matchLibraryBook(metas, { filePath = null, fileName = null, size = null } = {}) {
  const list = Array.isArray(metas) ? metas : [];
  if (filePath) {
    const norm = normalizePath(filePath);
    if (norm) {
      const byPath = list.find((m) => m && m.externalPath && normalizePath(m.externalPath) === norm);
      if (byPath) return { meta: byPath, matchedBy: 'path' };
    }
  }
  if (fileName && Number.isFinite(size)) {
    const lower = String(fileName).toLowerCase();
    const byNameSize = list.find((m) => m && typeof m.fileName === 'string' && m.fileName.toLowerCase() === lower && m.size === size);
    if (byNameSize) return { meta: byNameSize, matchedBy: 'fileNameSize' };
  }
  return null;
}

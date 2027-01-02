// Pure helpers for hybrid path-linked library storage and linked folder sync.

/**
 * Normalize a file path for cross-platform equality comparison.
 * Trims whitespace, converts backslashes to '/', collapses repeated '/',
 * strips trailing '/' (except root '/'), and lowercases Windows-like paths.
 */
export function normalizePath(p) {
  if (typeof p !== 'string') return '';
  let trimmed = p.trim();
  if (!trimmed) return '';
  if (/^(\\\\\?\\|\/\/\?\/)/.test(trimmed)) trimmed = trimmed.slice(4);
  const hadBackslash = trimmed.includes('\\');
  let out = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/');
  const isWindows = hadBackslash || /^[a-zA-Z]:\//.test(out);
  if (out.length > 1 && out.endsWith('/')) out = out.replace(/\/+$/, '') || '/';
  return isWindows ? out.toLowerCase() : out;
}

/** True when running inside the Tauri desktop shell with core.invoke available. */
export function isDesktopLinkedEnv() {
  return Boolean(typeof window !== 'undefined' && window.__TAURI__?.core?.invoke);
}

/** Create a structured error indicating a path-linked file is missing or unreadable on disk. */
export function createFileMissingError(filePath, cause) {
  const err = new Error(`File not found on disk: ${filePath || '(unknown path)'}`);
  err.code = 'FILE_MISSING';
  err.filePath = filePath;
  err.cause = cause;
  return err;
}

/** True when err is a structured FILE_MISSING error created by createFileMissingError. */
export function isFileMissingError(err) {
  return Boolean(err && err.code === 'FILE_MISSING');
}

/**
 * Pure, zero-I/O diff between scanned disk file paths and shelf book metadata.
 * Never auto-trashes missing books: callers should only mark missingBookIds as missing: true.
 *
 * @param {string[]} diskPaths
 * @param {Array<{ id: string, externalPath?: string, missing?: boolean }>} shelfBooks
 * @returns {{ addedPaths: string[], missingBookIds: string[], restoredBookIds: string[] }}
 */
export function diffLinkedFolder(diskPaths, shelfBooks) {
  const diskList = Array.isArray(diskPaths) ? diskPaths : [];
  const booksList = Array.isArray(shelfBooks) ? shelfBooks : [];

  const diskSet = new Set();
  for (const raw of diskList) {
    const norm = normalizePath(raw);
    if (norm) diskSet.add(norm);
  }

  const shelfByPath = new Map();
  for (const book of booksList) {
    if (!book || !book.externalPath) continue;
    const norm = normalizePath(book.externalPath);
    if (norm && !shelfByPath.has(norm)) shelfByPath.set(norm, book);
  }

  const addedPaths = [];
  const seenAdded = new Set();
  for (const raw of diskList) {
    const norm = normalizePath(raw);
    if (!norm || shelfByPath.has(norm) || seenAdded.has(norm)) continue;
    seenAdded.add(norm);
    addedPaths.push(raw);
  }

  const missingBookIds = [];
  const restoredBookIds = [];
  for (const book of booksList) {
    if (!book || !book.externalPath) continue;
    const norm = normalizePath(book.externalPath);
    if (!norm) continue;
    const onDisk = diskSet.has(norm);
    if (!onDisk && !book.missing) {
      missingBookIds.push(book.id);
    } else if (onDisk && book.missing === true) {
      restoredBookIds.push(book.id);
    }
  }

  return { addedPaths, missingBookIds, restoredBookIds };
}

/** Yield cleanly to the next animation frame (or macrotask) so 3D motion stays 60fps. */
export function yieldToFrame() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

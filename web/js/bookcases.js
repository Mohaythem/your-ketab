// Bookcases: physical containers that hold your shelves in order, each with its own frame material.
//
// Bookcase shape: { id: string, name: string, frame: 'oak' | 'painted' | 'glass' | 'none' }
// Shelf shape:    { id: string, name: string, bookcaseId: string }
//
// All state helpers are pure and accept an optional injectable `storage` for deterministic unit testing.

export const BOOKCASE_FRAMES = ['oak', 'painted', 'glass', 'none'];
export const BOOKCASE_FRAME_LABELS = {
  oak: 'Oak',
  painted: 'Painted',
  glass: 'Glass',
  none: 'None',
};
export const DEFAULT_BOOKCASE_ID = 'bc-default';
export const DEFAULT_BOOKCASE_NAME = 'Main bookcase';
export const BOOKCASES_KEY = 'sparrr.bookcases';

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function isValidFrame(frame) {
  return typeof frame === 'string' && BOOKCASE_FRAMES.includes(frame);
}

export function normalizeFrame(frame, fallback = 'oak') {
  if (isValidFrame(frame)) return frame;
  return isValidFrame(fallback) ? fallback : 'oak';
}

export function newBookcaseId() {
  return 'bc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function loadBookcases(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const v = JSON.parse(storage.getItem(BOOKCASES_KEY) || '[]');
    if (!Array.isArray(v)) return [];
    return v
      .filter((b) => b && typeof b.id === 'string' && b.id.trim())
      .map((b) => ({
        id: b.id.trim(),
        name: (typeof b.name === 'string' ? b.name.trim().slice(0, 40) : '') || (b.id.trim() === DEFAULT_BOOKCASE_ID ? DEFAULT_BOOKCASE_NAME : 'Bookcase'),
        frame: normalizeFrame(b.frame, 'oak'),
      }));
  } catch {
    return [];
  }
}

export function saveBookcases(list, storage = defaultStorage()) {
  if (!storage) return;
  try {
    storage.setItem(BOOKCASES_KEY, JSON.stringify(list));
  } catch {
    /* not remembered */
  }
}

/**
 * Idempotent migration of bookcases and shelves:
 * - If bookcases is empty/missing: creates ONE default bookcase (`bc-default`) and assigns all shelves to it.
 * - If bookcases already exist: deduplicates by `id`, validates `frame` (defaulting invalid frames to `defaultFrame`/'oak'),
 *   and ensures every shelf references an existing bookcase ID (orphans attach to the first bookcase).
 * - Deduplicates shelves by `id`.
 * Running this 1 time or 10 times produces the exact same result (`changed: false` on subsequent runs).
 */
export function migrateBookcasesAndShelves(bookcases, shelves, defaultFrame = 'oak') {
  const validDefault = normalizeFrame(defaultFrame, 'oak');
  const rawBookcases = Array.isArray(bookcases) ? bookcases : [];
  const rawShelves = Array.isArray(shelves) ? shelves : [];

  const nextBookcases = [];
  const seenBc = new Set();
  for (const b of rawBookcases) {
    if (!b || typeof b.id !== 'string') continue;
    const id = b.id.trim();
    if (!id || seenBc.has(id)) continue;
    seenBc.add(id);
    const name = (typeof b.name === 'string' ? b.name.trim().slice(0, 40) : '') || (id === DEFAULT_BOOKCASE_ID ? DEFAULT_BOOKCASE_NAME : 'Bookcase');
    nextBookcases.push({
      id,
      name,
      frame: normalizeFrame(b.frame, validDefault),
    });
  }

  if (!nextBookcases.length) {
    nextBookcases.push({
      id: DEFAULT_BOOKCASE_ID,
      name: DEFAULT_BOOKCASE_NAME,
      frame: validDefault,
    });
    seenBc.add(DEFAULT_BOOKCASE_ID);
  }

  const firstBcId = nextBookcases[0].id;
  const nextShelves = [];
  const seenShelf = new Set();
  for (const s of rawShelves) {
    if (!s || typeof s.id !== 'string') continue;
    const id = s.id.trim();
    if (!id || seenShelf.has(id)) continue;
    seenShelf.add(id);
    const name = (typeof s.name === 'string' ? s.name.trim().slice(0, 40) : '') || 'Shelf';
    const rawBcId = typeof s.bookcaseId === 'string' ? s.bookcaseId.trim() : '';
    const bookcaseId = rawBcId && seenBc.has(rawBcId) ? rawBcId : firstBcId;
    nextShelves.push({ id, name, bookcaseId });
  }

  const changed =
    !Array.isArray(bookcases) ||
    !Array.isArray(shelves) ||
    nextBookcases.length !== rawBookcases.length ||
    nextShelves.length !== rawShelves.length ||
    nextBookcases.some((b, i) => {
      const o = rawBookcases[i];
      return !o || o.id !== b.id || o.name !== b.name || o.frame !== b.frame;
    }) ||
    nextShelves.some((s, i) => {
      const o = rawShelves[i];
      return !o || o.id !== s.id || o.name !== s.name || o.bookcaseId !== s.bookcaseId;
    });

  return { bookcases: nextBookcases, shelves: nextShelves, changed };
}

/** Create a new bookcase (empty bookcases with 0 shelves are allowed and preserved). */
export function createBookcase(bookcases, name, frame = 'oak') {
  const list = Array.isArray(bookcases) ? [...bookcases] : [];
  const used = new Set(list.map((b) => b.id));
  let id = newBookcaseId();
  while (used.has(id)) id = newBookcaseId();
  const bookcase = {
    id,
    name: (typeof name === 'string' ? name.trim().slice(0, 40) : '') || 'New bookcase',
    frame: normalizeFrame(frame, 'oak'),
  };
  list.push(bookcase);
  return { bookcases: list, bookcase };
}

/** Rename an existing bookcase. Empty names are ignored. */
export function renameBookcase(bookcases, id, name) {
  const list = Array.isArray(bookcases) ? bookcases : [];
  const clean = typeof name === 'string' ? name.trim().slice(0, 40) : '';
  if (!clean) return [...list];
  return list.map((b) => (b.id === id ? { ...b, name: clean } : b));
}

/** Change a bookcase's frame material ('oak' | 'painted' | 'glass' | 'none'). */
export function setBookcaseFrame(bookcases, id, frame) {
  const list = Array.isArray(bookcases) ? bookcases : [];
  if (!isValidFrame(frame)) return [...list];
  return list.map((b) => (b.id === id ? { ...b, frame } : b));
}

/** Reorder a bookcase by `dir` (-1 = earlier/up/left, +1 = later/down/right). */
export function moveBookcase(bookcases, id, dir) {
  const list = Array.isArray(bookcases) ? [...bookcases] : [];
  const step = dir < 0 ? -1 : dir > 0 ? 1 : 0;
  if (!step) return list;
  const i = list.findIndex((b) => b.id === id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= list.length) return list;
  [list[i], list[j]] = [list[j], list[i]];
  return list;
}

/** Assign a shelf to another existing bookcase. */
export function assignShelfToBookcase(shelves, bookcases, shelfId, bookcaseId) {
  const list = Array.isArray(shelves) ? shelves : [];
  if (!Array.isArray(bookcases) || !bookcases.some((b) => b.id === bookcaseId)) return [...list];
  return list.map((s) => (s.id === shelfId ? { ...s, bookcaseId } : s));
}

/** Move a shelf up (`dir < 0`) or down (`dir > 0`) within its own bookcase. */
export function moveShelfInBookcase(shelves, shelfId, dir) {
  const list = Array.isArray(shelves) ? [...shelves] : [];
  const step = dir < 0 ? -1 : dir > 0 ? 1 : 0;
  if (!step) return list;
  const idx = list.findIndex((s) => s.id === shelfId);
  if (idx < 0) return list;
  const bcId = list[idx].bookcaseId;
  const indices = [];
  for (let i = 0; i < list.length; i++) if (list[i].bookcaseId === bcId) indices.push(i);
  const pos = indices.indexOf(idx);
  const targetPos = pos + step;
  if (pos < 0 || targetPos < 0 || targetPos >= indices.length) return list;
  const a = indices[pos];
  const b = indices[targetPos];
  [list[a], list[b]] = [list[b], list[a]];
  return list;
}

/**
 * Safe bookcase deletion — NEVER deletes any books or orphans any shelves:
 * - If another bookcase exists: moves all shelves from the deleted bookcase into the first remaining bookcase (preserving order).
 * - If it was the ONLY bookcase: keeps/recreates the default bookcase so no shelf or book is ever orphaned or lost.
 */
export function deleteBookcase(bookcases, shelves, id) {
  const bcList = Array.isArray(bookcases) ? [...bookcases] : [];
  const shelfList = Array.isArray(shelves) ? [...shelves] : [];
  const target = bcList.find((b) => b.id === id);
  if (!target) {
    return {
      bookcases: bcList,
      shelves: shelfList,
      deleted: false,
      targetBookcaseId: bcList[0] ? bcList[0].id : null,
    };
  }
  const remaining = bcList.filter((b) => b.id !== id);
  if (remaining.length > 0) {
    const fallbackId = remaining[0].id;
    const nextShelves = shelfList.map((s) => (s.bookcaseId === id ? { ...s, bookcaseId: fallbackId } : s));
    return {
      bookcases: remaining,
      shelves: nextShelves,
      deleted: true,
      targetBookcaseId: fallbackId,
    };
  }
  // Last bookcase: keep/recreate the default bookcase so 0 bookcases never happens and shelves stay attached.
  const fallback = {
    id: DEFAULT_BOOKCASE_ID,
    name: DEFAULT_BOOKCASE_NAME,
    frame: normalizeFrame(target.frame, 'oak'),
  };
  const nextShelves = shelfList.map((s) => ({ ...s, bookcaseId: fallback.id }));
  return {
    bookcases: [fallback],
    shelves: nextShelves,
    deleted: target.id !== DEFAULT_BOOKCASE_ID,
    targetBookcaseId: fallback.id,
  };
}

/**
 * Safe shelf unassignment helper — NEVER deletes any books!
 * Removes `shelf`, `shelfName`, and `section` from affected book metas and returns the list of modified books.
 */
export function unassignBooksFromShelf(metas, shelfId) {
  const changed = [];
  for (const m of metas || []) {
    if (m && m.shelf === shelfId) {
      delete m.shelf;
      delete m.shelfName;
      delete m.section;
      changed.push(m);
    }
  }
  return changed;
}

/** Prepare clean, migrated `{ bookcases, shelves }` for backup serialization. */
export function exportBookcasesPayload(bookcases, shelves, defaultFrame = 'oak') {
  const { bookcases: bc, shelves: sh } = migrateBookcasesAndShelves(bookcases, shelves, defaultFrame);
  return { bookcases: bc, shelves: sh };
}

/**
 * Restore bookcases & shelves from a backup payload (`lib`) — supports BOTH:
 * - New backups (with `lib.bookcases` and shelves carrying `bookcaseId`)
 * - Legacy backups (without `lib.bookcases`: migrates all restored shelves into the default bookcase with zero loss).
 * Returns `{ bookcases, shelves, shelfFor }`.
 */
export function restoreBookcasesAndShelves(lib, { bookcases: existingBookcases = [], shelves: existingShelves = [], fresh = false, defaultFrame = 'oak' } = {}) {
  const hasBackupBookcases = Array.isArray(lib && lib.bookcases) && lib.bookcases.length > 0;
  const backupBookcases = hasBackupBookcases ? lib.bookcases : [];
  const backupShelves = Array.isArray(lib && lib.shelves) ? lib.shelves : [];

  let baseBookcases;
  let baseShelves;

  if (fresh) {
    baseBookcases = backupBookcases;
    baseShelves = backupShelves;
  } else {
    baseBookcases = [...(Array.isArray(existingBookcases) ? existingBookcases : [])];
    const knownBc = new Set(baseBookcases.map((b) => b && b.id));
    for (const b of backupBookcases) {
      if (b && typeof b.id === 'string' && b.id.trim() && !knownBc.has(b.id.trim())) {
        baseBookcases.push(b);
        knownBc.add(b.id.trim());
      }
    }
    baseShelves = [...(Array.isArray(existingShelves) ? existingShelves : [])];
  }

  const migrated = migrateBookcasesAndShelves(baseBookcases, baseShelves, defaultFrame);
  const bookcases = migrated.bookcases;
  const shelves = migrated.shelves;
  const validBcIds = new Set(bookcases.map((b) => b.id));
  const fallbackBcId = bookcases[0].id;
  const backupShelfById = new Map(backupShelves.filter((s) => s && s.id).map((s) => [s.id, s]));

  const shelfOf = new Map(); // backup shelf id -> local shelf object
  const shelfFor = (id, name, bookcaseId = null) => {
    if (!id) return null;
    if (!shelfOf.has(id)) {
      let s = shelves.find((x) => x.id === id) || shelves.find((x) => name && x.name === name);
      if (!s) {
        const fromBackup = backupShelfById.get(id);
        const wantBc = bookcaseId || (fromBackup && fromBackup.bookcaseId);
        const bcId = wantBc && validBcIds.has(wantBc) ? wantBc : fallbackBcId;
        s = { id, name: (name || (fromBackup && fromBackup.name) || 'Shelf').trim().slice(0, 40) || 'Shelf', bookcaseId: bcId };
        shelves.push(s);
      }
      shelfOf.set(id, s);
    }
    return shelfOf.get(id);
  };

  if (fresh) {
    for (const s of backupShelves) {
      if (s && s.id) shelfFor(s.id, s.name, s.bookcaseId);
    }
  }

  return { bookcases, shelves, shelfFor };
}

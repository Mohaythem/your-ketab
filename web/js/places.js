// Where a book has its place: the shelf it stands on, and the folders below that, kept in `section` as "Military History / Franks /
// Campaign". Nothing here is ever shortened, and two folders never become one unnoticed. (No page and no store: tools/test asks it by itself.)
const SEP = ' / ';
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const same = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
const key = (parts) => parts.map((p) => p.normalize('NFC').toLowerCase()).join('\n');

/** "A / B / C" → ['A', 'B', 'C'], each trimmed, none empty. */
export const partsOf = (section) => String(section || '').split(/\s+\/\s+/).map((s) => s.trim()).filter(Boolean);
/** … and back: null for none. */
export const joined = (parts) => (parts.length ? parts.join(SEP) : null);
/** As it is kept. */
export const tidy = (section) => joined(partsOf(section));
/**
 * As somebody types it: "Sciences/Physics" and "Sciences › Physics" are a way down, too. A folder that is called so (AC/DC), known as one or set apart
 * by a stroke with room round it, stays one.
 */
export function typed(text, known = []) {
  const parts = partsOf(String(text || '').replace(/\s*›\s*/g, SEP));
  const names = new Set(known.flatMap(partsOf).map((n) => n.toLowerCase()));
  return joined(parts.length === 1 && !names.has(parts[0].toLowerCase()) ? parts[0].split('/').map((s) => s.trim()).filter(Boolean) : parts);
}
/** Does this path lie in that one (or is it that)? */
export const within = (parts, path) => path.length <= parts.length && path.every((p, i) => p === parts[i]);

/** Without the number that orders it, or underscores: "01 Ancient Warfare" → "Ancient Warfare". */
export const bare = (name) => name.replace(/^\d+[\s._-]+(?=\S)/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || name;

/** A way down, to be read: what lies between goes when it is long, never where it ends. */
export const way = (parts, most = 3) => (parts.length > most + 1 ? [parts[0], '…', ...parts.slice(1 - most)] : parts).join(' › ');

/**
 * What the plates of a shelf say: a folder's own name, and before it as many of the folders it lies in as it takes to tell it from the
 * others. sections → Map(section → text).
 */
export function plates(sections) {
  const all = [...new Set(sections)].map((s) => [s, partsOf(s).map(bare)]);
  const out = new Map();
  for (const [s, p] of all) {
    let k = 1;
    const end = (q, n) => key(q.slice(-n));
    while (k < p.length && all.some(([t, q]) => t !== s && end(q, k) === end(p, k))) k++;
    // (Campaign of the Franks: the folder it lies in, rather than all of them down to there)
    const said = k < 3 ? p.slice(-k) : [p[p.length - k], '…', p[p.length - 1]];
    out.set(s, said.join(' · '));
  }
  return out;
}

/**
 * The folders of a shelf, each before those in it: [{ path, name, depth, count (of the books in it, at any depth) }]. made: those somebody made by
 * hand, which are there with nothing in them, too.
 */
export function folders(metas, shelfId, made = []) {
  const all = new Map();
  const add = (p, n) => {
    for (let k = 1; k <= p.length; k++) {
      const path = p.slice(0, k);
      const id = path.join('\n');
      if (!all.has(id)) all.set(id, { path, name: path[k - 1], depth: k - 1, count: 0 });
      all.get(id).count += n;
    }
  };
  for (const m of metas) if (m.shelf === shelfId) add(partsOf(m.section), 1);
  for (const x of made) add(partsOf(x), 0);
  const by = (a, b) => {
    for (let i = 0; i < Math.min(a.path.length, b.path.length); i++) {
      const c = collator.compare(a.path[i], b.path[i]) || (a.path[i] < b.path[i] ? -1 : a.path[i] > b.path[i] ? 1 : 0);
      if (c) return c;
    }
    return a.path.length - b.path.length;
  };
  return [...all.values()].sort(by);
}

/**
 * A folder gets another name (or, with none, its books and folders go up into the one it lies in). → { changes: [[book, its section now]],
 * into: true if there is a folder of that name already, so that the two become one }.
 */
export function rename(metas, shelfId, path, name) {
  const to = [...path.slice(0, -1), ...partsOf(name)];
  const its = metas.filter((m) => m.shelf === shelfId);
  const changes = [];
  let into = false;
  for (const m of its) {
    const p = partsOf(m.section);
    if (within(p, path)) changes.push([m, joined([...to, ...p.slice(path.length)])]);
    else if (to.length >= path.length && within(p, to)) into = true;
  }
  return { changes: key(path) === key(to) && path.join() === to.join() ? [] : changes, into };
}

/**
 * What a shelf remembers of names given up: `was`: [[path then, path now], …] and `once`: its own. So a folder that is added again is known by the
 * name it still has outside (destine). Only what kept its depth: a folder that went up into another is no more.
 */
export function remember(shelf, path, now) {
  if (path.length !== now.length) return;
  const all = (shelf.was || []).map(([then, at]) => [then, within(at, path) ? [...now, ...at.slice(path.length)] : at]);
  // (and folders in it that had another name: they are looked for under its new one, too)
  const also = (shelf.was || []).filter(([then, at]) => within(at, path) && within(then, path) && then.length > path.length).map(([then, at]) => [[...now, ...then.slice(path.length)], [...now, ...at.slice(path.length)]]);
  all.push(...also);
  for (const then of waysTo(shelf, path)) if (!all.some(([t]) => t.join('\n') === then.join('\n'))) all.push([then, now]);
  shelf.was = all.filter(([then, at]) => then.join('\n') !== at.join('\n')).slice(-200);
  if (!shelf.was.length) delete shelf.was;
}
/** A folder's way down, by every name it has had. */
const waysTo = (shelf, path) => [path, ...(shelf.was || []).filter(([, at]) => within(path, at)).map(([then, at]) => [...then, ...path.slice(at.length)])];
/** A place of ours, [shelf, folder …], under every name it has had: [[the names, the same place now], …]. */
const names = (shelf, path) => [shelf.name, ...(shelf.once || [])].flatMap((n) => waysTo(shelf, path).map((w) => [[n, ...w], [shelf.name, ...path]]));

/**
 * Folders that are added → where each file belongs: [{ name (of the shelf), files, sectionOf: Map(file → section) }].
 * A folder that is here already, as a shelf or somewhere below one, or that has one of the shelves in it, is known by its books (the same
 * file in a folder of the same name), and what is new in it goes to where they are.
 *   list: [{ file, parts: [folder …, file's name] }], metas: the library, shelves: [{ id, name }]
 */
export function destine(list, metas, shelves) {
  const shelfOf = new Map(shelves.map((s) => [s.id, s]));
  const here = new Map(); // file's name + size → the places of the books that are that file
  for (const m of metas) {
    if (!shelfOf.has(m.shelf) || !m.fileName) continue;
    const k = `${m.fileName.normalize('NFC')}\n${m.text ? '' : m.size}`;
    (here.get(k) || here.set(k, []).get(k)).push(...names(shelfOf.get(m.shelf), partsOf(m.section)));
  }
  // each known book is a witness: “their Franks is our Library / Military History / Franks”
  const votes = new Map(); // a folder of theirs → Map(a place of ours → witnesses)
  for (const { file, parts } of list) {
    const theirs = parts.slice(0, -1);
    const name = file.name.normalize('NFC');
    for (const [ours, now] of here.get(`${name}\n${file.size}`) || here.get(`${name}\n`) || []) {
      let n = 0;
      while (n < theirs.length && n < ours.length && same(theirs[theirs.length - 1 - n], ours[ours.length - 1 - n])) n++;
      if (!n || (n < theirs.length && n < ours.length)) continue; // (another folder, that has the same book)
      // (and where a folder on the way down has another name here, for that one, too)
      for (let k = 1; k <= n; k++) {
        const end = ours.length - n + k;
        if (k > 1 && ours[end - 1] === now[end - 1]) continue;
        const from = theirs.slice(0, theirs.length - n + k).join('\n');
        const to = now.slice(0, end).join('\n');
        const v = votes.get(from) || votes.set(from, new Map()).get(from);
        v.set(to, (v.get(to) || 0) + 1);
      }
    }
  }
  // (a folder with another name here, of which none of the books is known)
  for (const s of shelves)
    for (const [then] of [[[]], ...(s.was || [])])
      for (const [ours, now] of names(s, then.length ? s.was.find(([t]) => t === then)[1] : []))
        if (ours.join('\n') !== now.join('\n') && !votes.has(ours.join('\n')) && !shelves.some((x) => x.name === ours[0] && x !== s) && !metas.some((m) => m.shelf === s.id && within([s.name, ...partsOf(m.section)], ours))) votes.set(ours.join('\n'), new Map([[now.join('\n'), 1]]));
  const lead = new Map([...votes].map(([from, v]) => [from, [...v].sort((a, b) => b[1] - a[1])[0][0].split('\n')]));
  // a place in one of ours, by the names that has now
  const today = (place) => {
    const s = shelves.find((x) => x.name === place[0]);
    const way = place.slice(1);
    if (!s || !s.was || metas.some((m) => m.shelf === s.id && within(partsOf(m.section), way))) return place;
    const [then, at] = s.was.filter(([t]) => within(way, t)).sort((a, b) => b[0].length - a[0].length)[0] || [[], []];
    return then.length ? [s.name, ...at, ...way.slice(then.length)] : place;
  };
  const out = new Map();
  for (const { file, parts } of list) {
    const folder = parts.slice(0, -1);
    let place = folder;
    for (let k = folder.length; k > 0; k--) {
      const to = lead.get(folder.slice(0, k).join('\n'));
      if (!to) continue;
      place = [...to, ...folder.slice(k)];
      break;
    }
    place = today(place);
    const name = place[0] || '';
    const g = out.get(name.toLowerCase()) || out.set(name.toLowerCase(), { name, files: [], sectionOf: new Map() }).get(name.toLowerCase());
    g.files.push(file);
    g.sectionOf.set(file, joined(place.slice(1)));
  }
  return [...out.values()];
}

// The catalogue: free libraries searched from inside Folio (catalogue.js). A tap on a text brings it onto the shelf; one that is
// there already is opened. A library by itself opens as folders, in its own order: gone into by their names, or taken whole by the same sign a book has (parcels.js).
import { ICON } from './icons.js';
import { MOST } from './parcels.js';
import { clearing, $, esc, field, typing } from './ui-common.js';

let C = null; // (catalogue.js, fetched when it is first wanted)
let H = null; // (manners.js: hurry)
const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
const tongue = (l) => (l === 'grc' ? 'Ancient Greek' : l === 'el' ? 'Greek' : l ? names.of(l) : '');
const PAGE = 60;
const SURE = 20; // more books than that, and it is said first what it means
const works = (n) => `${n.toLocaleString('en')} ${n === 1 ? 'work' : 'works'}`;
const size = (kb) => (kb > 9e5 ? `${(kb / 1048576).toFixed(1)} GB` : `${Math.max(1, Math.round(kb / 1024))} MB`);
const KINDS = { who: 'Author', sub: 'Subject', era: 'Period' }; // … that the filter's icon brings out
const MANY = { lang: 14, who: 16 }; // so many of a kind to choose from

export class CatalogueUI {
  /** lib: the library to begin with. */
  async openCatalogue(lib = null) {
    this.pop('add-menu', false);
    C ||= await import('./catalogue.js');
    H ||= (await import('./manners.js')).hurry; // (a library is asked no more at once than it can bear)
    const c = (this.cat ||= { words: '', lib: null, lang: null, who: null, sub: null, era: null, wide: false, jobs: new Map(), path: [] });
    const body = this.openPanel('catalogue', 'Catalogue', '<div class="strips"><div class="strip" data-k="lib" role="group" aria-label="Library"></div><div class="strip" data-k="lang" role="group" aria-label="Language" hidden></div>' + Object.entries(KINDS).map(([k, name]) => `<div class="strip" data-k="${k}" role="group" aria-label="${name}" hidden></div>`).join('') + '</div><div class="found"></div>', `${field('f-cat', 'Search free libraries', c.words)}<button type="button" class="ib toggle" id="cat-filter" aria-label="Filters" title="Filters" aria-pressed="false">${ICON.filter}</button>`);
    const input = $('f-cat');
    this.unfilter();
    c.lib = lib; // (all libraries again; the words stay, marked, so that new ones take their place)
    c.path = [];
    C.warm();
    C.whenTold(() => here() && c.wide && ask(0)); // (subjects and periods come a moment after the lists)
    clearing(input);
    const box = body.querySelector('.found');
    const here = () => this.panelMode === 'catalogue' && body.contains(box);
    let wait = 0;
    const ask = (ms = 0) => {
      clearTimeout(wait);
      wait = setTimeout(() => here() && this.lookUp(box), ms);
    };
    input.addEventListener('input', () => {
      c.words = input.value;
      c.who = null; // (another question: not the person picked for the last one)
      ask(260);
    });
    // author, subject and period: out of the way until they are wanted; put away, they no longer count
    $('cat-filter').addEventListener('click', () => {
      const wide = !c.wide;
      const { lang } = c;
      if (!wide) this.unfilter();
      Object.assign(c, { wide, lang });
      body.scrollTop = 0;
      ask();
    });
    typing(input, () => {
      input.blur();
      ask();
    });
    body.querySelector('.strips').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const k = b.parentElement.dataset.k;
      c[k] = c[k] === b.dataset.v ? null : b.dataset.v || null;
      if (k === 'lib') (c.lang = c.who = null), (c.path = []);
      body.scrollTop = 0;
      ask();
    });
    box.addEventListener('click', (e) => {
      const take = e.target.closest('[data-take]');
      if (take) return this.takeFolder(box, +take.dataset.take);
      const into = e.target.closest('[data-into], [data-up]');
      if (into) {
        c.path = into.dataset.up ? c.path.slice(0, +into.dataset.up) : [...c.path, box.folders[+into.dataset.into].name];
        body.scrollTop = 0;
        return ask();
      }
      const more = e.target.closest('[data-lib]');
      if (more) {
        c.path = [];
        c.lib = more.dataset.lib;
        body.scrollTop = 0;
        return ask();
      }
      const b = e.target.closest('[data-row]');
      if (b) this.takeRow(box.rows[+b.dataset.row], b);
    });
    body.onscroll = () => here() && box.more && body.scrollTop + body.clientHeight > body.scrollHeight - 500 && box.more();
    this.lookUp(box);
    if (!matchMedia('(pointer: coarse)').matches || !c.words) input.focus({ preventScroll: true });
    if (c.words) input.select();
  }

  /** What there is, for what stands in the field. */
  async lookUp(box) {
    const c = this.cat;
    const turn = (box.turn = (box.turn || 0) + 1);
    if (this.catStop) this.catStop.abort();
    const { signal } = (this.catStop = new AbortController());
    H?.(signal);
    const now = () => box.turn === turn && this.panelMode === 'catalogue';
    const words = c.words.trim();
    const { lib, lang, who, sub, era } = c;
    const chosen = { who, sub, era };
    const some = !!(who || sub || era);
    const live = (key) => C.LIBRARIES.find((l) => l.key === key)?.live;
    this.catStrips(lib); // (the others stay as they are until there is an answer)
    box.more = null;
    // (what begins like the words comes after what has them)
    const list = (q) => C.search({ text: words, lib, lang, ...chosen, loose: true, any: c.wide, ...q });
    if (!words && !some && (!lib || live(lib))) {
      // (nothing asked yet: the libraries themselves)
      box.rows = [];
      box.innerHTML = lib ? '' : `<ul class="rows">${C.LIBRARIES.map((l) => `<li><button type="button" data-lib="${l.key}"><span class="w">${esc(l.name)}</span>${ICON.right}</button></li>`).join('')}</ul>`;
      const all = (of) => (c.wide && !lib ? Object.keys(of).map((k) => [k]) : []);
      this.catStrips(lib, { subs: all(C.SUBJECTS), eras: all(C.ERAS) });
      return;
    }
    if (lib && !words && !some && !lang && C.FOLDERED.includes(lib)) return this.showFolder(box, lib, c.path, now);
    const online = { archive: C.searchArchive, wikisource: C.searchWiki }; // (they know nothing of subjects and periods)
    const theirs = C.asked(words);
    box.setAttribute('aria-busy', 'true');
    if (lib) {
      // one library, all of it
      let from = 0;
      let total = 1;
      let busy = false;
      box.rows = [];
      const ul = document.createElement('ul');
      ul.className = 'rows books cat';
      const next = async () => {
        if (busy || from >= total) return;
        busy = true;
        try {
          const many = lib === 'archive' ? 25 : PAGE;
          const r = online[lib] ? await online[lib]({ words: theirs, lang, from, many, signal }) : await list({ from, many });
          if (!now()) return;
          if (!from) box.replaceChildren(ul);
          total = r.lost ? 0 : r.total;
          if (r.lost) throw new Error('lost');
          from += many;
          this.catStrips(lib, r.langs ? r : { langs: lang ? [[lang, 0]] : [...new Set(r.rows.map((x) => x.lang).filter(Boolean))].map((x) => [x, 0]) });
          this.catCount(total);
          ul.insertAdjacentHTML('beforeend', r.rows.map((x) => this.catRow(x, box)).join(''));
          if (!total) box.innerHTML = this.catNone();
        } catch (e) {
          if (now() && e.name !== 'AbortError') box.innerHTML = this.catNone(true);
          total = 0;
        }
        busy = false;
        box.removeAttribute('aria-busy');
      };
      box.more = next;
      return next();
    }
    // all of them: the best of each, and how many more it has
    const part = new Map();
    const show = (key, r) => {
      if (!now()) return;
      if (!part.size) (box.innerHTML = ''), (box.rows = []);
      if (part.has(key) || !r.rows.length) return;
      const l = C.LIBRARIES.find((x) => x.key === key);
      const el = document.createElement('section');
      const more = r.total > r.rows.length;
      el.innerHTML = `<h3><button type="button" data-lib="${key}">${esc(l.name)}${more ? `<span class="n">${r.total.toLocaleString('en')}</span>${ICON.right}` : ''}</button></h3><ul class="rows books cat">${r.rows.map((x) => this.catRow(x, box)).join('')}</ul>`;
      part.set(key, el);
      box.append(el);
    };
    const own = await list({ many: 4 });
    if (!now()) return;
    for (const g of own.groups || []) show(g.lib, g);
    this.catStrips(null, own);
    let failed = 0;
    const said = own.instead || theirs; // (what was probably meant)
    await Promise.all((some || !said ? [] : Object.entries(online)).map(([key, fn]) => fn({ words: said, lang, from: 0, many: key === 'archive' ? 25 : 12, signal }).then((r) => show(key, { total: r.total, rows: r.rows.slice(0, 4) })).catch((e) => e.name !== 'AbortError' && failed++)));
    if (!now()) return;
    box.removeAttribute('aria-busy');
    if (!part.size) box.innerHTML = this.catNone(failed > 1);
  }

  // ------------------------------------------------------------------ a library as folders
  async showFolder(box, lib, path, now) {
    box.setAttribute('aria-busy', 'true');
    const of = (key) => `${lib}:${key}`;
    const at = await C.folder(lib, path, this.app.metas.filter((m) => m.source?.startsWith(of(''))).map((m) => m.source.slice(of('').length)));
    if (!now()) return;
    box.removeAttribute('aria-busy');
    box.rows = [];
    box.lib = lib;
    box.path = path;
    // (its: what of a folder is here already, or on its way)
    const its = (f) => ({ ...f, its: f.has?.map(of) || null });
    box.folders = at ? at.folders.map(its) : [];
    if (!at) return void (box.innerHTML = this.catNone(true));
    this.catCount(at.n);
    const name = C.LIBRARIES.find((l) => l.key === lib).name;
    // the way here, each step of it to go back to; and this folder itself, to be taken as it is
    const way = path.length ? `<div class="way">${[name, ...path].map((p, i, all) => (i < all.length - 1 ? `<button type="button" data-up="${i}"${i ? '' : ' data-first'}>${esc(p)}</button>` : `<b>${esc(p)}</b>`)).join(`<span aria-hidden="true">›</span>`)}</div>` : '';
    box.here = path.length ? its({ name: path.at(-1), n: at.n, kb: at.kb, path, has: at.has }) : null;
    const list = at.folders.map((f, i) => this.folderRow(f, i)).join('');
    box.innerHTML = `${way}${box.here && at.n > 1 ? `<ul class="rows books cat all">${this.folderRow({ ...box.here, whole: true }, -1)}</ul>` : ''}${list ? `<ul class="rows books cat folders">${list}</ul>` : ''}${at.rows.length ? '<ul class="rows books cat texts"></ul>' : ''}`;
    // (a thousand rows at once would take a while: they come as they are wanted)
    const ul = box.querySelector('.texts');
    let from = 0;
    const next = () => {
      if (!ul || from >= at.rows.length) return;
      ul.insertAdjacentHTML('beforeend', at.rows.slice(from, from + PAGE).map((r) => this.catRow(r, box)).join(''));
      from += PAGE;
    };
    box.more = next;
    next();
    // (what of these folders is here already, or on its way: asked once they are seen)
    this.parcels();
  }
  /** A folder's row: into it by its name, all of it by the sign. (whole: the one you are in) */
  folderRow({ name, n, kb, whole = false }, i) {
    return `<li class="fold" data-f="${i}">${whole ? `<span class="w"><b>All of it</b><small>${works(n)}</small></span>` : `<button type="button" data-into="${i}"><span class="sp" aria-hidden="true">${ICON.shelf}</span><span class="w"><b>${esc(name)}</b><small>${works(n)}</small></span></button>`}${n > MOST ? '' : `<button type="button" class="ib state" data-take="${i}" aria-label="Fetch ${whole ? 'all of it' : esc(name)}: ${works(n)}, about ${size(kb)}">${ICON.fetch}</button>`}</li>`;
  }
  /** Taken whole: more than a few only after it was said what that means. A folder on its way is stopped by the same sign. */
  async takeFolder(box, i) {
    const { app } = this;
    const f = i < 0 ? box.here : box.folders[i];
    const { lib } = box;
    const path = i < 0 ? box.path : [...box.path, f.name];
    const li = box.querySelector(`[data-f="${i}"]`);
    const sign = li.querySelector('.state');
    if (sign.querySelector('.ring')) return f.its && app.parcels.stop(f.its);
    const say = (text) => (li.querySelector('small').textContent = text);
    if (f.n > SURE && !li.hasAttribute('data-sure')) {
      li.toggleAttribute('data-sure', true);
      say(`${works(f.n)}, about ${size(f.kb)}`);
      sign.innerHTML = ICON.check;
      sign.setAttribute('aria-label', `Yes, fetch ${works(f.n)}, about ${size(f.kb)}`);
      // (nobody said yes: it is as it was)
      setTimeout(() => li.isConnected && li.hasAttribute('data-sure') && (li.removeAttribute('data-sure'), say(works(f.n)), (sign.innerHTML = ICON.fetch), this.parcels()), 7000);
      return;
    }
    li.removeAttribute('data-sure');
    sign.innerHTML = '<i class="ring" style="--p:1"></i>';
    if (!(await app.parcels.room(f.kb))) return (sign.innerHTML = ICON.fetch), say(`No room for about ${size(f.kb)}`);
    const all = await C.gather(lib, path);
    if (!all) return (sign.innerHTML = ICON.fetch), say('No connection');
    const { added, had } = await app.parcels.take(lib, C.LIBRARIES.find((l) => l.key === lib).name, all, f.name);
    f.its = all.map(({ row }) => C.sourceOf(row));
    say(added ? `${works(added)} on the way${had ? `, ${had} here already` : ''}` : 'All of it is here already');
    // (you have looked elsewhere and come back meanwhile: that list was made before)
    const now = !li.isConnected && this.panelMode === 'catalogue' && this.panelBody.querySelector('.found');
    if (now && now.querySelector('.fold')) return this.lookUp(now);
    this.parcels();
  }
  /** How far they are: every folder in sight, and every text. */
  parcels() {
    if (this.panelMode !== 'catalogue') return;
    const box = this.panelBody.querySelector('.found');
    const { app } = this;
    for (const li of box?.querySelectorAll('[data-f]') || []) {
      const f = +li.dataset.f < 0 ? box.here : box.folders[+li.dataset.f];
      if (!f?.its || li.hasAttribute('data-sure')) continue;
      const s = app.parcels.state(f.its);
      const sign = li.querySelector('.state');
      const small = li.querySelector('small');
      // (all of it was asked for; or only some books in it, by themselves or with another folder they are in, too: those aren't stopped from here)
      const whole = s.here + s.going + s.wrapped >= f.n;
      if (sign) sign.innerHTML = whole && s.going ? `<i class="ring" style="--p:${Math.max(2, Math.round((100 * s.here) / f.n))}" role="progressbar" aria-label="Stop"></i>` : s.here >= f.n ? ICON.book : ICON.fetch;
      small.textContent = `${s.here < f.n && (s.here || whole) ? `${s.here} of ` : ''}${works(f.n)}${s.going && !whole ? `, ${s.going} on the way` : ''}`;
      if (whole && app.parcels.halt && s.wrapped + s.going) small.textContent += app.parcels.halt === 'net' ? ', no connection' : ', no room left';
    }
    for (const b of box?.querySelectorAll('[data-row]') || []) {
      const row = box.rows[+b.dataset.row];
      b.querySelector('.state').innerHTML = this.catState(row);
    }
  }

  /** Somebody is about to open it: its lists are got ready (that takes a second or two). */
  async warmCatalogue() {
    C ||= await import('./catalogue.js');
    C.warm();
    this.leaveCatalogue();
  }
  /** Shut: its lists take room, so they go, unless it is wanted again soon. */
  leaveCatalogue() {
    clearTimeout(this.catLeft);
    this.catLeft = setTimeout(() => this.panelMode !== 'catalogue' && C && C.forget(), 60e3);
  }

  catNone(lost = false) {
    return `<p class="none">${lost ? 'No connection' : 'Nothing found'}</p>`;
  }

  catCount(n) {
    const el = this.panel.querySelector('.find .n');
    if (el) el.textContent = n ? n.toLocaleString('en') : '';
  }

  /** The libraries, and the languages, people, subjects and periods of what was found. */
  catStrips(lib, found = null) {
    const c = this.cat;
    const strips = Object.fromEntries([...this.panelBody.querySelectorAll('.strips .strip')].map((el) => [el.dataset.k, el]));
    if (!strips.lib) return;
    this.catCount(0);
    $('cat-filter').setAttribute('aria-pressed', String(c.wide));
    const chip = (v, on, text) => `<button type="button" data-v="${esc(v)}" aria-pressed="${on}">${esc(text)}</button>`;
    strips.lib.hidden = !c.words.trim() && !lib && !c.who && !c.sub && !c.era;
    if (strips.lib.dataset.now !== `${lib}`) (strips.lib.innerHTML = C.LIBRARIES.map((l) => chip(l.key, l.key === lib, l.name)).join('')), (strips.lib.dataset.now = `${lib}`), strips.lib.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    for (const k in KINDS) if (!c.wide) strips[k].hidden = true;
    if (!found) return;
    const { langs = [], who = [], subs = [], eras = [] } = found;
    const fill = (k, all, name, few = 2) => {
      // (what is chosen stays, first, whatever else was found)
      const its = all.slice(0, MANY[k]).filter((x) => x[0] !== c[k]);
      if (c[k]) its.unshift(all.find((x) => x[0] === c[k]) || [c[k], 0]);
      strips[k].hidden = its.length < few && !c[k];
      strips[k].innerHTML = its.map((x) => chip(x[0], x[0] === c[k], name(x))).join('');
    };
    fill('lang', langs, ([l]) => tongue(l));
    if (!c.wide) return;
    for (const [id, , name] of who) (c.names ||= new Map()).set(id, name);
    fill('who', who, ([id]) => c.names?.get(id) || id);
    fill('sub', subs, ([x]) => C.SUBJECTS[x], 1);
    fill('era', eras, ([x]) => C.ERAS[x], 1);
  }
  unfilter() {
    Object.assign(this.cat, { lang: null, who: null, sub: null, era: null, wide: false });
  }

  catRow(row, box) {
    const i = box.rows.push(row) - 1;
    const about = [row.aka, row.author, tongue(row.lang), row.more && !/^(?:eulogikon|greeklibrary|idealism)$/.test(row.lib) ? `tr. ${row.more}` : row.more, row.volume, row.year, row.no && `no. ${row.no}`, row.raw && 'read by a machine'].filter(Boolean).join(' · ');
    const pic = row.lib === 'archive' ? `<span class="pic"><img src="https://archive.org/services/img/${encodeURIComponent(row.key)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>` : '';
    return `<li><button type="button" data-row="${i}" data-src="${esc(C.sourceOf(row))}">${pic}<span class="w"><b>${esc(row.title)}</b><small>${esc(about)}</small></span><span class="state">${this.catState(row)}</span></button></li>`;
  }

  catState(row) {
    const src = C.sourceOf(row);
    const job = this.cat.jobs.get(src);
    if (job) return `<i class="ring" style="--p:${Math.round(job.p * 100)}" role="progressbar" aria-label="Fetching it"></i>`;
    const has = this.app.metas.find((m) => m.source === src);
    if (has?.wrap) return has.wrap.go && !has.wrap.why ? '<i class="ring" style="--p:3" role="progressbar" aria-label="On its way"></i>' : `<span role="img" aria-label="Wrapped, on the shelf">${ICON.fetch}</span>`;
    return has ? `<span role="img" aria-label="On the shelf">${ICON.book}</span>` : `<span role="img" aria-label="Fetch it">${ICON.fetch}</span>`;
  }

  /** A tap: fetch it, stop fetching it, or go to it. */
  async takeRow(row, el) {
    const src = C.sourceOf(row);
    const { jobs } = this.cat;
    const mark = () => this.panel.querySelectorAll(`[data-src="${CSS.escape(src)}"] .state`).forEach((s) => (s.innerHTML = this.catState(row)));
    const has = this.app.metas.find((m) => m.source === src);
    if (has) {
      this.closePanel();
      return this.app.reader.isOpen ? this.app.openBookById(has.id) : this.app.selectBook(has.id);
    }
    if (jobs.has(src)) return jobs.get(src).stop.abort();
    const job = { p: 0.02, stop: new AbortController() };
    jobs.set(src, job);
    mark();
    let drawn = 0;
    const step = (p) => {
      job.p = Math.max(job.p, p);
      if (performance.now() - drawn < 90) return;
      drawn = performance.now();
      this.panel.querySelectorAll(`[data-src="${CSS.escape(src)}"] .ring`).forEach((r) => r.style.setProperty('--p', Math.round(job.p * 100)));
    };
    try {
      await this.app.fetchBook(row, { step, signal: job.stop.signal });
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.warn('catalogue', src, e);
        this.toast(e.status === 404 ? `Not to be had: ${row.title}` : navigator.onLine === false || !e.status ? 'No connection' : `${row.title}: ${e.status}`, 4200);
      }
    } finally {
      jobs.delete(src);
      mark();
    }
  }
}

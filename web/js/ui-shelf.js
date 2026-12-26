// Adding books, and how they stand: grouped, in which order, on which of your own shelves.
import { ICON, nameIt } from './icons.js';
import { GROUPS, ORDERS } from './arrange.js';
import { $, choose, esc, typing } from './ui-common.js';

export class ShelfUI {
  initShelf() {
    const app = this.app;
    const files = () => (this.toggleAddMenu(false), app.pickFiles());
    const folder = () => (this.toggleAddMenu(false), app.pickFolder());
    const openRead = () => (this.toggleAddMenu(false), app.pickExternalFile());
    $('add-btn').addEventListener('click', () => this.toggleAddMenu());
    $('open-to-read').addEventListener('click', openRead);
    $('add-files').addEventListener('click', files);
    $('add-folder-btn').addEventListener('click', folder);
    $('empty-add').addEventListener('click', files);
    $('empty-folder').addEventListener('click', folder);

    $('sort-btn').addEventListener('click', () => this.toggleArrangePop());
    const menu = (box, list, attr) =>
      box.insertAdjacentHTML('beforeend', list.map((o) => `<button type="button" role="radio" data-${attr}="${o.key}">${ICON.check}<span>${esc(o.label)}</span></button>`).join(''));
    menu($('ap-group'), GROUPS, 'group');
    menu($('ap-order'), ORDERS, 'order');
    $('ap-group').addEventListener('click', (e) => {
      const b = e.target.closest('[data-group]');
      if (!b) return;
      app.setArrangement({ group: b.dataset.group });
      this.syncArrangePop();
    });
    // the order: tap it once more to turn it round
    $('ap-order').addEventListener('click', (e) => {
      const b = e.target.closest('[data-order]');
      if (!b) return;
      app.setArrangement(b.dataset.order === app.sort ? { reverse: !app.reverse } : { order: b.dataset.order, reverse: false });
      this.syncArrangePop();
    });
    $('arrange-pop').addEventListener('keydown', (e) => e.key !== 'Escape' && e.target.matches('input, select') && e.stopPropagation());
  }

  toggleAddMenu(force) {
    if (this.pop('add-menu', force)) this.placePop();
  }

  setSortLabel(label) {
    nameIt($('sort-btn'), `Arrange the shelf: ${label.toLowerCase()}`);
  }

  toggleArrangePop(force) {
    if (this.reading && force !== false) return;
    if (!this.pop('arrange-pop', force)) return;
    this.syncArrangePop();
  }

  syncArrangePop() {
    const app = this.app;
    choose($('ap-group'), 'group', app.group);
    choose($('ap-order'), 'order', app.sort);
    for (const b of $('ap-order').querySelectorAll('[data-order]')) {
      const on = b.dataset.order === app.sort;
      b.querySelector('svg').outerHTML = on && app.sort !== 'manual' ? ICON[app.reverse ? 'up' : 'down'] : ICON.check;
      nameIt(b, on && app.sort !== 'manual' ? `${b.textContent}${app.reverse ? ', reversed' : ''}: tap to turn round` : b.textContent);
    }
    const box = $('ap-shelves');
    box.hidden = app.group !== 'shelves';
    if (!box.hidden) {
      const shelves = app.shelves || [];
      const shelvesHtml = shelves.length
        ? `<ul class="rows" style="margin:0">${shelves
            .map((s, si) => {
              const bookCount = app.metas.filter((m) => m.shelf === s.id).length;
              return `<li class="line" style="gap:0"><button type="button" data-shelf="${esc(s.id)}"><span>${esc(s.name)}</span><span class="n">${bookCount}</span></button><button type="button" class="ib" style="width:40px" data-up="${esc(s.id)}" aria-label="${esc(s.name)}: up" title="Move up"${si ? '' : ' disabled'}>${ICON.up}</button><button type="button" class="ib" style="width:40px" data-down="${esc(s.id)}" aria-label="${esc(s.name)}: down" title="Move down"${si < shelves.length - 1 ? '' : ' disabled'}>${ICON.down}</button></li>`;
            })
            .join('')}</ul>`
        : '';

      box.innerHTML = `${shelvesHtml}<div class="card with"><input id="ap-new-shelf" placeholder="New shelf" aria-label="Name of a new shelf" autocomplete="off" enterkeyhint="done"><button type="button" class="ib" data-add-shelf aria-label="Make the shelf" title="Make the shelf">${ICON.plus}</button></div>`;

      const addShelf = () => {
        const inp = $('ap-new-shelf');
        const name = inp ? inp.value.trim() : '';
        if (!name) return inp && inp.focus();
        app.createShelf(name);
        this.syncArrangePop();
      };
      typing($('ap-new-shelf'), addShelf);

      box.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset;
        if (d.addShelf !== undefined) return addShelf();
        if (d.up || d.down) {
          app.moveShelf(d.up || d.down, d.up ? -1 : 1);
          this.syncArrangePop();
          return;
        }
        if (d.shelf) {
          const s = app.shelves.find((x) => x.id === d.shelf);
          const ri = app.shelf.rows.findIndex((r) => r.shelfId === d.shelf);
          this.closePopovers();
          if (ri >= 0) app.shelf.goToRow(ri);
          this.openShelfPanel(app.shelf.rows[ri] || { shelfId: s.id, label: s.name });
        }
      };
    }
    this.placePop();
  }
}

// Adding books, and how they stand: grouped, in which order, on which of your own shelves and bookcases.
import { ICON, nameIt } from './icons.js';
import { BOOKCASE_FRAMES, BOOKCASE_FRAME_LABELS, GROUPS, ORDERS } from './arrange.js';
import { $, choose, esc, typing } from './ui-common.js';
import { BOARD_TILES, tile } from './ui-pictures.js';

function frameTiles(selected, attr, idValue) {
  return BOOKCASE_FRAMES.map((frame) => {
    const label = BOOKCASE_FRAME_LABELS[frame] || frame;
    const idx = BOARD_TILES.indexOf(frame);
    const bg = tile('boards', idx >= 0 ? idx : 0, BOARD_TILES.length);
    const idAttr = idValue != null ? ` data-bc-id="${esc(idValue)}"` : '';
    return `<button type="button" class="pic" role="radio" ${attr}="${frame}"${idAttr} aria-checked="${frame === selected}" aria-label="${esc(label)}" title="${esc(label)}" style="${bg}"></button>`;
  }).join('');
}

export class ShelfUI {
  initShelf() {
    const app = this.app;
    this.newBookcaseFrame = 'oak';
    this.confirmDeleteBcId = null;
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
    this.confirmDeleteBcId = null;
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
      const bookcases = app.bookcases || [];
      const multiBc = bookcases.length > 1;
      if (this.confirmDeleteBcId && !bookcases.some((b) => b.id === this.confirmDeleteBcId)) {
        this.confirmDeleteBcId = null;
      }

      const groupsHtml = bookcases
        .map((bc, bi) => {
          const bcShelves = app.shelves.filter((s) => s.bookcaseId === bc.id);
          const confirming = this.confirmDeleteBcId === bc.id;
          const shelfCountLabel = `${bcShelves.length} ${bcShelves.length === 1 ? 'shelf' : 'shelves'}`;
          const delControls = multiBc
            ? confirming
              ? `<div class="confirm bc-confirm"><button type="button" class="btn red" data-bc-del="${esc(bc.id)}" aria-label="Remove ${esc(bc.name)}; shelves move to another bookcase" title="Remove bookcase">${ICON.trash}${ICON.check}</button><button type="button" class="btn" data-bc-cancel="${esc(bc.id)}" aria-label="Keep ${esc(bc.name)}" title="Keep it">${ICON.close}</button></div>`
              : `<button type="button" class="ib" style="width:40px" data-bc-ask="${esc(bc.id)}" aria-label="Remove ${esc(bc.name)}; its shelves stay" title="Remove bookcase (shelves stay)">${ICON.trash}</button>`
            : '';

          const shelvesHtml = bcShelves.length
            ? `<ul class="rows" style="margin:0">${bcShelves
                .map((s, si) => {
                  const bookCount = app.metas.filter((m) => m.shelf === s.id).length;
                  const moveSelect = multiBc
                    ? `<select class="bc-move" data-shelf-bc="${esc(s.id)}" aria-label="Bookcase for ${esc(s.name)}" title="Move shelf to bookcase">${bookcases
                        .map((opt) => `<option value="${esc(opt.id)}"${opt.id === bc.id ? ' selected' : ''}>${esc(opt.name)}</option>`)
                        .join('')}</select>`
                    : '';
                  return `<li class="line" style="gap:0"><button type="button" data-shelf="${esc(s.id)}"><span>${esc(s.name)}</span><span class="n">${bookCount}</span></button>${moveSelect}<button type="button" class="ib" style="width:40px" data-up="${esc(s.id)}" aria-label="${esc(s.name)}: up" title="Move up"${si ? '' : ' disabled'}>${ICON.up}</button><button type="button" class="ib" style="width:40px" data-down="${esc(s.id)}" aria-label="${esc(s.name)}: down" title="Move down"${si < bcShelves.length - 1 ? '' : ' disabled'}>${ICON.down}</button></li>`;
                })
                .join('')}</ul>`
            : '';

          return `<div class="bc-group" data-bc="${esc(bc.id)}">
            <div class="bc-head">
              <div class="line" style="gap:2px">
                <input type="text" class="bc-name" data-bc-rename="${esc(bc.id)}" value="${esc(bc.name)}" aria-label="Bookcase name" autocomplete="off" enterkeyhint="done">
                <span class="n" title="${esc(shelfCountLabel)}">${bcShelves.length}</span>
                ${
                  multiBc
                    ? `<button type="button" class="ib" style="width:38px" data-bc-up="${esc(bc.id)}" aria-label="${esc(bc.name)}: move earlier" title="Move earlier"${bi ? '' : ' disabled'}>${ICON.up}</button><button type="button" class="ib" style="width:38px" data-bc-down="${esc(bc.id)}" aria-label="${esc(bc.name)}: move later" title="Move later"${bi < bookcases.length - 1 ? '' : ' disabled'}>${ICON.down}</button>`
                    : ''
                }
                ${delControls}
              </div>
              <div class="swatches bc-frames" role="radiogroup" aria-label="${esc(bc.name)} frame material">${frameTiles(bc.frame, 'data-bc-frame', bc.id)}</div>
            </div>
            ${shelvesHtml}
            <div class="card with bc-add-shelf"><input data-new-shelf-bc="${esc(bc.id)}" placeholder="New shelf" aria-label="Name of a new shelf in ${esc(bc.name)}" autocomplete="off" enterkeyhint="done"><button type="button" class="ib" data-add-shelf-bc="${esc(bc.id)}" aria-label="Add shelf to ${esc(bc.name)}" title="Add shelf">${ICON.plus}</button></div>
          </div>`;
        })
        .join('');

      box.innerHTML = `${groupsHtml}<div class="bc-new"><div class="card with"><input id="ap-new-bc" placeholder="New bookcase" aria-label="Name of a new bookcase" autocomplete="off" enterkeyhint="done"><button type="button" class="ib" data-add-bc aria-label="Make the bookcase" title="Make the bookcase">${ICON.plus}</button></div><div class="swatches bc-frames" id="ap-new-bc-frame" role="radiogroup" aria-label="Frame for new bookcase">${frameTiles(this.newBookcaseFrame, 'data-new-frame', null)}</div></div>`;

      // Bind bookcase renames
      box.querySelectorAll('[data-bc-rename]').forEach((inp) => {
        typing(inp, () => {
          const v = inp.value.trim();
          if (v) app.renameBookcase(inp.dataset.bcRename, v);
          this.syncArrangePop();
        });
        inp.addEventListener('change', () => {
          const v = inp.value.trim();
          if (v) app.renameBookcase(inp.dataset.bcRename, v);
          this.syncArrangePop();
        });
      });

      // Bind new shelf per bookcase
      box.querySelectorAll('[data-new-shelf-bc]').forEach((inp) => {
        const bcId = inp.dataset.newShelfBc;
        const addShelf = () => {
          const name = inp.value.trim();
          if (!name) return inp.focus();
          app.createShelf(name, bcId);
          this.syncArrangePop();
        };
        typing(inp, addShelf);
      });

      // Bind new bookcase input
      const addBc = () => {
        const f = $('ap-new-bc');
        const name = f.value.trim();
        if (!name) return f.focus();
        app.createBookcase(name, this.newBookcaseFrame);
        this.syncArrangePop();
      };
      typing($('ap-new-bc'), addBc);

      // Bind move shelf between bookcases
      box.querySelectorAll('[data-shelf-bc]').forEach((sel) => {
        sel.addEventListener('change', () => {
          app.moveShelfToBookcase(sel.dataset.shelfBc, sel.value);
          this.syncArrangePop();
        });
      });

      // Delegated button clicks inside #ap-shelves
      box.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset;
        if (d.addBc !== undefined) return addBc();
        if (d.newFrame) {
          this.newBookcaseFrame = d.newFrame;
          choose($('ap-new-bc-frame'), 'new-frame', this.newBookcaseFrame);
          return;
        }
        if (d.bcFrame && d.bcId) {
          app.setBookcaseFrame(d.bcId, d.bcFrame);
          this.syncArrangePop();
          return;
        }
        if (d.bcUp || d.bcDown) {
          app.moveBookcase(d.bcUp || d.bcDown, d.bcUp ? -1 : 1);
          this.syncArrangePop();
          return;
        }
        if (d.bcAsk) {
          this.confirmDeleteBcId = d.bcAsk;
          this.syncArrangePop();
          return;
        }
        if (d.bcCancel) {
          this.confirmDeleteBcId = null;
          this.syncArrangePop();
          return;
        }
        if (d.bcDel) {
          this.confirmDeleteBcId = null;
          app.deleteBookcase(d.bcDel);
          this.syncArrangePop();
          return;
        }
        if (d.addShelfBc) {
          const inp = box.querySelector(`[data-new-shelf-bc="${CSS.escape(d.addShelfBc)}"]`);
          const name = inp ? inp.value.trim() : '';
          if (!name) return inp && inp.focus();
          app.createShelf(name, d.addShelfBc);
          this.syncArrangePop();
          return;
        }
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

// Custom frameless top-bar controller for Tauri desktop builds.
// Keeps window controls (minimize, maximize/restore, close) and the empty top-bar drag strip active
// only inside Tauri desktop, while staying completely hidden in regular web browsers.

import { setIcon } from './icons.js';

export class WindowFrame {
  constructor({
    win = globalThis.window?.__TAURI__?.window?.getCurrentWindow?.(),
    doc = globalThis.document,
    winObj = globalThis.window,
  } = {}) {
    this.win = win || null;
    this.doc = doc;
    this.winObj = winObj;
    this.active = false;
    if (!this.win) return;
    this.mount();
  }

  mount() {
    this.active = true;
    this.doc.body.dataset.customFrame = 'true';

    const byId = (id) => this.doc.getElementById(id);
    this.minBtn = byId('win-min');
    this.maxBtn = byId('win-max');
    this.closeBtn = byId('win-close');
    this.dragEl = byId('win-drag');

    if (this.minBtn) {
      this.minBtn.addEventListener('click', () => {
        Promise.resolve(this.win.minimize()).catch(() => {});
      });
    }
    if (this.maxBtn) {
      this.maxBtn.addEventListener('click', () => {
        Promise.resolve(this.win.toggleMaximize())
          .then(() => this.syncMaximized())
          .catch(() => {});
      });
    }
    if (this.closeBtn) {
      this.closeBtn.addEventListener('click', () => {
        Promise.resolve(this.win.close()).catch(() => {});
      });
    }
    if (this.dragEl) {
      this.dragEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.detail === 2) {
          Promise.resolve(this.win.toggleMaximize())
            .then(() => this.syncMaximized())
            .catch(() => {});
        } else {
          Promise.resolve(this.win.startDragging()).catch(() => {});
        }
      });
    }

    this._maxed = null;
    this._resizeT = 0;
    this._onResize = () => {
      clearTimeout(this._resizeT);
      this._resizeT = setTimeout(() => this.syncMaximized(), 120);
    };
    this.winObj.addEventListener('resize', this._onResize);
    this.syncMaximized();
  }

  async syncMaximized() {
    if (!this.active || !this.maxBtn || typeof this.win.isMaximized !== 'function') return false;
    try {
      const maxed = !!(await this.win.isMaximized());
      if (maxed !== this._maxed) {
        this._maxed = maxed;
        setIcon(this.maxBtn, maxed ? 'winRestore' : 'winMax', maxed ? 'Restore' : 'Maximize');
        this.doc.body.dataset.maximized = maxed ? 'true' : 'false';
      }
      return maxed;
    } catch {
      return false;
    }
  }
}

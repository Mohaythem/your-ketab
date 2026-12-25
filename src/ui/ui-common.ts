// Shared DOM helpers, popover placement, toast notifications, and unified #panel coordination.
import { ICON, type IconName } from './icons';

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

export function $maybe<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export const esc = (s: unknown): string =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

export const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

/** A slider's track fills up to its value. */
export function fill(r: HTMLInputElement): void {
  const min = Number(r.min) || 0;
  const max = Number(r.max) || 100;
  const val = Number(r.value) || 0;
  r.style.setProperty('--v', ((val - min) / (max - min || 1)).toFixed(4));
}

export interface SliderOpts {
  k: string;
  min: number;
  max: number;
  step: number;
  value: number;
  name: string;
  from?: IconName | string;
  to?: IconName | string;
  cls?: string;
  style?: string;
}

export function slider({
  k,
  min,
  max,
  step,
  value,
  name,
  from = '',
  to = '',
  cls = '',
  style = '',
}: SliderOpts): string {
  const fromHtml = from && from in ICON ? ICON[from as IconName] : from;
  const toHtml = to && to in ICON ? ICON[to as IconName] : to;
  const v = ((value - min) / (max - min || 1)).toFixed(4);
  return `<div class="sl">${fromHtml}<span class="tk ${cls}"><input type="range" data-k="${esc(k)}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(name)}" title="${esc(name)}" style="--v:${v};${style}"></span>${toHtml}</div>`;
}

export function choose(
  box: ParentNode,
  attr: string,
  key: string,
  state = 'aria-checked',
): void {
  box.querySelectorAll<HTMLElement>(`[data-${attr}]`).forEach((b) => {
    b.setAttribute(state, String(b.dataset[attr] === String(key)));
  });
}

export function typing(fieldEl: HTMLInputElement, enter: () => void = () => fieldEl.blur()): void {
  fieldEl.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') enter();
    if (e.key === 'Escape') fieldEl.blur();
  });
}

export const searchField = (id: string, name: string, value = ''): string =>
  `<label class="find">${ICON.loupe}<input type="search" id="${esc(id)}" value="${esc(value)}" aria-label="${esc(name)}" placeholder="" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><span class="n" aria-live="polite"></span></label>`;

/** Position a `.pop` element anchored below a top-bar button or above a tray button. */
export function placePop(popEl: HTMLElement, anchorEl: HTMLElement | null): void {
  if (!anchorEl) return;
  const b = anchorEl.getBoundingClientRect();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const w = popEl.offsetWidth;
  const top = b.top < H / 2;
  const x = !top
    ? b.left + b.width / 2 - w / 2
    : b.left < W / 2
      ? b.left - 4
      : b.right - w + 4;
  popEl.style.left = `${Math.round(clamp(x, 10, Math.max(10, W - w - 10)))}px`;
  popEl.style.top = top ? `${Math.round(b.bottom + 9)}px` : 'auto';
  const tray = $maybe('tray');
  const trayTop = tray && !tray.hidden ? tray.getBoundingClientRect().top : H - 72;
  popEl.style.bottom = top
    ? 'auto'
    : `${Math.round(H - trayTop + (popEl.id === 'ink-pop' ? 26 : 10))}px`;
  popEl.style.setProperty('--from', top ? '-8px' : '8px');
}

// ------------------------------------------------------------------ shared toast
let toastTimer: number | null = null;

export function showToast(
  msg: string,
  variant: 'info' | 'error' = 'info',
  ms = 2600,
  progress: number | null = null,
): void {
  const t = $maybe('toast');
  if (!t) return;
  const span = t.querySelector('span');
  if (span) span.textContent = msg;
  t.classList.toggle('error', variant === 'error');
  t.style.setProperty('--p', progress == null ? '0' : clamp(progress, 0, 1).toFixed(3));
  t.classList.add('on');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    t.classList.remove('on');
    toastTimer = null;
  }, ms);
}

// ------------------------------------------------------------------ shared popover + panel coordinator
export type PanelMode = 'index' | 'book' | 'details' | 'type' | 'settings' | null;

type PopCloseFn = () => void;
const popClosers = new Map<string, PopCloseFn>();

export function registerPopover(id: string, closeFn: PopCloseFn): void {
  popClosers.set(id, closeFn);
}

export function closeOtherPopovers(exceptId?: string): void {
  for (const [id, fn] of popClosers.entries()) {
    if (id !== exceptId) fn();
  }
}

export function closeAllPopovers(): boolean {
  let closed = false;
  for (const [id, fn] of popClosers.entries()) {
    const el = $maybe(id);
    if (el && !el.hidden) {
      fn();
      closed = true;
    }
  }
  return closed;
}

let activePanelMode: PanelMode = null;

export function getPanelMode(): PanelMode {
  return activePanelMode;
}

export function openSlidePanel(
  mode: Exclude<PanelMode, null>,
  name: string,
  html: string,
  tools = '',
): HTMLElement {
  closeAllPopovers();
  activePanelMode = mode;
  const panel = $('panel');
  const panelName = $('panel-name');
  const panelTools = $('panel-tools');
  const panelBody = $('panel-body');

  panel.dataset.side = mode === 'index' || mode === 'book' ? 'left' : 'right';
  panel.setAttribute('aria-label', name || 'About this book');
  panel.toggleAttribute('data-bare', !name && !tools);
  panelName.hidden = tools.includes('class="find"');
  panelName.textContent = name;
  panelTools.innerHTML = tools;
  panelBody.innerHTML = html;
  panel.hidden = false;
  panelBody.scrollTop = 0;
  panel.removeAttribute('data-scrolled');

  syncPanelPressedButtons(mode);
  return panelBody;
}

export function closeSlidePanel(): boolean {
  if (!activePanelMode) return false;
  const panel = $('panel');
  if (panel.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  panel.hidden = true;
  activePanelMode = null;
  syncPanelPressedButtons(null);
  return true;
}

function syncPanelPressedButtons(mode: PanelMode): void {
  const map: Array<[string, boolean]> = [
    ['now-btn', mode === 'index' || mode === 'book'],
    ['details-btn', mode === 'details'],
    ['type-btn', mode === 'type'],
    ['settings-btn', mode === 'settings'],
  ];
  for (const [id, pressed] of map) {
    $maybe(id)?.setAttribute('aria-pressed', String(pressed));
  }
}

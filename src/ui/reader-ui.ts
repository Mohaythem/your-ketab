import type { Book } from '../bridge';

export interface ReaderUIHandlers {
  onClose: () => void;
  onPrevSpread: () => void;
  onNextSpread: () => void;
  onGoToPage: (page: number) => void;
  onZoomChange: (zoom: number) => void;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

export class ReaderUI {
  private readonly handlers: ReaderUIHandlers;

  private readonly root: HTMLElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly titleEl: HTMLElement;
  private readonly authorEl: HTMLElement;
  private readonly zoomOutBtn: HTMLButtonElement;
  private readonly zoomResetBtn: HTMLButtonElement;
  private readonly zoomInBtn: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly scrubber: HTMLInputElement;
  private readonly pageLabel: HTMLElement;
  private readonly jumpForm: HTMLFormElement;
  private readonly pageInput: HTMLInputElement;

  private visible = false;
  private currentZoom = 1.0;
  private pageCount = 1;
  private lastRequestedPage = 1;

  constructor(handlers: ReaderUIHandlers) {
    this.handlers = handlers;

    this.root = getEl<HTMLElement>('reader-hud');
    this.backBtn = getEl<HTMLButtonElement>('reader-back-btn');
    this.titleEl = getEl<HTMLElement>('reader-title');
    this.authorEl = getEl<HTMLElement>('reader-author');
    this.zoomOutBtn = getEl<HTMLButtonElement>('reader-zoom-out');
    this.zoomResetBtn = getEl<HTMLButtonElement>('reader-zoom-reset');
    this.zoomInBtn = getEl<HTMLButtonElement>('reader-zoom-in');
    this.prevBtn = getEl<HTMLButtonElement>('reader-prev-btn');
    this.nextBtn = getEl<HTMLButtonElement>('reader-next-btn');
    this.scrubber = getEl<HTMLInputElement>('reader-scrubber');
    this.pageLabel = getEl<HTMLElement>('reader-page-label');
    this.jumpForm = getEl<HTMLFormElement>('reader-jump-form');
    this.pageInput = getEl<HTMLInputElement>('reader-page-input');

    this.bindEvents();
  }

  private bindEvents(): void {
    this.backBtn.addEventListener('click', () => this.handlers.onClose());
    this.prevBtn.addEventListener('click', () => this.handlers.onPrevSpread());
    this.nextBtn.addEventListener('click', () => this.handlers.onNextSpread());

    this.zoomOutBtn.addEventListener('click', () => this.stepZoom(-ZOOM_STEP));
    this.zoomInBtn.addEventListener('click', () => this.stepZoom(ZOOM_STEP));
    this.zoomResetBtn.addEventListener('click', () => this.applyZoom(1.0));

    const handleScrub = () => {
      const target = Math.max(1, Math.min(this.pageCount, Number(this.scrubber.value) || 1));
      if (target !== this.lastRequestedPage) {
        this.lastRequestedPage = target;
        this.handlers.onGoToPage(target);
      }
    };

    this.scrubber.addEventListener('input', handleScrub);
    this.scrubber.addEventListener('change', handleScrub);

    this.jumpForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitPageInput();
    });

    this.pageInput.addEventListener('change', () => {
      this.submitPageInput();
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !this.visible) return;

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (isTextInput && target instanceof HTMLElement) {
          target.blur();
        }
        this.handlers.onClose();
        return;
      }

      if (isTextInput) return;

      switch (e.key) {
        case 'ArrowRight':
        case ' ':
        case 'PageDown':
          e.preventDefault();
          this.handlers.onNextSpread();
          break;
        case 'ArrowLeft':
        case 'PageUp':
          e.preventDefault();
          this.handlers.onPrevSpread();
          break;
        case '+':
        case '=':
          e.preventDefault();
          this.stepZoom(ZOOM_STEP);
          break;
        case '-':
        case '_':
          e.preventDefault();
          this.stepZoom(-ZOOM_STEP);
          break;
        case '0':
          e.preventDefault();
          this.applyZoom(1.0);
          break;
      }
    });
  }

  private submitPageInput(): void {
    const parsed = Number.parseInt(this.pageInput.value, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(1, Math.min(this.pageCount, parsed));
    this.pageInput.value = String(clamped);
    this.pageInput.blur();
    this.lastRequestedPage = clamped;
    this.handlers.onGoToPage(clamped);
  }

  private stepZoom(delta: number): void {
    const next = Math.round((this.currentZoom + delta) * 100) / 100;
    this.applyZoom(next);
  }

  private applyZoom(zoom: number): void {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.setZoom(clamped);
    this.handlers.onZoomChange(clamped);
  }

  show(book: Book): void {
    this.visible = true;
    this.titleEl.textContent = book.title;
    this.authorEl.textContent = book.author || '';
    this.authorEl.classList.toggle('hidden', !book.author);

    const startPage = Math.max(1, Math.min(book.pageCount, book.currentPage || 1));
    const rightPage = startPage + 1 <= book.pageCount ? startPage + 1 : null;
    this.setSpread(startPage, rightPage, book.pageCount);
    this.setZoom(1.0);

    this.root.classList.remove('hidden');
    this.root.setAttribute('aria-hidden', 'false');
  }

  hide(): void {
    this.visible = false;
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
  }

  isVisible(): boolean {
    return this.visible;
  }

  setSpread(leftPage: number, rightPage: number | null, pageCount: number): void {
    this.pageCount = Math.max(1, pageCount);
    this.lastRequestedPage = leftPage;

    this.scrubber.min = '1';
    this.scrubber.max = String(this.pageCount);
    this.scrubber.value = String(leftPage);

    this.pageInput.min = '1';
    this.pageInput.max = String(this.pageCount);
    if (document.activeElement !== this.pageInput) {
      this.pageInput.value = String(leftPage);
    }

    this.pageLabel.textContent = rightPage
      ? `Pages ${leftPage}–${rightPage} of ${this.pageCount}`
      : `Page ${leftPage} of ${this.pageCount}`;

    this.prevBtn.disabled = leftPage <= 1;
    this.nextBtn.disabled = rightPage === null || rightPage >= this.pageCount;
  }

  setZoom(zoom: number): void {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.currentZoom = clamped;
    this.zoomResetBtn.textContent = `${Math.round(clamped * 100)}%`;
    this.zoomOutBtn.disabled = clamped <= MIN_ZOOM + 0.01;
    this.zoomInBtn.disabled = clamped >= MAX_ZOOM - 0.01;
  }
}

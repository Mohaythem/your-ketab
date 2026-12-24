import {
  DEFAULT_ATMOSPHERE,
  LIGHT_PRESETS,
  PAPER_PRESETS,
  type AtmosphereSettings,
  type LightModeId,
  type PaperPresetId,
} from '../scene/paper-presets';

export interface CandleTimerState {
  active: boolean;
  remainingSec: number;
  totalSec: number;
  pagesRead: number;
  finished: boolean;
}

export interface AtmosphereUIHandlers {
  onChange: (settings: AtmosphereSettings) => void;
  onStartCandleTimer: (minutes: number) => void;
  onStopCandleTimer: () => void;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element #${id}`);
  return el as T;
}

function formatSeconds(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class AtmosphereUI {
  private readonly handlers: AtmosphereUIHandlers;

  private readonly popover: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly shelfTrigger: HTMLButtonElement;
  private readonly readerTrigger: HTMLButtonElement;
  private readonly lightGrid: HTMLElement;
  private readonly candleSection: HTMLElement;
  private readonly candleReadout: HTMLElement;
  private readonly candleToggleBtn: HTMLButtonElement;
  private readonly candleDurationBtns: HTMLButtonElement[];
  private readonly paperGrid: HTMLElement;
  private readonly agingSlider: HTMLInputElement;
  private readonly agingValue: HTMLElement;
  private readonly shineSlider: HTMLInputElement;
  private readonly shineValue: HTMLElement;
  private readonly darkPagesToggle: HTMLButtonElement;

  private readonly candlePill: HTMLButtonElement;
  private readonly candlePillTime: HTMLElement;
  private readonly candlePillPages: HTMLElement;

  private open = false;
  private settings: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE };
  private selectedCandleMinutes = 25;
  private candleState: CandleTimerState = {
    active: false,
    remainingSec: 0,
    totalSec: 0,
    pagesRead: 0,
    finished: false,
  };

  private readonly lightButtons = new Map<LightModeId, HTMLButtonElement>();
  private readonly paperButtons = new Map<PaperPresetId, HTMLButtonElement>();

  constructor(handlers: AtmosphereUIHandlers) {
    this.handlers = handlers;

    this.popover = getEl<HTMLElement>('atmosphere-popover');
    this.closeBtn = getEl<HTMLButtonElement>('atmosphere-close');
    this.shelfTrigger = getEl<HTMLButtonElement>('btn-shelf-atmosphere');
    this.readerTrigger = getEl<HTMLButtonElement>('btn-reader-atmosphere');
    this.lightGrid = getEl<HTMLElement>('light-mode-grid');
    this.candleSection = getEl<HTMLElement>('candle-timer-section');
    this.candleReadout = getEl<HTMLElement>('candle-status-readout');
    this.candleToggleBtn = getEl<HTMLButtonElement>('candle-toggle-btn');
    this.candleDurationBtns = Array.from(
      this.candleSection.querySelectorAll<HTMLButtonElement>('[data-candle-mins]'),
    );
    this.paperGrid = getEl<HTMLElement>('paper-stock-grid');
    this.agingSlider = getEl<HTMLInputElement>('slider-aging');
    this.agingValue = getEl<HTMLElement>('value-aging');
    this.shineSlider = getEl<HTMLInputElement>('slider-shine');
    this.shineValue = getEl<HTMLElement>('value-shine');
    this.darkPagesToggle = getEl<HTMLButtonElement>('toggle-dark-pages');

    this.candlePill = getEl<HTMLButtonElement>('reader-candle-pill');
    this.candlePillTime = getEl<HTMLElement>('reader-candle-time');
    this.candlePillPages = getEl<HTMLElement>('reader-candle-pages');

    this.buildPresetButtons();
    this.bindEvents();
    this.syncUI();
  }

  private buildPresetButtons(): void {
    this.lightGrid.innerHTML = '';
    for (const preset of Object.values(LIGHT_PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'light-btn';
      btn.dataset.lightMode = preset.id;

      const swatch = document.createElement('span');
      swatch.className = 'light-swatch';
      swatch.style.background = preset.keyColor;

      const label = document.createElement('span');
      label.textContent = preset.label;

      btn.appendChild(swatch);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        this.updateSettings({ lightMode: preset.id });
      });

      this.lightGrid.appendChild(btn);
      this.lightButtons.set(preset.id, btn);
    }

    this.paperGrid.innerHTML = '';
    for (const preset of Object.values(PAPER_PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'paper-btn';
      btn.dataset.paperPreset = preset.id;
      btn.title = preset.description;

      const swatch = document.createElement('span');
      swatch.className = 'paper-swatch';
      swatch.style.background = preset.tint;

      const label = document.createElement('span');
      label.textContent = preset.label;

      btn.appendChild(swatch);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        this.updateSettings({
          paper: preset.id,
          shineThrough: preset.defaultShineThrough,
        });
      });

      this.paperGrid.appendChild(btn);
      this.paperButtons.set(preset.id, btn);
    }
  }

  private bindEvents(): void {
    this.shelfTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.readerTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.candlePill.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setOpen(true);
    });

    this.closeBtn.addEventListener('click', () => this.setOpen(false));

    for (const btn of this.candleDurationBtns) {
      btn.addEventListener('click', () => {
        const mins = Number(btn.dataset.candleMins) || 25;
        this.selectedCandleMinutes = mins;
        for (const other of this.candleDurationBtns) {
          other.classList.toggle('active', other === btn);
        }
        if (this.candleState.active) {
          this.handlers.onStartCandleTimer(mins);
        }
      });
    }

    this.candleToggleBtn.addEventListener('click', () => {
      if (this.candleState.active) {
        this.handlers.onStopCandleTimer();
      } else {
        this.handlers.onStartCandleTimer(this.selectedCandleMinutes);
      }
    });

    this.agingSlider.addEventListener('input', () => {
      const aging = Math.max(0, Math.min(1, Number(this.agingSlider.value) / 100));
      this.updateSettings({ aging });
    });

    this.shineSlider.addEventListener('input', () => {
      const shineThrough = Math.max(0, Math.min(1, Number(this.shineSlider.value) / 100));
      this.updateSettings({ shineThrough });
    });

    this.darkPagesToggle.addEventListener('click', () => {
      this.updateSettings({ darkPages: !this.settings.darkPages });
    });

    // Close on outside click
    window.addEventListener('pointerdown', (e) => {
      if (!this.open) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (
        this.popover.contains(target) ||
        this.shelfTrigger.contains(target) ||
        this.readerTrigger.contains(target) ||
        this.candlePill.contains(target)
      ) {
        return;
      }
      this.setOpen(false);
    });

    // Capture Escape first so closing the popover does not exit Reader or Inspector
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.open) {
          e.preventDefault();
          this.setOpen(false);
        }
      },
      true,
    );
  }

  private updateSettings(patch: Partial<AtmosphereSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.syncUI();
    this.handlers.onChange({ ...this.settings });
  }

  private syncUI(): void {
    for (const [id, btn] of this.lightButtons.entries()) {
      btn.classList.toggle('active', id === this.settings.lightMode);
    }

    for (const [id, btn] of this.paperButtons.entries()) {
      btn.classList.toggle('active', id === this.settings.paper);
    }

    this.candleSection.classList.toggle('hidden', this.settings.lightMode !== 'candle');

    const agingPct = Math.round(this.settings.aging * 100);
    this.agingSlider.value = String(agingPct);
    this.agingValue.textContent = `${agingPct}%`;

    const shinePct = Math.round(this.settings.shineThrough * 100);
    this.shineSlider.value = String(shinePct);
    this.shineValue.textContent = `${shinePct}%`;

    this.darkPagesToggle.setAttribute('aria-checked', this.settings.darkPages ? 'true' : 'false');
    this.syncCandleUI();
  }

  private syncCandleUI(): void {
    const { active, remainingSec, pagesRead } = this.candleState;
    if (active) {
      const formatted = formatSeconds(remainingSec);
      this.candleReadout.textContent = `${formatted} · ${pagesRead}p read`;
      this.candleToggleBtn.textContent = 'Extinguish';
      this.candleToggleBtn.classList.remove('btn-primary');
      this.candleToggleBtn.classList.add('btn-danger');

      this.candlePill.classList.remove('hidden');
      this.candlePillTime.textContent = formatted;
      this.candlePillPages.textContent = `${pagesRead}p`;
    } else {
      this.candleReadout.textContent =
        pagesRead > 0 ? `Finished · ${pagesRead}p read` : 'Ready';
      this.candleToggleBtn.textContent = 'Light Candle';
      this.candleToggleBtn.classList.add('btn-primary');
      this.candleToggleBtn.classList.remove('btn-danger');

      this.candlePill.classList.add('hidden');
    }
  }

  setSettings(settings: AtmosphereSettings): void {
    this.settings = { ...settings };
    this.syncUI();
  }

  setCandleState(state: CandleTimerState): void {
    this.candleState = { ...state };
    this.syncCandleUI();
  }

  isOpen(): boolean {
    return this.open;
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.popover.classList.toggle('hidden', !open);
    this.popover.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.shelfTrigger.classList.toggle('active', open);
    this.shelfTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.readerTrigger.classList.toggle('active', open);
    this.readerTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
}

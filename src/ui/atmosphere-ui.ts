import {
  BOARD_STYLES,
  DEFAULT_ATMOSPHERE,
  LIGHT_PRESETS,
  WALL_PRESETS,
  WALL_PRESET_ORDER,
  type AtmosphereSettings,
  type BoardStyleId,
  type LightModeId,
  type LightSide,
  type WallPresetId,
} from '../scene/paper-presets';
import { ICON, nameIt } from './icons';
import { BOARD_TILES, LIGHT_TILES, tile } from './ui-pictures';
import {
  $,
  choose,
  closeOtherPopovers,
  fill,
  placePop,
  registerPopover,
  slider,
} from './ui-common';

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
  onAddCandleMinutes?: (extraMinutes: number) => void;
}

const MINUTES = [10, 15, 25, 45] as const;

const BRIGHT_LABELS: Record<LightModeId, string> = {
  candle: 'Brightness',
  oil: 'Wick',
  desk: 'Dimmer',
  fire: 'Fire',
  sun: 'Sun',
  rain: 'Daylight',
};

const LIVELY_LABELS: Record<LightModeId, string> = {
  candle: 'Flicker',
  oil: 'Flicker',
  desk: 'Flicker',
  fire: 'Flames',
  sun: 'Breeze',
  rain: 'Rain',
};

const WARMTH_TRACK =
  'linear-gradient(90deg,#cfe4ff 0%,#fff9ef 48%,#ffc97c 78%,#ff9142 100%)';

function formatSeconds(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class AtmosphereUI {
  private readonly handlers: AtmosphereUIHandlers;

  private readonly lightBtn: HTMLButtonElement;
  private readonly lightTime: HTMLElement;
  private readonly popover: HTMLElement;
  private readonly lightsGrid: HTMLElement;
  private readonly moreBox: HTMLElement;
  private readonly dayBox: HTMLElement;
  private readonly darkBtn: HTMLButtonElement;
  private readonly wallBox: HTMLElement;
  private readonly boardBox: HTMLElement;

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

  constructor(handlers: AtmosphereUIHandlers) {
    this.handlers = handlers;

    this.lightBtn = $<HTMLButtonElement>('light-btn');
    this.lightTime = $<HTMLElement>('light-time');
    this.popover = $<HTMLElement>('light-pop');
    this.lightsGrid = $<HTMLElement>('lp-lights');
    this.moreBox = $<HTMLElement>('lp-more');
    this.dayBox = $<HTMLElement>('lp-day');
    this.darkBtn = $<HTMLButtonElement>('lp-dark');
    this.wallBox = $<HTMLElement>('lp-wall');
    this.boardBox = $<HTMLElement>('lp-board');

    registerPopover('light-pop', () => this.setOpen(false));
    this.buildStaticControls();
    this.bindEvents();
    this.syncUI();
  }

  private buildStaticControls(): void {
    this.lightsGrid.innerHTML = LIGHT_TILES.map((id, k) => {
      const preset = LIGHT_PRESETS[id];
      return `<button type="button" class="pic" data-light="${id}" aria-pressed="false" aria-label="${preset.label}" title="${preset.label}" style="${tile('lights', k, LIGHT_TILES.length)}"></button>`;
    }).join('');

    this.wallBox.innerHTML = WALL_PRESET_ORDER.map((id) => {
      const w = WALL_PRESETS[id];
      return `<button type="button" class="dot" role="radio" data-wall="${w.id}" aria-checked="false" aria-label="${w.label}" title="${w.label}" style="background:${w.bg}"></button>`;
    }).join('');

    this.boardBox.innerHTML = BOARD_TILES.map((id, i) => {
      const style = BOARD_STYLES[id];
      return `<button type="button" class="pic" role="radio" data-board="${id}" aria-checked="false" aria-label="${style.label}" title="${style.label}" style="${tile('boards', i, BOARD_TILES.length)}"></button>`;
    }).join('');
  }

  private bindEvents(): void {
    this.lightBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.lightsGrid.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-light]');
      if (!btn || !btn.dataset.light) return;
      const id = btn.dataset.light as LightModeId;
      const preset = LIGHT_PRESETS[id];
      if (!preset) return;

      if (this.settings.lightMode === id && id !== 'sun') {
        // Clicking the active non-sun light returns to Sunny Window daylight
        if (this.candleState.active) {
          this.handlers.onStopCandleTimer();
        }
        const sunDefaults = LIGHT_PRESETS.sun.defaultTuning;
        this.updateSettings({
          lightMode: 'sun',
          brightness: sunDefaults.brightness,
          warmth: sunDefaults.warmth,
          liveliness: sunDefaults.liveliness,
          side: sunDefaults.side,
        });
        return;
      }

      const defs = preset.defaultTuning;
      this.updateSettings({
        lightMode: id,
        brightness: defs.brightness,
        warmth: defs.warmth,
        liveliness: defs.liveliness,
        side: defs.side,
      });

      if (id === 'candle') {
        if (!this.candleState.active) {
          this.handlers.onStartCandleTimer(this.selectedCandleMinutes);
        }
      } else if (this.candleState.active) {
        this.handlers.onStopCandleTimer();
      }
    });

    this.moreBox.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn) return;

      if (btn.dataset.side) {
        const side = (Number.parseInt(btn.dataset.side, 10) < 0 ? -1 : 1) as LightSide;
        this.updateSettings({ side });
        return;
      }

      if (btn.dataset.min) {
        const mins = Number.parseInt(btn.dataset.min, 10) || 25;
        this.selectedCandleMinutes = mins;
        this.handlers.onStartCandleTimer(mins);
        this.renderMoreRows();
        return;
      }

      if (btn.dataset.more) {
        const extra = Number.parseInt(btn.dataset.more, 10) || 5;
        if (this.handlers.onAddCandleMinutes) {
          this.handlers.onAddCandleMinutes(extra);
        } else {
          const nextMins = Math.max(
            extra,
            Math.ceil(this.candleState.remainingSec / 60) + extra,
          );
          this.handlers.onStartCandleTimer(nextMins);
        }
        return;
      }

      if (btn.dataset.candleToggle !== undefined) {
        if (this.candleState.active) {
          this.handlers.onStopCandleTimer();
        } else {
          this.handlers.onStartCandleTimer(this.selectedCandleMinutes);
        }
      }
    });

    this.moreBox.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      const k = input.dataset.k;
      if (!k) return;
      fill(input);
      const val = Number.parseFloat(input.value);
      if (!Number.isFinite(val)) return;
      if (k === 'brightness') {
        this.updateSettings({ brightness: val }, false);
      } else if (k === 'warmth') {
        this.updateSettings({ warmth: val }, false);
      } else if (k === 'liveliness') {
        this.updateSettings({ liveliness: val }, false);
      }
    });

    this.dayBox.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.dataset.k !== 'daylight') return;
      fill(input);
      const daylight = Number.parseFloat(input.value);
      if (Number.isFinite(daylight)) {
        this.updateSettings({ daylight }, false);
      }
    });

    this.darkBtn.addEventListener('click', () => {
      this.updateSettings({ darkPages: !this.settings.darkPages });
    });

    this.wallBox.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-wall]');
      if (!btn || !btn.dataset.wall) return;
      this.updateSettings({ wallPreset: btn.dataset.wall as WallPresetId });
    });

    this.boardBox.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-board]');
      if (!btn || !btn.dataset.board) return;
      this.updateSettings({ boardStyle: btn.dataset.board as BoardStyleId });
    });

    this.popover.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });

    window.addEventListener('pointerdown', (e) => {
      if (!this.open) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (this.popover.contains(target) || this.lightBtn.contains(target)) return;
      this.setOpen(false);
    });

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

    window.addEventListener('resize', () => {
      if (this.open) placePop(this.popover, this.lightBtn);
    });
  }

  private applyBodyTheme(): void {
    const body = document.body;
    const wall = WALL_PRESETS[this.settings.wallPreset] ?? WALL_PRESETS.plaster;
    const light = LIGHT_PRESETS[this.settings.lightMode] ?? LIGHT_PRESETS.sun;
    const isNightLight = !light.isDaylight || this.settings.lightMode === 'rain';

    body.dataset.theme = wall.theme;

    const bg = isNightLight ? light.roomBg : wall.bg;
    const fg = isNightLight ? '#f3e8d3' : wall.fg;

    body.style.setProperty('--bg', bg);
    body.style.setProperty('--fg', fg);

    if (isNightLight) {
      body.dataset.night = '';
    } else {
      delete body.dataset.night;
    }

    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = bg;
  }

  private updateSettings(patch: Partial<AtmosphereSettings>, rerenderSliders = true): void {
    this.settings = { ...this.settings, ...patch };
    this.syncUI(rerenderSliders);
    this.handlers.onChange({ ...this.settings });
  }

  private renderMoreRows(): void {
    const id = this.settings.lightMode;
    const preset = LIGHT_PRESETS[id];
    const seg = (attrs: string) => `<button type="button" role="radio" ${attrs}</button>`;

    const rows: string[] = [
      slider({
        k: 'brightness',
        min: 0.4,
        max: 1.5,
        step: 0.05,
        value: this.settings.brightness,
        name: BRIGHT_LABELS[id],
        from: 'dim',
        to: 'bright',
      }),
      slider({
        k: 'warmth',
        min: 0,
        max: 1,
        step: 0.02,
        value: this.settings.warmth,
        name: 'Warmth',
        from: '<svg></svg>',
        to: '<svg></svg>',
        style: `--tr:${WARMTH_TRACK}`,
      }),
    ];

    if (preset.supportsLiveliness) {
      rows.push(
        slider({
          k: 'liveliness',
          min: 0,
          max: 1.5,
          step: 0.05,
          value: this.settings.liveliness,
          name: LIVELY_LABELS[id],
          from: 'calm',
          to: 'lively',
        }),
      );
    }

    if (id === 'candle') {
      const segBtns = MINUTES.map((m) =>
        seg(
          `data-min="${m}" aria-checked="${m === this.selectedCandleMinutes}" aria-label="${m} minutes">${m}`,
        ),
      ).join('');
      const leftText = this.candleState.active
        ? formatSeconds(this.candleState.remainingSec)
        : 'Ready';
      const toggleLabel = this.candleState.active ? 'Snuff' : 'Light';
      rows.push(
        `<div class="line"><div class="seg" role="radiogroup" aria-label="Minutes" style="flex:1">${segBtns}</div></div>`,
        `<div class="line"><span id="lp-left" class="quiet" style="flex:1;font-size:15px;font-variant-numeric:tabular-nums">${leftText}</span><button type="button" class="btn" data-more="5" aria-label="Five more minutes" style="padding:0 12px;height:38px">+5</button><button type="button" class="btn" data-candle-toggle style="padding:0 14px;height:38px">${toggleLabel}</button></div>`,
      );
    }

    rows.push(
      `<div class="line" style="margin-top:4px"><div class="seg" role="radiogroup" aria-label="Side" style="width:112px">${seg(
        `data-side="-1" aria-checked="${this.settings.side < 0}" aria-label="On the left" title="On the left">${ICON.lampLeft}`,
      )}${seg(
        `data-side="1" aria-checked="${this.settings.side > 0}" aria-label="On the right" title="On the right">${ICON.lampRight}`,
      )}</div></div>`,
    );

    this.moreBox.innerHTML = rows.join('');

    this.dayBox.innerHTML = slider({
      k: 'daylight',
      min: 0.2,
      max: 1.0,
      step: 0.02,
      value: this.settings.daylight,
      name: 'Ambient daylight',
      from: 'dim',
      to: 'bright',
    });
  }

  private syncUI(rerenderSliders = true): void {
    this.applyBodyTheme();

    const lightOn = this.settings.lightMode !== 'sun' || this.candleState.active;
    this.lightBtn.dataset.on = String(lightOn);
    const minsLeft = this.candleState.active
      ? Math.ceil(this.candleState.remainingSec / 60)
      : 0;
    this.lightTime.textContent = this.candleState.active ? `${minsLeft}′` : '';

    const labelParts = [
      'Light and room',
      LIGHT_PRESETS[this.settings.lightMode].label,
      this.candleState.active ? `candle, ${minsLeft}m left` : null,
    ].filter(Boolean);
    nameIt(this.lightBtn, labelParts.join(': '));

    for (const el of Array.from(this.lightsGrid.children) as HTMLElement[]) {
      el.setAttribute('aria-pressed', String(el.dataset.light === this.settings.lightMode));
    }

    this.darkBtn.setAttribute('aria-pressed', String(this.settings.darkPages));
    choose(this.wallBox, 'wall', this.settings.wallPreset);
    choose(this.boardBox, 'board', this.settings.boardStyle);

    if (this.open && rerenderSliders) {
      this.renderMoreRows();
      placePop(this.popover, this.lightBtn);
    }
  }

  getSettings(): AtmosphereSettings {
    return { ...this.settings };
  }

  setSettings(settings: AtmosphereSettings): void {
    this.settings = { ...settings };
    this.syncUI();
  }

  setCandleState(state: CandleTimerState): void {
    this.candleState = { ...state };
    const minsLeft = state.active ? Math.ceil(state.remainingSec / 60) : 0;
    this.lightTime.textContent = state.active ? `${minsLeft}′` : '';
    const leftEl = document.getElementById('lp-left');
    if (leftEl) {
      leftEl.textContent = state.active ? formatSeconds(state.remainingSec) : 'Ready';
    }
    const toggleBtn = this.moreBox.querySelector<HTMLButtonElement>('[data-candle-toggle]');
    if (toggleBtn) {
      toggleBtn.textContent = state.active ? 'Snuff' : 'Light';
    }
  }

  isOpen(): boolean {
    return this.open;
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  setOpen(open: boolean): void {
    this.open = open;
    if (open) closeOtherPopovers('light-pop');
    this.popover.hidden = !open;
    this.lightBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      this.renderMoreRows();
      placePop(this.popover, this.lightBtn);
    }
  }
}

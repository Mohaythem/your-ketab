import {
  BOARD_STYLES,
  DEFAULT_ATMOSPHERE,
  LIGHT_PRESETS,
  WALL_PRESETS,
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

const CANDLE_KEY = 'your-ketab.candle.min';
const MINUTES = [10, 15, 25, 45] as const;

// 3 compact wall swatches matching Sparrr's exact .room proportions so wall dots + 4 board tiles stay on one single line
const ROOM_WALL_SWATCHES: readonly WallPresetId[] = ['plaster', 'midnight', 'sage'] as const;

const BRIGHT_LABELS: Record<LightModeId, string> = {
  candle: 'Brightness',
  oil: 'Wick',
  desk: 'Dimmer',
  fire: 'Fire',
  sun: 'Sun',
  rain: 'Daylight',
};

const BRIGHT_RANGES: Record<LightModeId, readonly [number, number]> = {
  candle: [0.6, 1.4],
  oil: [0.6, 1.4],
  desk: [0.45, 1.3],
  fire: [0.5, 1.4],
  sun: [0.5, 1.3],
  rain: [0.5, 1.3],
};

const LIVELY_LABELS: Partial<Record<LightModeId, string>> = {
  candle: 'Flicker',
  oil: 'Flicker',
  fire: 'Flames',
  sun: 'Breeze',
  rain: 'Rain',
};

const DESK_WARMTH_K: readonly [number, number] = [2400, 3200];
const SUN_TIME_RANGE: readonly [number, number] = [7, 20];
const DAYLONG =
  'linear-gradient(90deg,#f3a77c,#ffe9c4 22%,#fffdf4 46%,#ffe6ae 70%,#ff9c55 88%,#b8567a)';

/** A black body's colour at T kelvin, roughly (for the warmth slider's track, matching Sparrr). */
function glow(T: number): string {
  const t = T / 100;
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  return `rgb(${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v)))).join(',')})`;
}

function warmthToKelvin(warmth: number): number {
  const [lo, hi] = DESK_WARMTH_K;
  const clamped = Math.max(0, Math.min(1, warmth));
  return Math.round(hi - clamped * (hi - lo));
}

function kelvinToWarmth(kelvin: number): number {
  const [lo, hi] = DESK_WARMTH_K;
  return Math.max(0, Math.min(1, (hi - kelvin) / (hi - lo)));
}

function sunHourToWarmth(hour: number): number {
  const distFromNoon = Math.min(1, Math.abs(hour - 13) / 6.5);
  return Math.max(0, Math.min(1, 0.25 + distFromNoon * 0.7));
}

function formatSeconds(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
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
  private lightActive = false;
  private settings: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE };
  private selectedCandleMinutes = 25;
  private sunTime = 16.5;
  private sunClock = false;
  private candleState: CandleTimerState = {
    active: false,
    remainingSec: 0,
    totalSec: 0,
    pagesRead: 0,
    finished: false,
  };

  constructor(handlers: AtmosphereUIHandlers) {
    this.handlers = handlers;
    this.selectedCandleMinutes = this.readSavedMinutes();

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

  private readSavedMinutes(): number {
    try {
      const m = Number.parseInt(localStorage.getItem(CANDLE_KEY) ?? '', 10);
      if ((MINUTES as readonly number[]).includes(m)) return m;
    } catch {
      /* not remembered */
    }
    return 25;
  }

  private saveMinutes(m: number): void {
    try {
      localStorage.setItem(CANDLE_KEY, String(m));
    } catch {
      /* not remembered */
    }
  }

  private buildStaticControls(): void {
    this.lightsGrid.innerHTML = LIGHT_TILES.map((id, k) => {
      const preset = LIGHT_PRESETS[id];
      return `<button type="button" class="pic" data-light="${id}" aria-pressed="false" aria-label="${preset.label}" title="${preset.label}" style="${tile('lights', k, LIGHT_TILES.length)}"></button>`;
    }).join('');

    this.wallBox.innerHTML = ROOM_WALL_SWATCHES.map((id) => {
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

      // Clicking the currently active light turns it off (returning to neutral room daylight)
      if (this.lightActive && this.settings.lightMode === id) {
        this.lightActive = false;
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

      this.lightActive = true;
      const defs = preset.defaultTuning;
      this.updateSettings({
        lightMode: id,
        brightness: defs.brightness,
        warmth: id === 'sun' ? sunHourToWarmth(this.effectiveSunHour()) : defs.warmth,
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
        this.saveMinutes(mins);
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

      if (btn.dataset.clock) {
        this.sunClock = !this.sunClock;
        this.updateSettings({ warmth: sunHourToWarmth(this.effectiveSunHour()) }, true);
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
        this.updateSettings({ warmth: kelvinToWarmth(val) }, false);
      } else if (k === 'time') {
        this.sunTime = val;
        this.syncTime();
        this.updateSettings({ warmth: sunHourToWarmth(val) }, false);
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

  private effectiveSunHour(): number {
    if (!this.sunClock) return this.sunTime;
    const now = new Date();
    return now.getHours() + now.getMinutes() / 60;
  }

  private applyBodyTheme(): void {
    const body = document.body;
    const wall = WALL_PRESETS[this.settings.wallPreset] ?? WALL_PRESETS.plaster;
    const light = LIGHT_PRESETS[this.settings.lightMode] ?? LIGHT_PRESETS.sun;
    const isNightLight =
      this.lightActive && (!light.isDaylight || this.settings.lightMode === 'rain');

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
    const id = this.lightActive ? this.settings.lightMode : null;

    // Sparrr rule: when no light is on, show Daylight slider; when a light IS active, #lp-day MUST be empty.
    this.dayBox.innerHTML = id
      ? ''
      : slider({
          k: 'daylight',
          min: 0.2,
          max: 1.0,
          step: 0.02,
          value: this.settings.daylight,
          name: 'Daylight',
          from: 'dim',
          to: 'bright',
        });

    if (!id) {
      this.moreBox.textContent = '';
      return;
    }

    const [bMin, bMax] = BRIGHT_RANGES[id];
    const seg = (attrs: string) => `<button type="button" role="radio" ${attrs}</button>`;
    const rows: string[] = [
      slider({
        k: 'brightness',
        min: bMin,
        max: bMax,
        step: 0.05,
        value: Math.max(bMin, Math.min(bMax, this.settings.brightness)),
        name: BRIGHT_LABELS[id],
        from: 'dim',
        to: 'bright',
      }),
    ];

    if (id === 'desk') {
      const [wMin, wMax] = DESK_WARMTH_K;
      rows.push(
        slider({
          k: 'warmth',
          min: wMin,
          max: wMax,
          step: 25,
          value: warmthToKelvin(this.settings.warmth),
          name: 'Warmth',
          from: '<svg></svg>',
          to: '<svg></svg>',
          style: `--tr:linear-gradient(90deg,${glow(wMin)},color-mix(in srgb,${glow(wMax)},#fff 45%))`,
        }),
      );
    }

    if (id === 'sun') {
      const [tMin, tMax] = SUN_TIME_RANGE;
      const timeSliderInner = slider({
        k: 'time',
        min: tMin,
        max: tMax,
        step: 0.25,
        value: this.sunTime,
        name: 'Time of day',
        style: `--tr:${DAYLONG}`,
      })
        .replace(/^<div class="sl">/, '')
        .replace(/<\/div>$/, '');
      rows.push(
        `<div class="sl"><button type="button" class="ib" data-clock="1" aria-pressed="${this.sunClock}" aria-label="Follow the clock" title="Follow the clock">${ICON.clock}</button>${timeSliderInner}<span id="lp-time"></span></div>`,
      );
    }

    const livelyLabel = LIVELY_LABELS[id];
    if (livelyLabel) {
      rows.push(
        slider({
          k: 'liveliness',
          min: 0,
          max: 1.5,
          step: 0.05,
          value: this.settings.liveliness,
          name: livelyLabel,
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
      rows.push(
        `<div class="line"><div class="seg" role="radiogroup" aria-label="Minutes" style="flex:1">${segBtns}</div><span id="lp-left" class="quiet" style="font-size:16px;font-variant-numeric:tabular-nums"></span><button type="button" class="btn" data-more="5" aria-label="Five more minutes" style="padding:0 14px">+5</button></div>`,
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
    this.syncTime();
  }

  private syncTime(): void {
    const out = document.getElementById('lp-time');
    if (out) {
      const h = this.effectiveSunHour();
      out.textContent = `${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
      const timeInput = this.moreBox.querySelector<HTMLInputElement>('[data-k="time"]');
      if (timeInput) timeInput.disabled = this.sunClock;
    }

    const left = document.getElementById('lp-left');
    if (left) {
      const sec = this.candleState.active
        ? this.candleState.remainingSec
        : this.selectedCandleMinutes * 60;
      left.textContent = formatSeconds(sec);
    }
  }

  private syncUI(rerenderSliders = true): void {
    this.applyBodyTheme();

    const lightOn = this.lightActive || this.candleState.active;
    this.lightBtn.dataset.on = String(lightOn);
    const minsLeft = this.candleState.active
      ? Math.ceil(this.candleState.remainingSec / 60)
      : 0;
    this.lightTime.textContent = this.candleState.active ? `${minsLeft}′` : '';

    const labelParts = [
      'Light and room',
      this.lightActive ? LIGHT_PRESETS[this.settings.lightMode].label : null,
      this.candleState.active ? `candle, ${minsLeft}m left` : null,
    ].filter(Boolean);
    nameIt(this.lightBtn, labelParts.join(': '));

    for (const el of Array.from(this.lightsGrid.children) as HTMLElement[]) {
      el.setAttribute(
        'aria-pressed',
        String(this.lightActive && el.dataset.light === this.settings.lightMode),
      );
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
    if (settings.lightMode !== 'sun') {
      this.lightActive = true;
    }
    this.syncUI();
  }

  setCandleState(state: CandleTimerState): void {
    this.candleState = { ...state };
    const minsLeft = state.active ? Math.ceil(state.remainingSec / 60) : 0;
    this.lightTime.textContent = state.active ? `${minsLeft}′` : '';
    this.syncTime();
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

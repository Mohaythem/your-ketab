import {
  DEFAULT_ATMOSPHERE,
  LIGHT_PRESETS,
  PAPER_PRESETS,
  PAPER_PRESET_ORDER,
  type AtmosphereSettings,
  type LightModeId,
  type PaperPresetId,
} from '../scene/paper-presets';
import { nameIt } from './icons';
import { BOARD_TILES, LIGHT_TILES, PAPER_TILES, tile } from './ui-pictures';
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

export type WallTheme = 'light' | 'dark' | 'color';
export type BoardStyle = (typeof BOARD_TILES)[number];

export interface AtmosphereUIHandlers {
  onChange: (settings: AtmosphereSettings) => void;
  onStartCandleTimer: (minutes: number) => void;
  onStopCandleTimer: () => void;
  onWallChange?: (wall: WallTheme) => void;
  onBoardChange?: (board: BoardStyle) => void;
}

const MINUTES = [10, 15, 25, 45] as const;

const WALLS: ReadonlyArray<{ key: WallTheme; label: string; bg: string; fg: string }> = [
  { key: 'light', label: 'Plaster', bg: '#e6e3db', fg: '#1a1917' },
  { key: 'dark', label: 'Black', bg: '#000000', fg: '#f4f4f0' },
  { key: 'color', label: 'The colour of the book', bg: '#3a4a3f', fg: '#f3efe6' },
];

const BOARD_LABELS: Record<BoardStyle, string> = {
  none: 'Floating',
  painted: 'Painted wood',
  oak: 'Oak',
  glass: 'Glass',
};

const LIGHT_TILE_META: Record<
  (typeof LIGHT_TILES)[number],
  { label: string; mode: LightModeId }
> = {
  candle: { label: 'Candle', mode: 'candle' },
  oil: { label: 'Oil Lamp', mode: 'oil' },
  desk: { label: "Banker's Lamp", mode: 'desk' },
  fire: { label: 'Hearth', mode: 'oil' },
  sun: { label: 'Sunny Window', mode: 'sun' },
  rain: { label: 'Rainy Window', mode: 'rain' },
};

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
  private wall: WallTheme = 'light';
  private board: BoardStyle = 'oak';
  private activeTile: (typeof LIGHT_TILES)[number] | null = null;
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
      const meta = LIGHT_TILE_META[id];
      return `<button type="button" class="pic" data-light="${id}" aria-pressed="false" aria-label="${meta.label}" title="${meta.label}" style="${tile('lights', k, LIGHT_TILES.length)}"></button>`;
    }).join('');

    this.wallBox.innerHTML = WALLS.map(
      (w) =>
        `<button type="button" class="dot" role="radio" data-wall="${w.key}" aria-checked="false" aria-label="${w.label}" title="${w.label}" style="background:${w.bg}"></button>`,
    ).join('');

    this.boardBox.innerHTML = BOARD_TILES.map(
      (k, i) =>
        `<button type="button" class="pic" role="radio" data-board="${k}" aria-checked="false" aria-label="${BOARD_LABELS[k]}" title="${BOARD_LABELS[k]}" style="${tile('boards', i, BOARD_TILES.length)}"></button>`,
    ).join('');
  }

  private bindEvents(): void {
    this.lightBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.lightsGrid.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-light]');
      if (!btn) return;
      const tileId = btn.dataset.light as (typeof LIGHT_TILES)[number];
      const meta = LIGHT_TILE_META[tileId];
      if (!meta) return;

      if (this.activeTile === tileId) {
        this.activeTile = null;
        if (this.candleState.active) {
          this.handlers.onStopCandleTimer();
        }
        this.updateSettings({ lightMode: 'daylight' });
      } else {
        this.activeTile = tileId;
        this.updateSettings({ lightMode: meta.mode });
        if (tileId === 'candle' && !this.candleState.active) {
          this.handlers.onStartCandleTimer(this.selectedCandleMinutes);
        } else if (tileId !== 'candle' && this.candleState.active) {
          this.handlers.onStopCandleTimer();
        }
      }
    });

    this.moreBox.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn) return;

      if (btn.dataset.min) {
        const mins = Number.parseInt(btn.dataset.min, 10) || 25;
        this.selectedCandleMinutes = mins;
        this.handlers.onStartCandleTimer(mins);
        this.renderMoreRows();
        return;
      }

      if (btn.dataset.candleToggle !== undefined) {
        if (this.candleState.active) {
          this.handlers.onStopCandleTimer();
        } else {
          this.handlers.onStartCandleTimer(this.selectedCandleMinutes);
        }
        return;
      }

      if (btn.dataset.paper) {
        const paper = btn.dataset.paper as PaperPresetId;
        const preset = PAPER_PRESETS[paper];
        if (preset) {
          this.updateSettings({
            paper,
            shineThrough: preset.defaultShineThrough,
          });
        }
      }
    });

    this.moreBox.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      const k = input.dataset.k;
      if (!k) return;
      fill(input);
      const val = Math.max(0, Math.min(1, Number(input.value) / 100));
      if (k === 'aging') {
        this.updateSettings({ aging: val });
      } else if (k === 'shine') {
        this.updateSettings({ shineThrough: val });
      }
    });

    this.dayBox.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.dataset.k !== 'aging') return;
      fill(input);
      const aging = Math.max(0, Math.min(1, Number(input.value) / 100));
      this.updateSettings({ aging });
    });

    this.darkBtn.addEventListener('click', () => {
      this.updateSettings({ darkPages: !this.settings.darkPages });
    });

    this.wallBox.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-wall]');
      if (!btn || !btn.dataset.wall) return;
      this.setWall(btn.dataset.wall as WallTheme);
    });

    this.boardBox.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-board]');
      if (!btn || !btn.dataset.board) return;
      this.board = btn.dataset.board as BoardStyle;
      choose(this.boardBox, 'board', this.board);
      this.handlers.onBoardChange?.(this.board);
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

  setWall(wall: WallTheme): void {
    this.wall = wall;
    this.applyBodyTheme();
    choose(this.wallBox, 'wall', this.wall);
    this.handlers.onWallChange?.(wall);
  }

  private applyBodyTheme(): void {
    const body = document.body;
    body.dataset.theme = this.wall;

    const light = LIGHT_PRESETS[this.settings.lightMode];
    const isNightLight =
      this.settings.lightMode === 'candle' ||
      this.settings.lightMode === 'oil' ||
      this.settings.lightMode === 'desk' ||
      this.settings.lightMode === 'rain';

    const wallDef = WALLS.find((w) => w.key === this.wall) ?? WALLS[0];
    const bg = isNightLight ? light.roomBg : wallDef.bg;
    const fg = isNightLight ? '#f3e8d3' : wallDef.fg;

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

  private updateSettings(patch: Partial<AtmosphereSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.syncUI();
    this.handlers.onChange({ ...this.settings });
  }

  private renderMoreRows(): void {
    const parts: string[] = [];

    if (this.settings.lightMode === 'candle') {
      const segBtns = MINUTES.map(
        (m) =>
          `<button type="button" role="radio" data-min="${m}" aria-checked="${m === this.selectedCandleMinutes}" aria-label="${m} minutes">${m}</button>`,
      ).join('');
      const leftText = this.candleState.active
        ? formatSeconds(this.candleState.remainingSec)
        : '';
      const toggleLabel = this.candleState.active ? 'Snuff' : 'Light';
      parts.push(
        `<div class="line"><div class="seg" role="radiogroup" aria-label="Minutes" style="flex:1">${segBtns}</div><span id="lp-left" class="quiet" style="font-size:15px;font-variant-numeric:tabular-nums">${leftText}</span><button type="button" class="btn" data-candle-toggle style="padding:0 12px;height:38px">${toggleLabel}</button></div>`,
      );
    }

    // Paper stock visual tiles using papers.webp
    const paperTiles = PAPER_PRESET_ORDER.map((id) => {
      const preset = PAPER_PRESETS[id];
      const tileIdx = Math.max(0, PAPER_TILES.indexOf(id as (typeof PAPER_TILES)[number]));
      return `<button type="button" role="radio" data-paper="${id}" aria-checked="${id === this.settings.paper}" title="${preset.description}"><span class="pic" style="${tile('papers', tileIdx, PAPER_TILES.length)}"></span><small>${preset.label.split(' ')[0]}</small></button>`;
    }).join('');
    parts.push(`<div class="papers" role="radiogroup" aria-label="Paper stock" style="margin-top:10px;grid-template-columns:repeat(3,1fr)">${paperTiles}</div>`);

    // Shine-through slider
    parts.push(
      slider({
        k: 'shine',
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(this.settings.shineThrough * 100),
        name: 'Shine-through',
        from: 'calm',
        to: 'lively',
      }),
    );

    this.moreBox.innerHTML = parts.join('');
    this.dayBox.innerHTML = slider({
      k: 'aging',
      min: 0,
      max: 100,
      step: 1,
      value: Math.round(this.settings.aging * 100),
      name: 'Age and wear',
      from: 'dim',
      to: 'bright',
    });
  }

  private syncUI(): void {
    this.applyBodyTheme();

    // Sync active tile if setSettings came from storage
    if (this.settings.lightMode === 'daylight') {
      this.activeTile = null;
    } else if (
      !this.activeTile ||
      LIGHT_TILE_META[this.activeTile].mode !== this.settings.lightMode
    ) {
      const match = LIGHT_TILES.find((t) => LIGHT_TILE_META[t].mode === this.settings.lightMode);
      this.activeTile = match ?? null;
    }

    const lightOn = this.settings.lightMode !== 'daylight' || this.candleState.active;
    this.lightBtn.dataset.on = String(lightOn);
    const minsLeft = this.candleState.active
      ? Math.ceil(this.candleState.remainingSec / 60)
      : 0;
    this.lightTime.textContent = this.candleState.active ? `${minsLeft}′` : '';

    const labelParts = [
      'Light and room',
      this.settings.lightMode !== 'daylight'
        ? LIGHT_PRESETS[this.settings.lightMode].label
        : null,
      this.candleState.active ? `candle, ${minsLeft}m left` : null,
    ].filter(Boolean);
    nameIt(this.lightBtn, labelParts.join(': '));

    for (const el of Array.from(this.lightsGrid.children) as HTMLElement[]) {
      el.setAttribute('aria-pressed', String(el.dataset.light === this.activeTile));
    }

    this.darkBtn.setAttribute('aria-pressed', String(this.settings.darkPages));
    choose(this.wallBox, 'wall', this.wall);
    choose(this.boardBox, 'board', this.board);

    if (this.open) {
      this.renderMoreRows();
      placePop(this.popover, this.lightBtn);
    }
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
      leftEl.textContent = state.active ? formatSeconds(state.remainingSec) : '';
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

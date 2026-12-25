import type { InkStroke, InkTool } from '../bridge';

export type DrawableInkTool = Exclude<InkTool, 'none' | 'eraser'>;
export type ConfigurableInkTool = Exclude<InkTool, 'none'>;

export interface InkColorPreset {
  id: string;
  label: string;
  color: string;
  opacity?: number;
}

export const PEN_COLORS: readonly InkColorPreset[] = [
  { id: 'ink', label: 'Blue-black', color: '#1e1c34' },
  { id: 'black', label: 'Black', color: '#181716' },
  { id: 'red', label: 'Red', color: '#ac2422' },
  { id: 'blue', label: 'Blue', color: '#1c44a8' },
  { id: 'green', label: 'Green', color: '#1a6846' },
] as const;

export const PENCIL_COLORS: readonly InkColorPreset[] = [
  { id: 'graphite', label: 'Graphite', color: '#4c463e' },
  { id: 'charcoal', label: 'Charcoal', color: '#262524' },
  { id: 'red', label: 'Editorial Red', color: '#b8322c' },
  { id: 'blue', label: 'Editorial Blue', color: '#2c54aa' },
] as const;

export const MARKER_COLORS: readonly InkColorPreset[] = [
  { id: 'yellow', label: 'Yellow', color: '#f5dc52', opacity: 0.56 },
  { id: 'pink', label: 'Pink', color: '#f58ea8', opacity: 0.5 },
  { id: 'green', label: 'Green', color: '#9fe384', opacity: 0.52 },
  { id: 'blue', label: 'Blue', color: '#8cc8ff', opacity: 0.5 },
  { id: 'orange', label: 'Orange', color: '#ffb45c', opacity: 0.54 },
  { id: 'violet', label: 'Violet', color: '#c7a6ff', opacity: 0.5 },
] as const;

export interface InkStyle {
  color: string;
  /** Normalized stroke width relative to page canvas width. */
  width: number;
  opacity: number;
  composite: GlobalCompositeOperation;
  lineCap: CanvasLineCap;
}

export interface InkToolConfig {
  color: string;
  /** Normalized stroke width (or eraser hit radius) relative to page canvas width. */
  width: number;
  opacity: number;
}

export const INK_STYLES: Record<DrawableInkTool, InkStyle> = {
  pen: {
    color: '#1e1c34',
    width: 0.0034,
    opacity: 0.94,
    composite: 'source-over',
    lineCap: 'round',
  },
  pencil: {
    color: '#4c463e',
    width: 0.0046,
    opacity: 0.64,
    composite: 'source-over',
    lineCap: 'round',
  },
  yellow: {
    color: '#f5dc52',
    width: 0.028,
    opacity: 0.56,
    composite: 'multiply',
    lineCap: 'round',
  },
  pink: {
    color: '#f58ea8',
    width: 0.028,
    opacity: 0.5,
    composite: 'multiply',
    lineCap: 'round',
  },
};

export const DEFAULT_TOOL_CONFIGS: Readonly<Record<ConfigurableInkTool, InkToolConfig>> = {
  pen: {
    color: INK_STYLES.pen.color,
    width: INK_STYLES.pen.width,
    opacity: INK_STYLES.pen.opacity,
  },
  pencil: {
    color: INK_STYLES.pencil.color,
    width: INK_STYLES.pencil.width,
    opacity: INK_STYLES.pencil.opacity,
  },
  yellow: {
    color: INK_STYLES.yellow.color,
    width: INK_STYLES.yellow.width,
    opacity: INK_STYLES.yellow.opacity,
  },
  pink: {
    color: INK_STYLES.pink.color,
    width: INK_STYLES.pink.width,
    opacity: INK_STYLES.pink.opacity,
  },
  eraser: {
    color: '#d9d3c7',
    width: 0.024,
    opacity: 1,
  },
};

const TOOL_WIDTH_LIMITS: Record<ConfigurableInkTool, [number, number]> = {
  pen: [0.001, 0.014],
  pencil: [0.0015, 0.018],
  yellow: [0.01, 0.06],
  pink: [0.01, 0.06],
  eraser: [0.008, 0.08],
};

const TOOL_CONFIG_STORAGE_KEY = 'your-ketab:ink-tools:v1';

type ToolConfigListener = (tool: ConfigurableInkTool, config: InkToolConfig) => void;
const toolConfigListeners = new Set<ToolConfigListener>();

function createInitialConfigs(): Record<ConfigurableInkTool, InkToolConfig> {
  const configs: Record<ConfigurableInkTool, InkToolConfig> = {
    pen: { ...DEFAULT_TOOL_CONFIGS.pen },
    pencil: { ...DEFAULT_TOOL_CONFIGS.pencil },
    yellow: { ...DEFAULT_TOOL_CONFIGS.yellow },
    pink: { ...DEFAULT_TOOL_CONFIGS.pink },
    eraser: { ...DEFAULT_TOOL_CONFIGS.eraser },
  };

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(TOOL_CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, Partial<InkToolConfig>>;
        for (const tool of Object.keys(configs) as ConfigurableInkTool[]) {
          const saved = parsed?.[tool];
          if (saved && typeof saved === 'object') {
            configs[tool] = sanitizeToolConfig(tool, configs[tool], saved);
          }
        }
      }
    }
  } catch {
    // Ignore unavailable or corrupt localStorage
  }

  return configs;
}

function sanitizeToolConfig(
  tool: ConfigurableInkTool,
  base: InkToolConfig,
  patch: Partial<InkToolConfig>,
): InkToolConfig {
  const [minW, maxW] = TOOL_WIDTH_LIMITS[tool];
  const color =
    typeof patch.color === 'string' && patch.color.trim().length > 0
      ? patch.color.trim()
      : base.color;
  const width =
    typeof patch.width === 'number' && Number.isFinite(patch.width)
      ? Math.max(minW, Math.min(maxW, patch.width))
      : base.width;
  const opacity =
    typeof patch.opacity === 'number' && Number.isFinite(patch.opacity)
      ? Math.max(0.1, Math.min(1, patch.opacity))
      : base.opacity;

  return { color, width, opacity };
}

let toolConfigs: Record<ConfigurableInkTool, InkToolConfig> = createInitialConfigs();

function persistToolConfigs(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TOOL_CONFIG_STORAGE_KEY, JSON.stringify(toolConfigs));
    }
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function getToolConfig(tool: ConfigurableInkTool): InkToolConfig {
  return { ...(toolConfigs[tool] ?? DEFAULT_TOOL_CONFIGS.pen) };
}

export function setToolConfig(
  tool: ConfigurableInkTool,
  patch: Partial<InkToolConfig>,
): InkToolConfig {
  const current = toolConfigs[tool] ?? DEFAULT_TOOL_CONFIGS.pen;
  const next = sanitizeToolConfig(tool, current, patch);
  toolConfigs[tool] = next;
  persistToolConfigs();

  const snapshot = { ...next };
  for (const listener of toolConfigListeners) {
    listener(tool, snapshot);
  }
  return snapshot;
}

export function resetToolConfig(tool?: ConfigurableInkTool): void {
  if (tool) {
    toolConfigs[tool] = { ...DEFAULT_TOOL_CONFIGS[tool] };
    persistToolConfigs();
    const snapshot = { ...toolConfigs[tool] };
    for (const listener of toolConfigListeners) {
      listener(tool, snapshot);
    }
    return;
  }

  for (const key of Object.keys(DEFAULT_TOOL_CONFIGS) as ConfigurableInkTool[]) {
    toolConfigs[key] = { ...DEFAULT_TOOL_CONFIGS[key] };
  }
  persistToolConfigs();
  for (const key of Object.keys(DEFAULT_TOOL_CONFIGS) as ConfigurableInkTool[]) {
    const snapshot = { ...toolConfigs[key] };
    for (const listener of toolConfigListeners) {
      listener(key, snapshot);
    }
  }
}

export function onToolConfigChange(cb: ToolConfigListener): () => void {
  toolConfigListeners.add(cb);
  return () => {
    toolConfigListeners.delete(cb);
  };
}

export function createInkStroke(
  tool: DrawableInkTool,
  startPoint: [number, number],
): InkStroke {
  const cfg = getToolConfig(tool);
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return {
    id,
    tool,
    color: cfg.color,
    width: cfg.width,
    opacity: cfg.opacity,
    points: [[startPoint[0], startPoint[1]]],
  };
}

export function cloneStrokes(strokes: readonly InkStroke[]): InkStroke[] {
  return strokes.map((s) => ({
    ...s,
    points: s.points.map(([x, y]) => [x, y] as [number, number]),
  }));
}

function drawSingleStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  w: number,
  h: number,
): void {
  if (stroke.points.length === 0) return;
  const style = INK_STYLES[stroke.tool] ?? INK_STYLES.pen;
  const lineWidth = Math.max(1.2, (stroke.width || style.width) * w);

  ctx.save();
  ctx.globalCompositeOperation = style.composite;
  ctx.globalAlpha = stroke.opacity ?? style.opacity;
  ctx.strokeStyle = stroke.color || style.color;
  ctx.fillStyle = stroke.color || style.color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = style.lineCap;
  ctx.lineJoin = 'round';

  const pts = stroke.points;
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0] * w, pts[0][1] * h, lineWidth * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0][0] * w, pts[0][1] * h);

  if (pts.length === 2) {
    ctx.lineTo(pts[1][0] * w, pts[1][1] * h);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const cx = pts[i][0] * w;
      const cy = pts[i][1] * h;
      const nx = pts[i + 1][0] * w;
      const ny = pts[i + 1][1] * h;
      ctx.quadraticCurveTo(cx, cy, (cx + nx) * 0.5, (cy + ny) * 0.5);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * w, last[1] * h);
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * Composites a page's base canvas with all ink & highlighter strokes.
 * Highlighters render in `multiply` blend mode so underlying text stays crisp.
 */
export function renderStrokesToCanvas(
  baseCanvas: HTMLCanvasElement,
  strokes: readonly InkStroke[],
  targetCanvas?: HTMLCanvasElement,
): HTMLCanvasElement {
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const out = targetCanvas ?? document.createElement('canvas');
  if (out.width !== w || out.height !== h) {
    out.width = w;
    out.height = h;
  }

  const ctx = out.getContext('2d');
  if (!ctx) return out;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(baseCanvas, 0, 0, w, h);

  for (const stroke of strokes) {
    drawSingleStroke(ctx, stroke, w, h);
  }

  return out;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-10) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

/**
 * Returns the id of the topmost stroke within `radius` of normalized `(x, y)` for erasing.
 */
export function hitTestStroke(
  strokes: readonly InkStroke[],
  x: number,
  y: number,
  radius = 0.022,
): string | null {
  for (let sIdx = strokes.length - 1; sIdx >= 0; sIdx--) {
    const stroke = strokes[sIdx];
    const pts = stroke.points;
    if (pts.length === 0) continue;

    const hitRadius = Math.max(radius, stroke.width * 0.65);
    const hitRadiusSq = hitRadius * hitRadius;

    if (pts.length === 1) {
      const dx = x - pts[0][0];
      const dy = y - pts[0][1];
      if (dx * dx + dy * dy <= hitRadiusSq) return stroke.id;
      continue;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const dSq = pointToSegmentDistSq(
        x,
        y,
        pts[i][0],
        pts[i][1],
        pts[i + 1][0],
        pts[i + 1][1],
      );
      if (dSq <= hitRadiusSq) {
        return stroke.id;
      }
    }
  }
  return null;
}

const MAX_HISTORY_PER_PAGE = 50;

/**
 * Per-page undo/redo snapshot stack for ink annotations.
 */
export class InkHistory {
  private readonly undoStacks = new Map<number, InkStroke[][]>();
  private readonly redoStacks = new Map<number, InkStroke[][]>();

  push(page: number, previousStrokes: readonly InkStroke[]): void {
    let stack = this.undoStacks.get(page);
    if (!stack) {
      stack = [];
      this.undoStacks.set(page, stack);
    }
    stack.push(cloneStrokes(previousStrokes));
    if (stack.length > MAX_HISTORY_PER_PAGE) {
      stack.shift();
    }
    this.redoStacks.delete(page);
  }

  undo(page: number, currentStrokes: readonly InkStroke[]): InkStroke[] | null {
    const undoStack = this.undoStacks.get(page);
    if (!undoStack || undoStack.length === 0) return null;

    const restored = undoStack.pop()!;
    let redoStack = this.redoStacks.get(page);
    if (!redoStack) {
      redoStack = [];
      this.redoStacks.set(page, redoStack);
    }
    redoStack.push(cloneStrokes(currentStrokes));
    return cloneStrokes(restored);
  }

  redo(page: number, currentStrokes: readonly InkStroke[]): InkStroke[] | null {
    const redoStack = this.redoStacks.get(page);
    if (!redoStack || redoStack.length === 0) return null;

    const restored = redoStack.pop()!;
    let undoStack = this.undoStacks.get(page);
    if (!undoStack) {
      undoStack = [];
      this.undoStacks.set(page, undoStack);
    }
    undoStack.push(cloneStrokes(currentStrokes));
    return cloneStrokes(restored);
  }

  canUndo(page: number): boolean {
    const s = this.undoStacks.get(page);
    return Boolean(s && s.length > 0);
  }

  canRedo(page: number): boolean {
    const s = this.redoStacks.get(page);
    return Boolean(s && s.length > 0);
  }

  clear(page?: number): void {
    if (typeof page === 'number') {
      this.undoStacks.delete(page);
      this.redoStacks.delete(page);
    } else {
      this.undoStacks.clear();
      this.redoStacks.clear();
    }
  }
}

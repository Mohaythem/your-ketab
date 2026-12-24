import type { InkStroke, InkTool } from '../bridge';

export type DrawableInkTool = Exclude<InkTool, 'none' | 'eraser'>;

export interface InkStyle {
  color: string;
  /** Normalized stroke width relative to page canvas width. */
  width: number;
  opacity: number;
  composite: GlobalCompositeOperation;
  lineCap: CanvasLineCap;
}

export const INK_STYLES: Record<DrawableInkTool, InkStyle> = {
  pen: {
    color: '#1b2845',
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

export function createInkStroke(
  tool: DrawableInkTool,
  startPoint: [number, number],
): InkStroke {
  const style = INK_STYLES[tool];
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return {
    id,
    tool,
    color: style.color,
    width: style.width,
    opacity: style.opacity,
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

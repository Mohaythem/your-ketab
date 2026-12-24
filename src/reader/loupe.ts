/**
 * Tactile circular 2.2x magnifying reading glass lens that samples directly
 * from the active high-resolution composited page canvas at the raycasted UV.
 */
export class ReadingLoupe {
  private readonly container: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  private readonly diameter = 176;
  private readonly magnification = 2.2;

  private enabled = false;
  private darkMode = false;

  constructor() {
    this.container = document.createElement('div');
    this.container.id = 'reading-loupe';
    this.container.setAttribute('aria-hidden', 'true');
    Object.assign(this.container.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: `${this.diameter}px`,
      height: `${this.diameter}px`,
      borderRadius: '50%',
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: '45',
      display: 'none',
      border: '2.5px solid rgba(178, 146, 98, 0.88)',
      boxShadow:
        '0 14px 34px rgba(24, 18, 12, 0.36), inset 0 0 18px rgba(255, 250, 238, 0.28), 0 0 0 1px rgba(42, 31, 20, 0.35)',
      background: '#f7f1e3',
      willChange: 'transform',
    });

    this.canvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.diameter * dpr);
    this.canvas.height = Math.round(this.diameter * dpr);
    Object.assign(this.canvas.style, {
      width: '100%',
      height: '100%',
      display: 'block',
    });

    this.ctx = this.canvas.getContext('2d');
    this.container.appendChild(this.canvas);
    document.body.appendChild(this.container);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.hide();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setDarkMode(dark: boolean): void {
    this.darkMode = dark;
    this.canvas.style.filter = dark ? 'invert(0.88) sepia(0.2) hue-rotate(180deg)' : 'none';
    this.container.style.background = dark ? '#24201c' : '#f7f1e3';
  }

  /**
   * Positions the loupe over the pointer and draws a 2.2x magnified crop
   * centered on `(normX, normY)` from `sourceCanvas`.
   */
  update(
    clientX: number,
    clientY: number,
    sourceCanvas: HTMLCanvasElement,
    normX: number,
    normY: number,
  ): void {
    if (!this.enabled || !this.ctx) return;

    const half = this.diameter / 2;
    const x = Math.round(clientX - half);
    const y = Math.round(clientY - half);
    this.container.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    this.container.style.display = 'block';

    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    const dstW = this.canvas.width;
    const dstH = this.canvas.height;

    // Sample a square region of the high-res page canvas proportional to 1 / magnification
    const cropSize = Math.max(40, Math.min(srcW, srcH) * (0.28 / (this.magnification / 2.2)));
    const centerX = normX * srcW;
    const centerY = normY * srcH;
    const sx = centerX - cropSize / 2;
    const sy = centerY - cropSize / 2;

    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = this.darkMode ? '#24201c' : '#f7f1e3';
    ctx.fillRect(0, 0, dstW, dstH);

    // Clip to source bounds safely
    const clampedSx = Math.max(0, sx);
    const clampedSy = Math.max(0, sy);
    const clampedEx = Math.min(srcW, sx + cropSize);
    const clampedEy = Math.min(srcH, sy + cropSize);
    const validW = clampedEx - clampedSx;
    const validH = clampedEy - clampedSy;

    if (validW > 0 && validH > 0) {
      const dx = ((clampedSx - sx) / cropSize) * dstW;
      const dy = ((clampedSy - sy) / cropSize) * dstH;
      const dw = (validW / cropSize) * dstW;
      const dh = (validH / cropSize) * dstH;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sourceCanvas, clampedSx, clampedSy, validW, validH, dx, dy, dw, dh);
    }

    // Subtle glass lens sheen & edge vignette
    const sheen = ctx.createRadialGradient(
      dstW * 0.35,
      dstH * 0.3,
      dstW * 0.04,
      dstW * 0.5,
      dstH * 0.5,
      dstW * 0.52,
    );
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    sheen.addColorStop(0.75, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(30, 20, 10, 0.16)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.restore();
  }

  hide(): void {
    this.container.style.display = 'none';
  }

  dispose(): void {
    this.hide();
    this.container.remove();
  }
}

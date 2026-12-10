/** 白黒・最小構成: 中央のパルスと、広がる輪だけ */
interface Ring {
  r: number;
  a: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private pulse = 0;
  private rings: Ring[] = [];
  private lastFrame = performance.now();

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  beat(): void {
    this.pulse = 1;
    this.rings.push({ r: 0, a: 0.7 });
  }

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
  }

  draw(bpm: number, running: boolean): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const ctx = this.ctx;
    const { width: W, height: H } = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.min(W, H) * 0.12;

    this.pulse *= Math.exp(-dt / 0.1);

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * dpr;
    for (const ring of this.rings) {
      ring.r += dt * R * 4;
      ring.a *= Math.exp(-dt / 0.4);
      ctx.globalAlpha = ring.a;
      ctx.beginPath();
      ctx.arc(cx, cy, R + ring.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    this.rings = this.rings.filter((r) => r.a > 0.02);

    ctx.fillStyle = '#fff';
    ctx.globalAlpha = 0.35 + 0.65 * this.pulse;
    ctx.beginPath();
    ctx.arc(cx, cy, R * (0.7 + 0.3 * this.pulse), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#666';
    ctx.font = `${12 * dpr}px ui-monospace, Consolas, monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(bpm > 0 ? `${bpm.toFixed(1)} BPM` : '--- BPM', 14 * dpr, 12 * dpr);
    if (!running) {
      ctx.textAlign = 'center';
      ctx.fillText('上のボタンから入力を選んで開始', cx, cy + R * 2);
    }
  }
}

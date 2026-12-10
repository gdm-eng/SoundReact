import type { Scheduler } from '../beat/scheduler';
import type { TempoTracker } from '../beat/tempo';

const WINDOW_SEC = 4;
const Y_MAX = 10;

/** ビート信号の履歴 */
export class DebugHistory {
  readonly size = 1800;
  t = new Float64Array(this.size);
  odf = new Float32Array(this.size);
  w = 0;
  count = 0;
  onsets: number[] = [];

  push(t: number, odf: number): void {
    this.t[this.w] = t;
    this.odf[this.w] = odf;
    this.w = (this.w + 1) % this.size;
    this.count = Math.min(this.count + 1, this.size);
  }

  addOnset(t: number): void {
    this.onsets.push(t);
    if (this.onsets.length > 200) this.onsets.shift();
  }
}

/** 1 レーンだけのデバッグ表示 (白黒) */
export class DebugView {
  private ctx: CanvasRenderingContext2D;
  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
  }

  draw(h: DebugHistory, threshold: number, tempo: TempoTracker, sched: Scheduler, now: number, offsetMs: number): void {
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const { width: W, height: H } = this.canvas;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    const t0 = now - WINDOW_SEC;
    const xOf = (t: number) => ((t - t0) / WINDOW_SEC) * W;
    const yOf = (v: number) => H - 4 * dpr - (Math.min(Y_MAX, Math.max(0, v)) / Y_MAX) * (H - 24 * dpr);

    // 予測した拍グリッド
    if (tempo.period > 0) {
      ctx.strokeStyle = '#333';
      ctx.lineWidth = dpr;
      const first = tempo.beatAtOrBefore(t0)!;
      for (let bt = first; bt <= now; bt += tempo.period) {
        const x = xOf(bt);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
    }

    // 閾値
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.strokeStyle = '#555';
    ctx.beginPath();
    ctx.moveTo(0, yOf(threshold));
    ctx.lineTo(W, yOf(threshold));
    ctx.stroke();
    ctx.setLineDash([]);

    // ビート信号
    ctx.strokeStyle = '#bbb';
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    let started = false;
    for (let j = 0; j < h.count; j++) {
      const i = (h.w - h.count + j + h.size) % h.size;
      if (h.t[i] < t0) continue;
      const x = xOf(h.t[i]);
      const y = yOf(h.odf[i]);
      if (started) ctx.lineTo(x, y);
      else {
        ctx.moveTo(x, y);
        started = true;
      }
    }
    ctx.stroke();

    // 検出したオンセット (下の短い線)
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * dpr;
    for (const t of h.onsets) {
      if (t < t0) continue;
      const x = xOf(t);
      ctx.beginPath();
      ctx.moveTo(x, H);
      ctx.lineTo(x, H - 10 * dpr);
      ctx.stroke();
    }

    // 発火したビート (上の三角: 塗り=予測 / 枠=反応)
    for (const f of sched.fired) {
      if (f.time < t0) continue;
      const x = xOf(f.time);
      ctx.beginPath();
      ctx.moveTo(x - 5 * dpr, 0);
      ctx.lineTo(x + 5 * dpr, 0);
      ctx.lineTo(x, 9 * dpr);
      ctx.closePath();
      if (f.source === 'pred') {
        ctx.fillStyle = '#fff';
        ctx.fill();
      } else {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = dpr;
        ctx.stroke();
      }
    }

    ctx.fillStyle = '#888';
    ctx.font = `${11 * dpr}px ui-monospace, Consolas, monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.fillText(
      `BPM ${tempo.bpm.toFixed(1)}  信頼度 ${(tempo.conf * 100).toFixed(0)}%  ${sched.mode === 'pred' ? '予測' : '反応'}  offset ${offsetMs}ms`,
      W - 8 * dpr,
      12 * dpr,
    );
    ctx.textAlign = 'left';
  }
}

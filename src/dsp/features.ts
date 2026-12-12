import { FFT } from './fft';

/** RBJ biquad (Direct Form II transposed) */
export class Biquad {
  private z1 = 0;
  private z2 = 0;
  constructor(
    private b0: number, private b1: number, private b2: number,
    private a1: number, private a2: number,
  ) {}

  static lowpass(fs: number, f: number, q = Math.SQRT1_2): Biquad {
    const w0 = (2 * Math.PI * f) / fs;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    return new Biquad(((1 - cos) / 2) / a0, (1 - cos) / a0, ((1 - cos) / 2) / a0, (-2 * cos) / a0, (1 - alpha) / a0);
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/**
 * 自動ゲイン調整: 長期 (約 3 秒) の RMS が -20 dBFS より小さいときだけ持ち上げる (下げはしない)。
 * マイク入力は音量が -50〜-70 dBFS と小さく、固定のノイズフロアや対数圧縮の前提 (フルスケール付近) から外れるため。
 * ゲインはゆっくり変わるので、拍ごとの強弱 (アタック) は保たれる。
 */
export class AutoGain {
  private pow = 1e-4;
  private coef: number;
  gain = 1;
  constructor(fs: number, tauSec = 3, private target = 0.1, private maxGain = 300) {
    this.coef = Math.exp(-1 / (tauSec * fs));
  }
  process(block: Float32Array): void {
    let s = 0;
    for (let i = 0; i < block.length; i++) s += block[i] * block[i];
    const c = Math.pow(this.coef, block.length);
    this.pow = c * this.pow + (1 - c) * (s / block.length);
    this.gain = Math.min(this.maxGain, Math.max(1, this.target / Math.sqrt(this.pow + 1e-12)));
    for (let i = 0; i < block.length; i++) block[i] *= this.gain;
  }
}

/** 整流エンベロープフォロワー */
class Envelope {
  value = 0;
  private atk: number;
  private rel: number;
  constructor(fs: number, attackSec: number, releaseSec: number) {
    this.atk = Math.exp(-1 / (attackSec * fs));
    this.rel = Math.exp(-1 / (releaseSec * fs));
  }
  process(x: number): void {
    const a = x < 0 ? -x : x;
    const c = a > this.value ? this.atk : this.rel;
    this.value = c * (this.value - a) + a;
  }
}

/**
 * 時間領域: 低域 (< 200 Hz, キック/ベース) の速い/遅いエンベロープからアタックを測る。
 * FFT を待たずにブロック単位 (≒2.7ms) で反応できる。
 */
export class LowAttack {
  private f1: Biquad;
  private f2: Biquad;
  private fast: Envelope;
  private slow: Envelope;
  private prevLog: number;
  private blockMax = 0;
  private readonly floor = 1e-3;
  rise = 0;
  trans = 0;

  constructor(fs: number) {
    this.f1 = Biquad.lowpass(fs, 200);
    this.f2 = Biquad.lowpass(fs, 200);
    this.fast = new Envelope(fs, 0.002, 0.08);
    this.slow = new Envelope(fs, 0.4, 0.4);
    this.prevLog = Math.log(this.floor);
  }

  process(block: Float32Array): void {
    this.blockMax = 0;
    for (let i = 0; i < block.length; i++) {
      const y = this.f2.process(this.f1.process(block[i]));
      this.fast.process(y);
      this.slow.process(y);
      if (this.fast.value > this.blockMax) this.blockMax = this.fast.value;
    }
    const lf = Math.log(Math.max(this.blockMax, this.floor));
    const ls = Math.log(Math.max(this.slow.value, this.floor));
    this.rise = Math.max(0, lf - this.prevLog);
    this.trans = Math.max(0, lf - ls);
    this.prevLog = lf;
  }
}

/**
 * 周波数領域: STFT の半波整流スペクトルフラックス。
 * 既定 (窓 512 / ホップ 128, 30 Hz – 8 kHz) は打撃的なアタックを最小遅延で捉える。
 * 長窓 (2048, 約 23 Hz 分解能) にすると、アタックの弱いレガートの音程変化 (金管など) も捉えられる。
 */
export class SpectralFlux {
  private fft: FFT;
  private ring: Float32Array;
  private writePos = 0;
  private sinceHop = 0;
  private filled = 0;
  private window: Float32Array;
  private re: Float32Array;
  private im: Float32Array;
  private prevLog: Float32Array;
  /** 各ビンの雑音の下限 (下がるのは速く、上がるのは遅い追従) */
  private floor: Float32Array;
  private aDown: number;
  private aUp: number;
  private lo: number;
  private hi: number;

  /**
   * @param denoise 各ビンの雑音の下限の何倍を差し引くか (0 で無効)。
   *   マイク経由の A/B で 0/2/3 を比べ 2 が最良。持続音の多い長窓には使わない (金管の音程変化が消える)
   */
  constructor(fs: number, private size = 512, private hop = 128, loHz = 30, hiHz = 8000, private denoise = 2) {
    this.fft = new FFT(size);
    this.ring = new Float32Array(size);
    this.window = new Float32Array(size);
    for (let i = 0; i < size; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    const half = size / 2;
    this.prevLog = new Float32Array(half + 1);
    this.floor = new Float32Array(half + 1);
    this.aDown = 1 - Math.exp(-hop / (0.2 * fs));
    this.aUp = 1 - Math.exp(-hop / (3 * fs));
    const binHz = fs / size;
    this.lo = Math.max(1, Math.round(loHz / binHz));
    this.hi = Math.min(half, Math.max(this.lo, Math.round(hiHz / binHz)));
  }

  /** ブロックを投入。hop に達したらフラックスを返す (複数フレーム分なら最大) */
  push(block: Float32Array): number | null {
    let result: number | null = null;
    for (let i = 0; i < block.length; i++) {
      this.ring[this.writePos] = block[i];
      this.writePos = (this.writePos + 1) % this.size;
      if (this.filled < this.size) this.filled++;
      if (++this.sinceHop >= this.hop) {
        this.sinceHop = 0;
        if (this.filled >= this.size) {
          const v = this.analyze();
          result = result === null ? v : Math.max(result, v);
        }
      }
    }
    return result;
  }

  private analyze(): number {
    const n = this.size;
    const { re, im, window, ring } = this;
    for (let i = 0; i < n; i++) {
      re[i] = ring[(this.writePos + i) % n] * window[i];
      im[i] = 0;
    }
    this.fft.forward(re, im);
    const norm = 4 / n;
    let s = 0;
    for (let k = this.lo; k <= this.hi; k++) {
      const raw = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * norm;
      // 定常な雑音 (マイクのヒス・ハム・空調) を差し引く。小音量のマイク入力で
      // 雑音の揺らぎがフラックスに化けるのを防ぐ
      const f = this.floor[k];
      this.floor[k] = f + (raw - f) * (raw < f ? this.aDown : this.aUp);
      const m = Math.max(0, raw - this.denoise * this.floor[k]);
      const l = Math.log1p(100 * m);
      const d = l - this.prevLog[k];
      if (d > 0) s += d;
      this.prevLog[k] = l;
    }
    return s / (this.hi - this.lo + 1);
  }
}

/**
 * ビート信号: 3 つの手がかりをそれぞれ適応 z-score 化し、最も強いものを採る。閾値を超えたら即オンセット。
 *  - 低域アタック (時間領域, ≒2.7ms)      : キック・ベース
 *  - 短窓スペクトルフラックス (512)         : 打撃的なアタック全般 (マリンバ等も)
 *  - 長窓スペクトルフラックス (2048)        : アタックの柔らかいレガートの音程変化 (金管等)
 */
import type { Frame } from '../types';

/** 指数移動平均と平均絶対偏差による適応 z-score */
class AdaptiveNorm {
  // 特徴量は非負でベースラインが 0 付近なので 0 から始める
  private mean = 0;
  private dev: number;
  private elapsed = 0;
  constructor(private tau: number, private floor: number) {
    this.dev = floor;
  }
  update(x: number, dt: number): number {
    const d = Math.max(this.dev, this.floor);
    const z = (x - this.mean) / d;
    const xc = Math.min(x, this.mean + 6 * d); // スパイクで統計が引っ張られすぎないように
    this.elapsed += dt;
    const tau = Math.min(this.tau, 0.3 + this.elapsed); // 開始直後は速く順応
    const a = 1 - Math.exp(-dt / tau);
    this.mean += a * (xc - this.mean);
    this.dev += a * (Math.abs(xc - this.mean) - this.dev);
    return z;
  }
}

const clipZ = (z: number) => Math.min(10, Math.max(0, z));
const REFRACTORY = 0.1;

export class OnsetDetector {
  private normT = new AdaptiveNorm(3, 0.05);
  private normF = new AdaptiveNorm(3, 0.01);
  private normG = new AdaptiveNorm(3, 0.005);
  private lastT = -1;
  private lastFluxT = -1;
  private lastTonalT = -1;
  private fz = 0;
  private gz = 0;
  private lastOnset = -Infinity;
  /** 直近のビート信号 (0..10) */
  odf = 0;
  /** 直近の各手がかり [低域アタック, 短窓, 長窓] (デバッグ用) */
  cues = [0, 0, 0];
  /** オンセットを決めた手がかりの回数 (デバッグ用) */
  cueCounts = [0, 0, 0];
  threshold = 3.5;

  /** オンセットがあれば強さ (0..1) を返す */
  process(f: Frame, sensitivity: number): number | null {
    const dt = this.lastT < 0 ? 0.003 : Math.min(0.05, Math.max(0, f.t - this.lastT));
    this.lastT = f.t;
    const tz = this.normT.update(f.rise + 0.5 * f.trans, dt);
    if (f.flux !== null) {
      const dtF = this.lastFluxT < 0 ? dt : Math.min(0.05, Math.max(0, f.t - this.lastFluxT));
      this.lastFluxT = f.t;
      this.fz = this.normF.update(f.flux, dtF);
    }
    if (f.tonalFlux !== null) {
      const dtG = this.lastTonalT < 0 ? dt : Math.min(0.1, Math.max(0, f.t - this.lastTonalT));
      this.lastTonalT = f.t;
      this.gz = this.normG.update(f.tonalFlux, dtG);
    }
    // 3 つの手がかりのうち最も強いものを採る。平均だと、手がかりが欠ける曲
    // (ドラムなしで低域が静か・アタックが柔らかく音程だけ変わる等) で検出できなくなる
    const cues = [clipZ(tz), clipZ(this.fz), clipZ(this.gz)];
    this.odf = Math.max(cues[0], cues[1], cues[2]);
    this.cues = cues;
    this.threshold = 3.5 / sensitivity;
    if (this.odf > this.threshold && f.t - this.lastOnset > REFRACTORY) {
      this.lastOnset = f.t;
      this.cueCounts[cues.indexOf(this.odf)]++;
      return Math.min(1, this.odf / 10);
    }
    return null;
  }
}

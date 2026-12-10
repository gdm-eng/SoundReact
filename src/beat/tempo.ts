/**
 * 長期 (〜12 秒) のテンポ・拍位置の推定。
 * - ビート信号を 200 Hz で蓄積し、0.5 秒ごとに自己相関 + 倍音 comb + 対数正規 prior でテンポ推定
 * - 拍位置は comb で推定した位置へ緩やかに寄せ、さらにオンセットで PLL 的に微修正
 */
export const MIN_BPM = 60;
export const MAX_BPM = 200;

export class TempoTracker {
  readonly rate = 200;
  readonly len = 200 * 12;
  private odf = new Float32Array(this.len);
  private w = 0;
  private count = 0;
  private binEnd = -1;
  private binOdf = 0;
  private lastCommitEnd = 0;
  private lastEstimateCount = 0;
  private candPeriod = 0;
  private candStreak = 0;
  private lastT = 0;

  /** 拍周期 [s] (0 = 未推定) */
  period = 0;
  /** 0..1 */
  conf = 0;
  /** 直近 (現在以前) の拍の時刻 */
  anchor = 0;

  /** デバッグ用: MIN_BPM..MAX_BPM のスコア曲線 */
  scoreCurve = new Float32Array(0);
  scoreCurveBpm: number[] = [];

  get bpm(): number {
    return this.period > 0 ? 60 / this.period : 0;
  }

  push(t: number, odf: number): void {
    const dt = 1 / this.rate;
    if (this.binEnd < 0 || t - this.binEnd > 1) this.binEnd = t + dt;
    while (t >= this.binEnd) {
      this.odf[this.w] = this.binOdf;
      this.w = (this.w + 1) % this.len;
      this.count++;
      this.lastCommitEnd = this.binEnd;
      this.binOdf = 0;
      this.binEnd += dt;
    }
    if (odf > this.binOdf) this.binOdf = odf;
    this.lastT = t;
    if (this.period > 0) while (this.anchor + this.period <= t) this.anchor += this.period;
    if (this.count - this.lastEstimateCount >= this.rate / 2 && this.count >= this.rate * 4) {
      this.lastEstimateCount = this.count;
      this.estimate();
    }
  }

  /** k サンプル前 (0 = 最新) */
  private ago(k: number): number {
    return this.odf[(this.w - 1 - k + this.len * 2) % this.len];
  }

  private estimate(): void {
    const n = Math.min(this.count, this.len);
    const x = new Float32Array(n);
    let mean = 0;
    for (let i = 0; i < n; i++) {
      x[i] = this.ago(n - 1 - i);
      mean += x[i];
    }
    mean /= n;
    for (let i = 0; i < n; i++) x[i] -= mean;

    const minLag = Math.floor((this.rate * 60) / MAX_BPM);
    const maxLag = Math.ceil((this.rate * 60) / MIN_BPM);
    const maxAc = Math.min(maxLag * 3, n - 1);
    const ac = new Float32Array(maxAc + 1);
    for (let l = 0; l <= maxAc; l++) {
      let s = 0;
      for (let i = l; i < n; i++) s += x[i] * x[i - l];
      ac[l] = s / (n - l);
    }
    if (ac[0] <= 1e-9) return;
    const acAt = (l: number) => (l <= maxAc ? ac[l] / ac[0] : 0);

    const scores = new Float32Array(maxLag - minLag + 1);
    let best = minLag;
    let bestScore = -Infinity;
    for (let l = minLag; l <= maxLag; l++) {
      const bpm = (60 * this.rate) / l;
      const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.6) ** 2);
      const s = (acAt(l) + 0.5 * acAt(2 * l) + 0.33 * acAt(3 * l)) * prior;
      scores[l - minLag] = s;
      if (s > bestScore) {
        bestScore = s;
        best = l;
      }
    }
    let lag = best;
    if (best > minLag && best < maxLag) {
      const a = scores[best - 1 - minLag];
      const b = scores[best - minLag];
      const c = scores[best + 1 - minLag];
      const d = a - 2 * b + c;
      if (d < 0) lag = best + (0.5 * (a - c)) / d;
    }
    this.scoreCurve = scores;
    this.scoreCurveBpm = Array.from(scores, (_, i) => (60 * this.rate) / (i + minLag));

    const target = Math.min(1, Math.max(0, (acAt(best) - 0.05) / 0.3));
    this.conf = 0.7 * this.conf + 0.3 * target;

    const cand = lag / this.rate;
    let reinit = false;
    if (this.period <= 0) {
      this.period = cand;
      reinit = true;
    } else if (Math.abs(cand / this.period - 1) < 0.04) {
      this.period = 0.85 * this.period + 0.15 * cand;
      this.candStreak = 0;
    } else {
      if (this.candPeriod > 0 && Math.abs(cand / this.candPeriod - 1) < 0.04) this.candStreak++;
      else this.candStreak = 1;
      this.candPeriod = cand;
      if (this.candStreak >= 3) {
        this.period = cand;
        this.candStreak = 0;
        reinit = true;
      }
    }
    this.estimatePhase(x, reinit);
  }

  /** comb で直近拍位置を推定し、グリッドを寄せる */
  private estimatePhase(x: Float32Array, reinit: boolean): void {
    const n = x.length;
    const P = this.period * this.rate;
    let best = 0;
    let bestPhi = 0;
    for (let phi = 0; phi < Math.floor(P); phi++) {
      let s = 0;
      let wgt = 1;
      for (let k = 0; ; k++) {
        const idx = Math.round(phi + k * P);
        if (idx + 1 >= n) break;
        const i = n - 1 - idx;
        s += wgt * (x[i] + 0.5 * (x[i - 1] + x[Math.min(n - 1, i + 1)]));
        wgt *= 0.9;
      }
      if (s > best) {
        best = s;
        bestPhi = phi;
      }
    }
    const est = this.lastCommitEnd - (bestPhi + 0.5) / this.rate;
    if (reinit) {
      this.anchor = est;
    } else {
      let err = (est - this.anchor) % this.period;
      if (err > this.period / 2) err -= this.period;
      if (err < -this.period / 2) err += this.period;
      this.anchor += 0.25 * err;
    }
    while (this.anchor > this.lastT) this.anchor -= this.period;
    while (this.anchor + this.period <= this.lastT) this.anchor += this.period;
  }

  /** オンセットによる PLL 微修正 */
  onOnset(t: number, strength: number): void {
    if (this.period <= 0 || this.conf < 0.15) return;
    const k = Math.round((t - this.anchor) / this.period);
    const err = t - (this.anchor + k * this.period);
    if (Math.abs(err) > 0.1 * this.period) return;
    const g = 0.12 * Math.min(1, strength);
    this.anchor += g * err;
    this.period = Math.min(1, Math.max(0.3, this.period + 0.05 * g * err));
    while (this.anchor > this.lastT) this.anchor -= this.period;
  }

  /** 時刻 t 以前で最も新しい拍の時刻 */
  beatAtOrBefore(t: number): number | null {
    if (this.period <= 0) return null;
    return this.anchor + Math.floor((t - this.anchor) / this.period) * this.period;
  }
}

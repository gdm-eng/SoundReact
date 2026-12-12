/**
 * 出力オフセットの自動調整: デモをスピーカーで鳴らしてマイクで拾い、
 * 拍を鳴らした時刻から検出されるまでの遅れ (往復遅延) を測る。
 */

/** 自動調整で鳴らすデモのテンポ。拍の間隔 (750ms) より短い遅延しか一意に測れないので遅めにする */
export const CALIB_BPM = 80;
/** 自動ゲイン調整などが落ち着くまで待つ時間 [s] */
export const CALIB_WARMUP = 3;
/** 測定する時間 [s] */
export const CALIB_DURATION = 8;
/** 折り畳んだビート信号のピークが平均の何倍未満なら失敗とする (拍と無関係なら ≒1) */
export const CALIB_MIN_PEAK_RATIO = 2;

export interface LagResult {
  /** 鳴らしてから検出されるまでの遅れ [s] (0 ≤ lag < 拍の間隔) */
  lag: number;
  /** 折り畳んだビート信号のピーク / 平均 */
  peakRatio: number;
}

/**
 * ビート信号 (odf) を拍の間隔で折り畳んで平均し (エポック平均)、最も強くなる遅れを返す。
 * 小音量のマイクでは誤検出のオンセットが多いので、オンセットではなく連続値を平均して雑音を打ち消す。
 */
export function estimateLag(samples: { t: number; v: number }[], start: number, period: number): LagResult | null {
  if (samples.length < 100) return null;
  const binSec = 0.002;
  const nBins = Math.round(period / binSec);
  const sum = new Float64Array(nBins);
  const cnt = new Float64Array(nBins);
  for (const s of samples) {
    const lag = ((((s.t - start) % period) + period) % period);
    const b = Math.floor(lag / binSec) % nBins;
    sum[b] += s.v;
    cnt[b]++;
  }
  const mean = new Float64Array(nBins);
  let total = 0;
  let used = 0;
  for (let i = 0; i < nBins; i++) {
    if (cnt[i] > 0) {
      mean[i] = sum[i] / cnt[i];
      total += mean[i];
      used++;
    }
  }
  if (used < nBins / 2 || total <= 0) return null;
  // ±4ms で平滑化してピークを探す
  const half = 2;
  let best = -1;
  let bestBin = 0;
  for (let i = 0; i < nBins; i++) {
    let v = 0;
    for (let j = -half; j <= half; j++) v += mean[(i + j + nBins) % nBins];
    v /= 2 * half + 1;
    if (v > best) {
      best = v;
      bestBin = i;
    }
  }
  return { lag: (bestBin + 0.5) * binSec, peakRatio: best / (total / used) };
}

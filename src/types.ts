/** AudioWorklet から 1 レンダリング量子(通常 128 サンプル)ごとに送られる特徴量 */
export interface Frame {
  /** ブロック末尾の AudioContext 時刻 [s] */
  t: number;
  /** 低域エンベロープのブロック間上昇量 (log) — 最速のアタック指標 */
  rise: number;
  /** 低域エンベロープの背景レベルに対する突出度 (log) */
  trans: number;
  /** スペクトルフラックス (FFT フレームが無いブロックは null) */
  flux: number | null;
  /** 長窓 (2048) のスペクトルフラックス (80 Hz – 4 kHz)。音程変化の検出用 (null = フレーム無し) */
  tonalFlux: number | null;
}

export interface BeatEvent {
  time: number;
  source: 'pred' | 'react';
}

/**
 * 出力タイミング制御。
 *  - テンポが確定していれば、予測した拍の時刻 + offset で発火 (offset < 0 なら音より先に出せる)
 *  - 未確定の間は、検出したオンセットを発生時刻 + offset に表示
 */
import type { BeatEvent } from '../types';
import type { TempoTracker } from './tempo';

/** これ以上の信頼度で予測ビートに切替え、PRED_CONF_EXIT を下回るまで維持する (行ったり来たりを防ぐ) */
export const PRED_CONF = 0.3;
const PRED_CONF_EXIT = 0.15;

export class Scheduler {
  private queue: number[] = [];
  private lastPredTime = -Infinity;
  private lastReact = -Infinity;
  mode: 'pred' | 'react' = 'react';
  /** デバッグ表示用: 発火したビート */
  fired: BeatEvent[] = [];

  pushOnset(time: number): void {
    this.queue.push(time);
  }

  tick(now: number, offsetMs: number, tempo: TempoTracker, out: (ev: BeatEvent) => void): void {
    const offset = offsetMs / 1000;
    const enter = this.mode === 'pred' ? PRED_CONF_EXIT : PRED_CONF;
    this.mode = tempo.period > 0 && tempo.conf >= enter ? 'pred' : 'react';

    let i = 0;
    for (; i < this.queue.length && this.queue[i] + offset <= now; i++) {
      const t = this.queue[i];
      if (this.mode === 'react' && t - this.lastReact > 0.25) {
        this.lastReact = t;
        this.emit(out, { time: t, source: 'react' });
      }
    }
    if (i > 0) this.queue.splice(0, i);

    if (this.mode === 'pred') {
      const bt = tempo.beatAtOrBefore(now - offset);
      if (bt !== null && bt - this.lastPredTime > tempo.period * 0.5) {
        this.lastPredTime = bt;
        // 予測モードに入った直後などで、とうに過ぎた拍は出さない
        if (now - offset - bt < 0.1) this.emit(out, { time: bt, source: 'pred' });
      }
    }
  }

  private emit(out: (ev: BeatEvent) => void, ev: BeatEvent): void {
    out(ev);
    this.fired.push(ev);
    if (this.fired.length > 64) this.fired.shift();
  }
}

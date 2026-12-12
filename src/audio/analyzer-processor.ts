/**
 * AudioWorklet: 128 サンプルごとに、自動ゲイン調整のあと時間領域のアタックと短窓/長窓スペクトルフラックスを計算し main へ送る。
 */
import { AutoGain, LowAttack, SpectralFlux } from '../dsp/features';
import type { Frame } from '../types';

class AnalyzerProcessor extends AudioWorkletProcessor {
  private agc = new AutoGain(sampleRate);
  private attack = new LowAttack(sampleRate);
  private flux = new SpectralFlux(sampleRate);
  private tonal = new SpectralFlux(sampleRate, 2048, 256, 80, 4000, 0);
  private mono = new Float32Array(128);

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const n = input[0].length;
    if (this.mono.length !== n) this.mono = new Float32Array(n);
    const mono = this.mono;
    const chs = input.length;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < chs; c++) s += input[c][i];
      mono[i] = s / chs;
    }
    this.agc.process(mono);
    this.attack.process(mono);
    const frame: Frame = {
      t: (currentFrame + n) / sampleRate,
      rise: this.attack.rise,
      trans: this.attack.trans,
      flux: this.flux.push(mono),
      tonalFlux: this.tonal.push(mono),
    };
    this.port.postMessage(frame);
    return true;
  }
}

registerProcessor('soundreact-analyzer', AnalyzerProcessor);

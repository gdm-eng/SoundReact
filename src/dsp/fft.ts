/** 依存なしの in-place radix-2 FFT (AudioWorklet 内で使用) */
export class FFT {
  readonly n: number;
  private readonly cosT: Float32Array;
  private readonly sinT: Float32Array;
  private readonly rev: Uint32Array;

  constructor(n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size must be a power of 2: ${n}`);
    this.n = n;
    const half = n >> 1;
    this.cosT = new Float32Array(half);
    this.sinT = new Float32Array(half);
    for (let i = 0; i < half; i++) {
      this.cosT[i] = Math.cos((2 * Math.PI * i) / n);
      this.sinT[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1);
      this.rev[i] = r;
    }
  }

  /** 順変換 (twiddle e^{-2πik/n}) */
  forward(re: Float32Array, im: Float32Array): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const cosT = this.cosT;
    const sinT = this.sinT;
    for (let size = 2; size <= n; size <<= 1) {
      const halfSize = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < halfSize; j++, k += step) {
          const a = i + j;
          const l = a + halfSize;
          const c = cosT[k];
          const s = sinT[k];
          const tre = re[l] * c + im[l] * s;
          const tim = im[l] * c - re[l] * s;
          re[l] = re[a] - tre;
          im[l] = im[a] - tim;
          re[a] += tre;
          im[a] += tim;
        }
      }
    }
  }
}

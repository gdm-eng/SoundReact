/** 動作確認用のドラムループ (4/4, キック/スネア/ハット) を合成する */
/** @param offbeats 裏拍 (8 分のハイハット・3 拍目裏のキック) も鳴らすか。自動調整では拍だけにして測定を一意にする */
export function createDemoLoop(ctx: AudioContext, bpm = 124, bars = 2, offbeats = true): AudioBuffer {
  const sr = ctx.sampleRate;
  const beat = 60 / bpm;
  const len = Math.round(beat * 4 * bars * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

  const add = (t: number, dur: number, fn: (x: number) => number) => {
    const s0 = Math.round(t * sr);
    const n = Math.round(dur * sr);
    for (let i = 0; i < n && s0 + i < len; i++) out[s0 + i] += fn(i / sr);
  };
  const kick = (t: number, g: number) => {
    let ph = 0;
    add(t, 0.35, (x) => {
      const f = 45 + 110 * Math.exp(-x / 0.03);
      ph += (2 * Math.PI * f) / sr;
      return g * Math.sin(ph) * Math.exp(-x / 0.12);
    });
  };
  const snare = (t: number, g: number) =>
    add(t, 0.25, (x) => g * (0.7 * rnd() * Math.exp(-x / 0.06) + 0.4 * Math.sin(2 * Math.PI * 190 * x) * Math.exp(-x / 0.05)));
  let prevN = 0;
  const hat = (t: number, g: number) =>
    add(t, 0.06, (x) => {
      const n = rnd();
      const h = n - prevN; // 簡易ハイパス
      prevN = n;
      return g * h * Math.exp(-x / 0.015);
    });

  for (let bar = 0; bar < bars; bar++) {
    const b0 = bar * 4 * beat;
    for (let i = 0; i < 4; i++) {
      const t = b0 + i * beat;
      kick(t, i === 0 ? 0.95 : 0.6);
      if (i === 1 || i === 3) snare(t, 0.45);
      hat(t, 0.25);
      if (offbeats) hat(t + beat / 2, 0.18);
    }
    if (offbeats) kick(b0 + 2.5 * beat, 0.45);
  }
  for (let i = 0; i < len; i++) out[i] = Math.tanh(out[i]);
  return buf;
}

/**
 * ジャズ風ループ (スウィング 4/4)。拍は主にライドとウォーキングベースが担い、キックはほぼ鳴らない。
 * ピアノとスネアのコンピングが裏拍に強いアクセントを入れる (拍検出を惑わせる要素)。
 */
export function createJazzLoop(ctx: AudioContext, bpm = 150, bars = 16): AudioBuffer {
  const sr = ctx.sampleRate;
  const beat = 60 / bpm;
  const swing = beat * (2 / 3); // スウィングの裏
  const len = Math.round(beat * 4 * bars * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const noise = () => rand() * 2 - 1;

  const add = (t: number, dur: number, fn: (x: number) => number) => {
    const s0 = Math.round(t * sr);
    const n = Math.round(dur * sr);
    for (let i = 0; i < n; i++) out[(((s0 + i) % len) + len) % len] += fn(i / sr); // ループ先頭へ回り込ませる
  };
  // 人間らしいタイミングの揺れ (±15ms)
  const hum = () => (rand() - 0.5) * 0.03;
  const attack = (x: number, a: number) => Math.min(1, x / a);

  // ライド: 非整数倍音の金属音 + ノイズ、長い余韻
  const RIDE = [3150, 4410, 5230, 6890, 8120];
  const ride = (t: number, g: number) =>
    add(t, 1.2, (x) => {
      let s = 0;
      for (const f of RIDE) s += Math.sin(2 * Math.PI * f * x);
      return g * attack(x, 0.001) * (0.12 * s * Math.exp(-x / 0.7) + 0.35 * noise() * Math.exp(-x / 0.05));
    });
  // ウォーキングベース: 柔らかいアタックの撥弦、レガート
  const bass = (t: number, f: number, g: number) =>
    add(t, beat * 1.1, (x) => {
      const env = attack(x, 0.012) * Math.exp(-x / 0.45);
      return g * env * (Math.sin(2 * Math.PI * f * x) + 0.5 * Math.sin(4 * Math.PI * f * x) + 0.2 * Math.sin(6 * Math.PI * f * x));
    });
  const pedalHat = (t: number, g: number) => add(t, 0.04, (x) => g * noise() * Math.exp(-x / 0.008));
  const featherKick = (t: number, g: number) => add(t, 0.15, (x) => g * Math.sin(2 * Math.PI * 55 * x) * Math.exp(-x / 0.06));
  const chord = (t: number, root: number, g: number) => {
    const fs = [root, root * 1.26, root * 1.5, root * 1.89];
    add(t, 0.9, (x) => {
      let s = 0;
      for (const f of fs) s += Math.sin(2 * Math.PI * f * x) + 0.3 * Math.sin(4 * Math.PI * f * x);
      return g * attack(x, 0.004) * Math.exp(-x / 0.35) * s * 0.25;
    });
  };
  const snare = (t: number, g: number) =>
    add(t, 0.15, (x) => g * (noise() * Math.exp(-x / 0.04) + 0.4 * Math.sin(2 * Math.PI * 200 * x) * Math.exp(-x / 0.03)));

  // ウォーキングライン (F ブルース風に半音/全音で動く)
  const SCALE = [43.65, 49, 55, 58.27, 65.41, 73.42, 77.78, 87.31, 98, 110];
  let idx = 4;
  for (let bar = 0; bar < bars; bar++) {
    const b0 = bar * 4 * beat;
    for (let i = 0; i < 4; i++) {
      const t = b0 + i * beat + hum();
      // ding, ding-ga, ding, ding-ga
      ride(t, i % 2 === 1 ? 0.28 : 0.22);
      if (i % 2 === 1) ride(t + swing, 0.16);
      idx = Math.max(0, Math.min(SCALE.length - 1, idx + (rand() < 0.5 ? -1 : 1) * (rand() < 0.7 ? 1 : 2)));
      bass(t, SCALE[idx], 0.45);
      if (i % 2 === 1) pedalHat(t, 0.15);
      featherKick(t, 0.06);
    }
    // コンピング: 小節あたり 1〜3 個、主にスウィングの裏に強く
    const hits = 1 + Math.floor(rand() * 3);
    for (let h = 0; h < hits; h++) {
      const pos = Math.floor(rand() * 4) * beat + (rand() < 0.75 ? swing : 0);
      chord(b0 + pos, 220 + Math.floor(rand() * 4) * 30, 0.5 + rand() * 0.3);
      if (rand() < 0.5) snare(b0 + pos, 0.25 + rand() * 0.25);
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < len; i++) out[i] = Math.tanh((out[i] / peak) * 1.2) * 0.8;
  return buf;
}

/** 選択できるデモ音源 */
export const DEMOS: Record<string, { label: string; bpm: number; make: (ctx: AudioContext, bpm: number) => AudioBuffer }> = {
  drums: { label: 'ドラム', bpm: 124, make: createDemoLoop },
  jazz: { label: 'ジャズ', bpm: 150, make: createJazzLoop },
  brass: { label: '金管 (ドラムなし)', bpm: 96, make: createBrassLoop },
  marimba: { label: 'マリンバ (ドラムなし)', bpm: 132, make: createMarimbaLoop },
};

/** ループ合成の共通部品 */
function loopCanvas(ctx: AudioContext, bpm: number, bars: number, seed: number) {
  const sr = ctx.sampleRate;
  const beat = 60 / bpm;
  const len = Math.round(beat * 4 * bars * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return {
    sr,
    beat,
    rand,
    /** 人間らしいタイミングの揺れ (±ms) */
    hum: (ms: number) => (rand() - 0.5) * 2 * (ms / 1000),
    /** t 秒から dur 秒間、fn(経過秒) を加算 (ループ先頭へ回り込む) */
    add(t: number, dur: number, fn: (x: number) => number) {
      const s0 = Math.round(t * sr);
      const n = Math.round(dur * sr);
      for (let i = 0; i < n; i++) out[(((s0 + i) % len) + len) % len] += fn(i / sr);
    },
    finish(): AudioBuffer {
      let peak = 1e-9;
      for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
      for (let i = 0; i < len; i++) out[i] = Math.tanh((out[i] / peak) * 1.2) * 0.8;
      return buf;
    },
  };
}

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/**
 * 金管アンサンブル風 (ドラムなし)。トランペットの旋律 + トロンボーンの和声 + チューバ (1, 3 拍の 2 分音符)。
 * アタックが柔らかく (30〜50ms)、レガートで音程だけが変わる箇所が多い。
 */
export function createBrassLoop(ctx: AudioContext, bpm = 96, bars = 16): AudioBuffer {
  const c = loopCanvas(ctx, bpm, bars, 11);
  const { beat, rand } = c;
  /** 倍音の多い持続音。柔らかい立ち上がり、ビブラート、最後に短いリリース */
  const brass = (t: number, dur: number, hz: number, g: number, atk: number) => {
    const rel = 0.04;
    let ph = 0;
    c.add(t, dur + rel, (x) => {
      const env = (x < atk ? 0.5 - 0.5 * Math.cos((Math.PI * x) / atk) : 1) * (x > dur ? Math.max(0, 1 - (x - dur) / rel) : 1);
      const vib = x > 0.2 ? 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * x) : 1;
      ph += (2 * Math.PI * hz * vib) / c.sr;
      let s = 0;
      for (let n = 1; n <= 6; n++) s += (Math.sin(n * ph) / n) * Math.exp(-(n - 1) * (1.2 - env) * 0.6);
      return g * env * s;
    });
  };
  // B♭ メジャー
  const SCALE = [0, 2, 4, 5, 7, 9, 11];
  const deg = (d: number, base: number) => base + 12 * Math.floor(d / 7) + SCALE[((d % 7) + 7) % 7];
  // リズム型 (拍単位の長さの列)
  const RHYTHMS = [[1], [0.5, 0.5], [0.75, 0.25], [2], [1], [0.5, 0.5]];
  let d = 4;
  let pos = 0; // 拍
  const total = bars * 4;
  while (pos < total) {
    const r = RHYTHMS[Math.floor(rand() * RHYTHMS.length)];
    for (const len of r) {
      if (pos >= total) break;
      d = Math.max(0, Math.min(9, d + Math.round((rand() - 0.5) * 4)));
      const onBeat = Math.abs(pos - Math.round(pos)) < 1e-6;
      const t = pos * beat + c.hum(15);
      const dur = len * beat + 0.02; // レガート: 次の音と少し重ねる
      brass(t, dur, midiHz(deg(d, 70)), onBeat ? 0.32 : 0.24, 0.03 + rand() * 0.02); // トランペット
      if (rand() < 0.5) brass(t, dur, midiHz(deg(d - 2, 58)), onBeat ? 0.22 : 0.16, 0.04); // トロンボーン (3 度下)
      pos += len;
    }
  }
  // チューバ: 1 拍目と 3 拍目の 2 分音符
  const ROOTS = [46, 41, 43, 39];
  for (let bar = 0; bar < bars; bar++) {
    const root = ROOTS[bar % ROOTS.length];
    for (const b of [0, 2]) brass((bar * 4 + b) * beat + c.hum(15), 2 * beat - 0.03, midiHz(root - (b === 2 ? 5 : 0)), 0.35, 0.05);
  }
  return c.finish();
}

/**
 * マリンバ風 (ドラムなし)。右手 8 分の旋律 + 左手 (1, 3 拍のバス、2, 4 拍の和音)。
 * 4 小節に 1 回、テンポと無関係な速さ (約 14 打/秒) のロールが入る (拍検出を惑わせる要素)。
 */
export function createMarimbaLoop(ctx: AudioContext, bpm = 132, bars = 16): AudioBuffer {
  const c = loopCanvas(ctx, bpm, bars, 23);
  const { beat, rand } = c;
  /** 音板: 基音 + 第 2 モード (約 4 倍) + 第 3 モード (約 10 倍)、マレットのクリック */
  const bar = (t: number, hz: number, g: number) => {
    const dec = 0.5 * Math.sqrt(440 / hz);
    c.add(t, Math.min(1.5, dec * 4), (x) => {
      const a = Math.min(1, x / 0.001);
      return (
        g * a *
        (Math.sin(2 * Math.PI * hz * x) * Math.exp(-x / dec) +
          0.3 * Math.sin(2 * Math.PI * hz * 3.93 * x) * Math.exp(-x / 0.12) +
          0.1 * Math.sin(2 * Math.PI * hz * 9.2 * x) * Math.exp(-x / 0.04))
      );
    });
  };
  // C メジャー
  const SCALE = [0, 2, 4, 5, 7, 9, 11];
  const deg = (d: number, base: number) => base + 12 * Math.floor(d / 7) + SCALE[((d % 7) + 7) % 7];
  const CHORDS = [0, 3, 4, 0]; // I IV V I (度数)
  let d = 7;
  for (let b = 0; b < bars; b++) {
    const root = CHORDS[b % 4];
    const rollBar = b % 4 === 3;
    for (let i = 0; i < 4; i++) {
      const t = (b * 4 + i) * beat;
      if (rollBar && i >= 2) continue;
      // 右手: 8 分
      for (const half of [0, 0.5]) {
        d = Math.max(4, Math.min(14, d + Math.round((rand() - 0.5) * 4)));
        bar(t + half * beat + c.hum(10), midiHz(deg(d, 60)), half === 0 ? 0.3 : 0.2);
      }
      // 左手
      if (i % 2 === 0) bar(t + c.hum(10), midiHz(deg(root, 36)), 0.35);
      else for (const k of [0, 2, 4]) bar(t + c.hum(10), midiHz(deg(root + k, 48)), 0.15);
    }
    if (rollBar) {
      // 3〜4 拍目: 和音のロール (約 70ms 間隔で交互に打つ)
      const t0 = (b * 4 + 2) * beat;
      for (let k = 0; t0 + k * 0.07 < t0 + 2 * beat - 0.05; k++) {
        bar(t0 + k * 0.07 + c.hum(5), midiHz(deg(root + (k % 2 ? 4 : 2), 60)), 0.14);
      }
    }
  }
  return c.finish();
}

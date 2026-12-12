import './style.css';
import processorUrl from './audio/analyzer-processor.ts?worker&url';
import { CALIB_BPM, CALIB_DURATION, CALIB_MIN_PEAK_RATIO, CALIB_WARMUP, estimateLag } from './audio/calibrate';
import { createDemoLoop, DEMOS } from './audio/demo';
import { getDisplayAudioStream, getMicStream, listAudioInputs } from './audio/input';
import { OnsetDetector } from './beat/onset';
import { Scheduler } from './beat/scheduler';
import { TempoTracker } from './beat/tempo';
import type { Frame } from './types';
import { buildSettingsPanel, OFFSET_MAX, OFFSET_MIN, SettingsStore } from './ui/settings';
import { DebugHistory, DebugView } from './viz/debug';
import { Renderer } from './viz/renderer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * 解析クロック: Worklet のフレーム時刻 (AudioContext 時間) を performance.now() に対応付ける。
 * 到着遅延が最小のフレームを基準にし、「今、解析が到達している音声時刻」を連続値で得る。
 */
class AnalysisClock {
  private offset = Infinity;
  observe(t: number): void {
    const o = performance.now() / 1000 - t;
    if (o < this.offset) this.offset = o;
    else this.offset += (o - this.offset) * 0.001;
  }
  now(): number {
    return Number.isFinite(this.offset) ? performance.now() / 1000 - this.offset : 0;
  }
}

const settings = new SettingsStore();
buildSettingsPanel($('settings'), settings, { calibrateOffset: () => void calibrateOffset() });

const renderer = new Renderer($('viz'));
const debugCanvas = $<HTMLCanvasElement>('debug');
const debugView = new DebugView(debugCanvas);

// 解析状態は AudioContext の時刻 (セッションごとに 0 から始まる) に依存するので、入力の開始/切替ごとに作り直す
let clock = new AnalysisClock();
let onset = new OnsetDetector();
let tempo = new TempoTracker();
let scheduler = new Scheduler();
let history = new DebugHistory();

function resetAnalysis(): void {
  clock = new AnalysisClock();
  onset = new OnsetDetector();
  tempo = new TempoTracker();
  scheduler = new Scheduler();
  history = new DebugHistory();
}

let session: { ctx: AudioContext; stream: MediaStream | null; node: AudioWorkletNode } | null = null;
let demoStart = 0;
let demoBpm = 0;
function setStatus(text: string, cls = ''): void {
  const el = $('status');
  el.textContent = text;
  el.className = cls;
}

function onFrame(f: Frame): void {
  clock.observe(f.t);
  const strength = onset.process(f, settings.values.sensitivity);
  if (strength !== null) {
    history.addOnset(f.t);
    scheduler.pushOnset(f.t);
    tempo.onOnset(f.t, strength);
  }
  tempo.push(f.t, onset.odf);
  calibOdf?.push({ t: f.t, v: onset.odf });
  history.push(f.t, onset.odf);
}

interface DemoOptions {
  /** デモをスピーカーで鳴らし、解析はマイクで拾った音で行う */
  loopback?: boolean;
  demoKey?: string;
  bpm?: number;
  /** demoKey の代わりに使う音源 */
  demo?: { label: string; bpm: number; make: (ctx: AudioContext, bpm: number) => AudioBuffer };
}

async function start(kind: 'mic' | 'display' | 'demo', opts: DemoOptions = {}): Promise<boolean> {
  await stop();
  resetAnalysis();
  try {
    setStatus('入力を取得中…');
    // ?loopback: デモ再生ボタンでもマイクで解析する (マイク入力の検証用)
    const loopback = kind === 'demo' && (opts.loopback ?? new URLSearchParams(location.search).has('loopback'));
    const stream =
      kind === 'mic' || loopback
        ? await getMicStream($<HTMLSelectElement>('sel-device').value || undefined)
        : kind === 'display'
          ? await getDisplayAudioStream()
          : null;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(processorUrl);
    let src: AudioNode | null = stream ? ctx.createMediaStreamSource(stream) : null;
    let label = stream ? (stream.getAudioTracks()[0]?.label ?? '') : '';
    if (kind === 'demo') {
      const bs = ctx.createBufferSource();
      const demo = opts.demo ?? DEMOS[opts.demoKey ?? $<HTMLSelectElement>('sel-demo').value] ?? DEMOS.drums;
      // ?bpm=240 でデモのテンポを変えられる (検証用)
      demoBpm = opts.bpm ?? (Number(new URLSearchParams(location.search).get('bpm')) || demo.bpm);
      label = `デモ: ${demo.label} ${demoBpm} BPM${loopback ? ' (マイクで解析)' : ''}`;
      bs.buffer = demo.make(ctx, demoBpm);
      bs.loop = true;
      bs.connect(ctx.destination); // デモは音も鳴らす
      // 開始時刻を確定させておく (開発時の拍位置の検証で、正解の拍グリッドの基準にする)
      demoStart = ctx.currentTime + 0.1;
      bs.start(demoStart);
      src ??= bs;
    }
    if (!src) throw new Error('入力がありません');
    const node = new AudioWorkletNode(ctx, 'soundreact-analyzer', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    node.port.onmessage = (e: MessageEvent<Frame>) => onFrame(e.data);
    // 出力を無音で destination に繋ぎ、グラフを確実に駆動させる (音はスピーカーに戻さない)
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(node).connect(mute).connect(ctx.destination);
    await ctx.resume();
    stream?.getAudioTracks()[0]?.addEventListener('ended', () => void stop());
    session = { ctx, stream, node };
    setStatus(`解析中: ${label}`, 'live');
    $<HTMLButtonElement>('btn-stop').disabled = false;
    if (kind === 'mic' || loopback) void refreshDevices();
    return true;
  } catch (err) {
    console.error(err);
    setStatus(`エラー: ${(err as Error).message}`, 'error');
    return false;
  }
}

/** 自動調整中に集めるオンセット (自動調整中以外は null) */
let calibOdf: { t: number; v: number }[] | null = null;
/** 直近の自動調整の詳細 (開発時の確認用) */
let lastCalib: unknown = null;

/**
 * 出力オフセットの自動調整: ドラムのデモをスピーカーで鳴らしてマイクで拾い、往復遅延を測る。
 * マイクが音を拾って解析するまでの遅れ (= 往復遅延 − スピーカーから音が出るまでの遅れ) だけ先出しする。
 */
async function calibrateOffset(): Promise<void> {
  if (!(await start('demo', {
      loopback: true,
      bpm: CALIB_BPM,
      demo: { label: '自動調整用ドラム', bpm: CALIB_BPM, make: (ctx, bpm) => createDemoLoop(ctx, bpm, 2, false) },
    }))) return;
  const s = session;
  if (!s) return;
  const total = CALIB_WARMUP + CALIB_DURATION;
  const t0 = performance.now();
  calibOdf = null;
  while (session === s) {
    const el = (performance.now() - t0) / 1000;
    if (el >= total) break;
    if (el >= CALIB_WARMUP && !calibOdf) calibOdf = [];
    setStatus(`自動調整中… 残り ${Math.ceil(total - el)} 秒 (デモを鳴らしてマイクで拾っています)`, 'live');
    await new Promise((r) => setTimeout(r, 250));
  }
  const samples = calibOdf;
  calibOdf = null;
  if (session !== s || !samples) return; // 途中で停止・切替された
  const outLatency = s.ctx.outputLatency || s.ctx.baseLatency || 0;
  const r = estimateLag(samples, demoStart, 60 / CALIB_BPM);
  lastCalib = { result: r, demoStart, outLatency };
  await stop();
  if (!r || r.peakRatio < CALIB_MIN_PEAK_RATIO) {
    setStatus('自動調整できませんでした: マイクに音が十分届いていないようです。音量を上げるかマイクを近づけて、もう一度試してください', 'error');
    return;
  }
  const offsetMs = Math.round(-(r.lag - outLatency) * 1000);
  const clamped = Math.max(OFFSET_MIN, Math.min(OFFSET_MAX, offsetMs));
  settings.set('offsetMs', clamped);
  setStatus(
    `出力オフセットを ${clamped} ms に設定しました (往復遅延 ${Math.round(r.lag * 1000)} ms・出力遅延 ${Math.round(outLatency * 1000)} ms・確かさ ${r.peakRatio.toFixed(1)})`,
  );
}

async function stop(): Promise<void> {
  if (!session) return;
  const s = session;
  session = null;
  s.node.port.onmessage = null;
  s.stream?.getTracks().forEach((t) => t.stop());
  await s.ctx.close().catch(() => {});
  resetAnalysis();
  setStatus('停止中');
  $<HTMLButtonElement>('btn-stop').disabled = true;
}

async function refreshDevices(): Promise<void> {
  const sel = $<HTMLSelectElement>('sel-device');
  const cur = sel.value;
  const devs = await listAudioInputs();
  sel.innerHTML = '<option value="">既定のマイク</option>';
  for (const d of devs) {
    if (!d.deviceId || d.deviceId === 'default') continue;
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || `入力 ${sel.options.length}`;
    sel.appendChild(o);
  }
  sel.value = cur;
}

$('btn-mic').addEventListener('click', () => void start('mic'));
$('btn-display').addEventListener('click', () => void start('display'));
{
  const sel = $<HTMLSelectElement>('sel-demo');
  for (const [key, d] of Object.entries(DEMOS)) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = d.label;
    sel.appendChild(o);
  }
  // ?demo=brass で初期選択 (検証用)
  sel.value = new URLSearchParams(location.search).get('demo') ?? 'drums';
}
$('btn-demo').addEventListener('click', () => void start('demo'));
$('btn-stop').addEventListener('click', () => void stop());
$('btn-settings').addEventListener('click', () => {
  $('settings').classList.toggle('hidden');
  requestAnimationFrame(resize);
});

settings.onChange((key) => {
  if (key === 'showDebug') applyDebugVisibility();
});

function applyDebugVisibility(): void {
  debugCanvas.classList.toggle('hidden', !settings.values.showDebug);
  requestAnimationFrame(resize);
}

function resize(): void {
  renderer.resize();
  if (settings.values.showDebug) debugView.resize();
}
window.addEventListener('resize', resize);
applyDebugVisibility();
resize();

function loop(): void {
  const now = clock.now();
  if (session) scheduler.tick(now, settings.values.offsetMs, tempo, () => renderer.beat());
  renderer.draw(tempo.bpm, !!session);
  if (settings.values.showDebug) {
    debugView.draw(history, onset.threshold, tempo, scheduler, now, settings.values.offsetMs);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

if (import.meta.env.DEV) {
  // 開発時のみ: コンソールから内部状態を確認できるように
  (window as unknown as Record<string, unknown>).__sr = {
    get tempo() { return tempo; },
    get onset() { return onset; },
    get scheduler() { return scheduler; },
    get history() { return history; },
    get demoStart() { return demoStart; },
    get demoBpm() { return demoBpm; },
    get lastCalib() { return lastCalib; },
    settings,
  };
}

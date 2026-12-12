export interface Settings {
  offsetMs: number;
  sensitivity: number;
  showDebug: boolean;
}

export const DEFAULTS: Settings = {
  offsetMs: 0,
  sensitivity: 1.0,
  showDebug: false,
};

type Field =
  | { key: 'offsetMs' | 'sensitivity'; label: string; type: 'range'; min: number; max: number; step: number; unit?: string; hint?: string }
  | { key: 'showDebug'; label: string; type: 'checkbox'; hint?: string };

const FIELDS: Field[] = [
  { key: 'offsetMs', label: '出力オフセット', type: 'range', min: -500, max: 300, step: 1, unit: 'ms', hint: '負: テンポ予測で先出し / 正: 遅らせて表示' },
  { key: 'sensitivity', label: '感度', type: 'range', min: 0.4, max: 2.5, step: 0.05 },
  { key: 'showDebug', label: 'デバッグ表示', type: 'checkbox' },
];

const STORAGE_KEY = 'soundreact.settings.v1';

export class SettingsStore {
  values: Settings;
  private listeners: ((key: keyof Settings) => void)[] = [];

  constructor() {
    let saved: Partial<Settings> = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    } catch {
      /* ignore */
    }
    // 以前の版の設定項目は捨てる
    this.values = {
      offsetMs: typeof saved.offsetMs === 'number' ? saved.offsetMs : DEFAULTS.offsetMs,
      sensitivity: typeof saved.sensitivity === 'number' ? saved.sensitivity : DEFAULTS.sensitivity,
      showDebug: typeof saved.showDebug === 'boolean' ? saved.showDebug : DEFAULTS.showDebug,
    };
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.values[key] = value;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    for (const l of this.listeners) l(key);
  }

  onChange(fn: (key: keyof Settings) => void): void {
    this.listeners.push(fn);
  }
}

export function buildSettingsPanel(container: HTMLElement, store: SettingsStore): void {
  for (const f of FIELDS) {
    const row = document.createElement('label');
    row.className = 'field';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.label;
    row.appendChild(name);
    if (f.type === 'range') {
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(f.min);
      input.max = String(f.max);
      input.step = String(f.step);
      const val = document.createElement('span');
      val.className = 'val';
      const sync = () => {
        const v = store.values[f.key];
        input.value = String(v);
        val.textContent = `${Number.isInteger(f.step) ? v : v.toFixed(2)}${f.unit ?? ''}`;
      };
      input.addEventListener('input', () => {
        store.set(f.key, Number(input.value));
        sync();
      });
      sync();
      row.append(input, val);
    } else {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = store.values[f.key];
      cb.addEventListener('change', () => store.set(f.key, cb.checked));
      row.appendChild(cb);
    }
    container.appendChild(row);
    if (f.hint) {
      const hint = document.createElement('div');
      hint.className = 'hint';
      hint.textContent = f.hint;
      container.appendChild(hint);
    }
  }
}

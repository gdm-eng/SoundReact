import { defineConfig, type Plugin } from 'vite';

const OUTPUT_NAME = 'SoundReact.html';

/**
 * 本番ビルドを 1 つの HTML ファイルにまとめる。
 * - AudioWorklet のコードは data: URL として JS に埋め込む (file:// でも addModule できる)
 * - JS / CSS を HTML にインライン化し、その他の出力ファイルは削除
 */
function singleFile(): Plugin {
  return {
    name: 'soundreact-single-file',
    apply: 'build',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const files = Object.values(bundle);
      const codeOf = (f: (typeof files)[number]) =>
        f.type === 'chunk' ? f.code : typeof f.source === 'string' ? f.source : new TextDecoder().decode(f.source);

      // 1) Worklet を data: URL に置換
      //    Blob URL は file:// (null origin) だと addModule が失敗するため data: URL を使う
      const worklet = files.find((f) => /analyzer-processor.*\.js$/.test(f.fileName));
      if (!worklet) throw new Error('worklet bundle not found');
      const workletExpr = `("data:text/javascript;charset=utf-8,"+encodeURIComponent(${JSON.stringify(codeOf(worklet))}))`;
      // 参照は `new URL("x.js", import.meta.url).href` か `"/assets/x.js"` の形で出力される
      const base = worklet.fileName.split('/').pop()!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const lit = `[\`'"][^\`'"]*${base}[\`'"]`;
      const ref = new RegExp(`new URL\\(${lit},\\s*import\\.meta\\.url\\)\\.href|${lit}`, 'g');

      const html = files.find((f) => f.fileName.endsWith('.html'));
      if (!html || html.type !== 'asset') throw new Error('html not found');
      let page = codeOf(html);

      for (const f of files) {
        if (f === worklet || f === html) continue;
        if (f.type === 'chunk') {
          if (f.isEntry && !ref.test(f.code)) throw new Error('worklet reference not found in entry chunk');
          ref.lastIndex = 0;
          const code = f.code.replace(ref, () => workletExpr).replace(/<\/script/gi, '<\\/script');
          const tag = new RegExp(`<script[^>]*src="[^"]*${f.fileName}"[^>]*></script>`);
          page = page.replace(tag, () => `<script type="module">\n${code}\n</script>`);
        } else if (f.fileName.endsWith('.css')) {
          const tag = new RegExp(`<link[^>]*href="[^"]*${f.fileName}"[^>]*>`);
          page = page.replace(tag, () => `<style>\n${codeOf(f)}\n</style>`);
        }
        delete bundle[f.fileName];
      }
      delete bundle[worklet.fileName];
      html.source = page;
      html.fileName = OUTPUT_NAME;
    },
  };
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  server: { port: 5178 },
  build: {
    modulePreload: { polyfill: false },
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
  },
  plugins: [singleFile()],
});

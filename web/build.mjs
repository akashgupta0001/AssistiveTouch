import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
const out = '../app/src/main/assets/www';
if (existsSync(out)) rmSync(out, { recursive: true });
mkdirSync(out, { recursive: true });
cpSync('public', out, { recursive: true });
const common = { bundle: true, minify: true, target: 'chrome89', legalComments: 'none', logLevel: 'warning' };
await build({
  ...common, entryPoints: ['src/main.js'], outdir: out + '/js', format: 'esm', splitting: true, entryNames: 'main',
  define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' },
  alias: { stream: 'stream-browserify', util: 'util', events: 'events', buffer: 'buffer' },
  inject: ['src/shim.js'],
});
await build({ ...common, entryPoints: ['node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'], outfile: out + '/js/pdf.worker.js', format: 'esm' });
for (const d of ['cmaps', 'standard_fonts']) cpSync('node_modules/pdfjs-dist/' + d, `${out}/pdf/${d}`, { recursive: true });

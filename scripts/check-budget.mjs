// Fail the build if the code the browser downloads before the first frame grows past budget.json.
// Usage: npm run build && npm run budget
//
// Counted: index.html, every script, stylesheet and modulepreload it references, and the MapLibre worker,
// which the map fetches at startup. Chunks loaded with dynamic import() are not counted: that is how a
// tool stays out of the startup budget. Sizes are gzip, as GitHub Pages serves them.
//
// The number of those files is budgeted too (startupFiles): each one is a request before the first frame.
// Map data (tiles, archive headers, fonts) is not in dist/ and is not counted here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = 'dist';
const budget = JSON.parse(readFileSync('budget.json', 'utf8'));

/** @param {string} file path inside dist/ */
function gzipKb(file) {
  return gzipSync(readFileSync(join(DIST, file)), { level: 9 }).length / 1024;
}

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const referenced = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
const worker = readdirSync(join(DIST, 'assets')).filter((f) => /^maplibre-gl-worker-.*\.js$/.test(f)).map((f) => `assets/${f}`);
if (worker.length !== 1) throw new Error(`expected one MapLibre worker in dist/assets, found ${worker.length}`);

const files = ['index.html', ...new Set(referenced), ...worker];
const rows = files.map((file) => ({ file, kb: gzipKb(file) }));
const js = rows.filter((r) => r.file.endsWith('.js')).reduce((s, r) => s + r.kb, 0);
const total = rows.reduce((s, r) => s + r.kb, 0);

for (const r of rows) console.log(`${r.kb.toFixed(1).padStart(8)} KB  ${r.file}`);
console.log(`${js.toFixed(1).padStart(8)} KB  startup JS (budget ${budget.startupJsKb} KB)`);
console.log(`${total.toFixed(1).padStart(8)} KB  startup total (budget ${budget.startupTotalKb} KB)`);
console.log(`${String(files.length).padStart(8)}     startup files (budget ${budget.startupFiles})`);

const over = [];
if (js > budget.startupJsKb) over.push(`startup JS ${js.toFixed(1)} KB > ${budget.startupJsKb} KB`);
if (total > budget.startupTotalKb) over.push(`startup total ${total.toFixed(1)} KB > ${budget.startupTotalKb} KB`);
if (files.length > budget.startupFiles) over.push(`${files.length} startup files > ${budget.startupFiles}`);
if (over.length) {
  console.error(`Over budget: ${over.join('; ')}. Load the new code with import() or raise budget.json on purpose.`);
  process.exit(1);
}

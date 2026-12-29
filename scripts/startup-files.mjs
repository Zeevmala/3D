// Which built files the browser downloads before the first frame (scripts/check-budget.mjs weighs them).
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

// `import{a as b}from"./x.js"`, `export*from"./x.js"` and `import"./x.js"`, but not `import("./x.js")`.
const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+\.js)["']/g;

/**
 * index.html, every script, stylesheet and modulepreload it references, the MapLibre worker, which the map fetches at
 * startup, and whatever those scripts import in turn.
 * @param {string} dist the built site
 * @returns {string[]} paths inside `dist`, each once
 */
export function startupFiles(dist) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const referenced = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  const worker = readdirSync(join(dist, 'assets')).filter((f) => /^maplibre-gl-worker-.*\.js$/.test(f)).map((f) => `assets/${f}`);
  if (worker.length !== 1) throw new Error(`expected one MapLibre worker in dist/assets, found ${worker.length}`);

  const files = new Set(['index.html', ...referenced, ...worker]);
  // A set also visits what is added to it on the way.
  for (const file of files) {
    if (!file.endsWith('.js')) continue;
    for (const [, target] of readFileSync(join(dist, file), 'utf8').matchAll(STATIC_IMPORT)) files.add(posix.join(posix.dirname(file), target));
  }
  return [...files];
}

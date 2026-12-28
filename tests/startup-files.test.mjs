// The startup budget counts a file however it is reached: from the page, or only through another file's import.
// Run: npm test
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startupFiles } from '../scripts/startup-files.mjs';

/** A built site with these files in it, removed when the test ends. */
function site(t, files) {
  const dist = mkdtempSync(join(tmpdir(), 'startup-'));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(join(dist, 'assets'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, name), text);
  return dist;
}
const PAGE = '<script type="module" crossorigin src="./assets/index-a.js"></script><link rel="stylesheet" href="./assets/index-b.css">';

test('a file that only the worker imports is counted, and so is what that file imports', (t) => {
  const dist = site(t, {
    'index.html': PAGE,
    'assets/index-a.js': 'let a=1;',
    'assets/index-b.css': '',
    'assets/maplibre-gl-worker-c.js': 'import{An as e,$t as n}from"./shared-d.js";e(n);',
    'assets/shared-d.js': 'import"./deep-e.js";export{e as An};',
    'assets/deep-e.js': '',
  });
  assert.deepEqual(startupFiles(dist).sort(), ['assets/deep-e.js', 'assets/index-a.js', 'assets/index-b.css', 'assets/maplibre-gl-worker-c.js', 'assets/shared-d.js', 'index.html']);
});

test('a file that the page and the worker share is counted once', (t) => {
  const dist = site(t, {
    'index.html': `${PAGE}<link rel="modulepreload" crossorigin href="./assets/shared-d.js">`,
    'assets/index-a.js': 'import{a}from"./shared-d.js";',
    'assets/index-b.css': '',
    'assets/maplibre-gl-worker-c.js': 'import{a}from"./shared-d.js";',
    'assets/shared-d.js': 'export{a};',
  });
  assert.equal(startupFiles(dist).length, 5);
});

test('a tool loaded with import() is not counted', (t) => {
  const dist = site(t, {
    'index.html': PAGE,
    'assets/index-a.js': 'const f=()=>import("./tool-f.js");const g=()=>import(`./tool-f.js`);',
    'assets/index-b.css': '',
    'assets/maplibre-gl-worker-c.js': '',
    'assets/tool-f.js': '',
  });
  assert.equal(startupFiles(dist).length, 4);
});

test('a build without exactly one MapLibre worker is refused', (t) => {
  assert.throws(() => startupFiles(site(t, { 'index.html': PAGE, 'assets/index-a.js': '', 'assets/index-b.css': '' })), /one MapLibre worker/);
});

// The stop hook's two decisions: which changed paths count, and when a failing gate sends a session back.
import assert from 'node:assert/strict';
import test from 'node:test';

import { APP_PARTS, MAX_BLOCKS, isRelevant, splitNul, tail, verdict } from '../.claude/hooks/gate-on-stop.mjs';

test('app code, tests and build inputs count', () => {
  for (const path of ['src/style.ts', 'src/tools/sun.ts', 'tests/sun.test.mjs', 'tests/helpers/load.mjs',
    'scripts/check-budget.mjs', 'index.html', 'package.json', 'package-lock.json', 'budget.json',
    'tsconfig.json', 'vite.config.ts', 'public/favicon.svg']) {
    assert.equal(isRelevant(path), true, path);
  }
});

test('a folder the hook does not know counts', () => {
  assert.equal(isRelevant('bench/run.mjs'), true);
});

test('text, the pipeline, the proxy, CI and the scaffold do not count', () => {
  for (const path of ['README.md', 'CLAUDE.md', 'LICENSE', 'docs/brain/DECISIONS.md', 'pipeline/02_dem_tiles.py',
    'pipeline/requirements.txt', 'tests/test_pipeline.py', 'tests/__pycache__/x.pyc',
    'workers/ofek-proxy/src/index.ts', '.github/workflows/ci.yml', '.claude/settings.json', '.factory/check.sh']) {
    assert.equal(isRelevant(path), false, path);
  }
});

test('a passing gate lets the session stop', () => {
  assert.equal(verdict({ failed: false, failedBefore: false, blocks: 0 }), 'allow');
  assert.equal(verdict({ failed: false, failedBefore: true, blocks: MAX_BLOCKS }), 'allow');
});

test('a failing gate sends the session back', () => {
  assert.equal(verdict({ failed: true, failedBefore: false, blocks: 0 }), 'block');
  assert.equal(verdict({ failed: true, failedBefore: false, blocks: MAX_BLOCKS - 1 }), 'block');
});

test('the same failure with nothing changed stops with a warning, so it cannot loop', () => {
  assert.equal(verdict({ failed: true, failedBefore: true, blocks: 1 }), 'warn');
});

test('one turn is sent back at most MAX_BLOCKS times', () => {
  assert.equal(verdict({ failed: true, failedBefore: false, blocks: MAX_BLOCKS }), 'warn');
});

test('the parts are the gate\'s app parts, in its order', () => {
  assert.deepEqual(APP_PARTS.map((p) => p.label), ['test', 'build', 'budget']);
});

test('git output splits on NUL', () => {
  assert.deepEqual(splitNul('a b.ts\0c.ts\0'), ['a b.ts', 'c.ts']);
});

test('output is cut to its last lines, without colour codes', () => {
  const out = Array.from({ length: 200 }, (_, i) => `\x1b[31mline ${i}\x1b[0m`).join('\n');
  const cut = tail(out);
  assert.equal(cut.split('\n').length, 60);
  assert.equal(cut.endsWith('line 199'), true);
  assert.equal(cut.includes('\x1b'), false);
});

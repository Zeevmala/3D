#!/usr/bin/env node
// Stop hook: when a Claude Code session is about to end its turn, this runs the app part of the gate
// (.factory/check.sh app: unit tests, typecheck and build, startup budget) over what the branch changes.
// A failure sends the session back to work with the output. See "The stop hook" in CLAUDE.md.
//
// It runs the gate's three npm scripts itself instead of calling check.sh, so that it needs no bash:
// .claude/settings.json starts this file with node and no shell, which is the same on Windows, with or
// without Git Bash. Keep APP_PARTS in step with part_test, part_build and part_budget in check.sh.
//
// It is a quick loop for the session, not the gate of record. CI runs check.sh on every pull request, and
// a hook that crashes or times out lets the session stop.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The gate's app parts, in the gate's order. Budget reads dist/, so it follows build. */
export const APP_PARTS = [
  { label: 'test', command: 'npm test' },
  { label: 'build', command: 'npm run build' },
  { label: 'budget', command: 'npm run budget' },
];

/** How many times one turn is sent back before the session may stop with a warning instead. */
export const MAX_BLOCKS = 3;

const PART_TIMEOUT_MS = 120_000;
const TAIL_LINES = 60;
const TAIL_CHARS = 6_000;

/**
 * Whether a changed path can turn the app part of the gate red. Text, the data pipeline, the imagery
 * proxy, CI and the scaffold cannot. Anything this does not recognise counts, so a new folder is checked.
 * @param {string} path Repository path with forward slashes, as git prints it.
 * @returns {boolean}
 */
export function isRelevant(path) {
  if (path.endsWith('.md') || path === 'LICENSE') return false;
  if (/^(docs|pipeline|workers|\.github|\.claude|\.factory)\//.test(path)) return false;
  if (/^tests\/.*\.py$/.test(path) || path.startsWith('tests/__pycache__/')) return false;
  return true;
}

/**
 * What to do with a gate result.
 * @param {object} state
 * @param {boolean} state.failed The gate failed on this change set just now.
 * @param {boolean} state.failedBefore The same change set already failed at the previous stop.
 * @param {number} state.blocks Times this turn has already been sent back.
 * @returns {'allow' | 'block' | 'warn'} `warn` lets the session stop and shows the owner a warning.
 */
export function verdict({ failed, failedBefore, blocks }) {
  if (!failed) return 'allow';
  // Nothing changed since the last failure: the session judged it not its own, or it is stuck.
  if (failedBefore) return 'warn';
  return blocks >= MAX_BLOCKS ? 'warn' : 'block';
}

/** @param {string} out NUL-separated git output. */
export function splitNul(out) {
  return out.split('\0').filter(Boolean);
}

/** The last lines of a command's output, without colour codes, short enough for a hook's reply. */
export function tail(out) {
  const clean = out.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
  return clean.split('\n').slice(-TAIL_LINES).join('\n').slice(-TAIL_CHARS);
}

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  return r.status === 0 ? r.stdout : null;
}

function mergeBase(root) {
  for (const ref of ['origin/main', 'main']) {
    const sha = git(root, ['merge-base', 'HEAD', ref])?.trim();
    if (sha) return sha;
  }
  return 'HEAD';
}

/** Committed, staged, unstaged and new files against the merge-base, so a commit hides nothing. */
function changedFiles(root, base) {
  const tracked = splitNul(git(root, ['diff', '--name-only', '-z', base]) ?? '');
  const untracked = splitNul(git(root, ['ls-files', '-o', '--exclude-standard', '-z']) ?? '');
  return [...new Set([...tracked, ...untracked])].sort();
}

function digestOf(root, paths) {
  const h = createHash('sha256');
  for (const path of paths) {
    const file = join(root, path);
    const body = existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : '<deleted>';
    h.update(`${path}\0${body}\0`);
  }
  return h.digest('hex').slice(0, 16);
}

/** Runs the parts in order and stops at the first failure. Returns null when all pass. */
function runGate(root) {
  if (!existsSync(join(root, 'node_modules'))) {
    return { label: 'dependencies', text: 'node_modules is missing. Run `npm ci`, then stop again.' };
  }
  for (const { label, command } of APP_PARTS) {
    // A shell, because npm is npm.cmd on Windows. The command is a constant from APP_PARTS.
    const r = spawnSync(command, {
      cwd: root,
      shell: true,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
      timeout: PART_TIMEOUT_MS,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    if (r.status === 0) continue;
    const why = r.error ? `${r.error.message}\n` : '';
    return { label, text: `${why}${tail(`${r.stdout ?? ''}${r.stderr ?? ''}`)}` };
  }
  return null;
}

function readInput() {
  try {
    return JSON.parse(readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

/** One JSON object on stdout and exit 0 is how a Stop hook answers; plain text there is ignored. */
function answer(object) {
  process.stdout.write(JSON.stringify(object));
}

function main() {
  const input = readInput();
  const root = process.env.CLAUDE_PROJECT_DIR || git(process.cwd(), ['rev-parse', '--show-toplevel'])?.trim();
  if (!root || git(root, ['rev-parse', 'HEAD']) === null) return;

  const base = mergeBase(root);
  const changed = changedFiles(root, base).filter(isRelevant);
  if (changed.length === 0) return;

  // The record of the last run lives inside .git, so it is never committed and needs no ignore rule.
  const statePath = resolve(root, git(root, ['rev-parse', '--git-path', 'gate-on-stop.json'])?.trim() ?? '.git/gate-on-stop.json');
  let state = {};
  try {
    state = JSON.parse(readFileSync(statePath, 'utf8'));
  } catch {
    // First run, or an unreadable record: check from scratch.
  }
  const digest = digestOf(root, changed);
  const same = state.digest === digest;
  if (same && state.ok) return;

  // stop_hook_active is true while the session is working because this hook sent it back.
  const blocks = input.stop_hook_active ? (state.blocks ?? 0) : 0;
  const failure = runGate(root);
  const what = verdict({ failed: failure !== null, failedBefore: same && state.ok === false, blocks });
  const save = (more) => {
    try {
      writeFileSync(statePath, JSON.stringify({ digest, ok: failure === null, ...more }));
    } catch {
      // Without the record the next stop runs the gate again, which is safe.
    }
  };

  if (what === 'allow') {
    save({ blocks: 0 });
    return;
  }
  if (what === 'warn') {
    save({ blocks });
    answer({
      systemMessage: `gate-on-stop: the gate still fails at "${failure.label}" for this branch's changes. The session was allowed to stop.`,
    });
    return;
  }
  save({ blocks: blocks + 1 });
  answer({
    decision: 'block',
    reason: [
      `gate-on-stop: the gate fails at "${failure.label}" for what this branch changes (against ${base.slice(0, 7)}).`,
      failure.text,
      'Fix it and stop again. If the failure is not from your change, say so to the owner and stop again without ' +
        'changing files: the stop is then allowed and the owner is shown a warning. Do not delete or weaken a test, ' +
        'or raise a budget, to get to green.',
    ].join('\n\n'),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

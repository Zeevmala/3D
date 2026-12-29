// The picture check CI runs: does each check view look exactly as it did before this change?
//
//   npm run build && npm run picture-check         against the commit where this branch left main
//   npm run picture-check -- --base <commit>       against another commit, such as the snapshot of a sprint
//   npm run picture-check -- --only telaviv        one view, while working on it
//
// Both builds are drawn here, by the same browser on the same machine with the same map data, because the same page
// drawn by another version of Chrome may be a slightly different picture. So nothing has to be kept in the repository, and
// a difference comes from the code. Data is not compared: a new data release is looked at when it is published.
//
// A view that is meant to change gets a line in bench/picture-changes.json, view name to reason, and the check then
// expects it to change. Lines from earlier changes can stay or be overwritten; only a new or reworded one counts.
// Before, after and difference (moved pixels in red) are written to bench/results/picture-check for a person to look at.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { launch } from './browser.mjs';
import { VIEWS } from './path.mjs';
import { paths, requireBuild, startServer } from './server.mjs';
import { pictureProblems, SAME_PICTURE } from './stats.mjs';

const { values: options } = parseArgs({ options: { base: { type: 'string' }, only: { type: 'string' } } });
const ROOT = join(import.meta.dirname, '..');
const OUT = join(import.meta.dirname, 'results', 'picture-check');
const REASONS = 'bench/picture-changes.json';
const views = Object.entries(VIEWS).filter(([name]) => !options.only || options.only.split(',').includes(name));
if (!views.length) throw new Error(`No such view. There are: ${Object.keys(VIEWS).join(', ')}`);
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

requireBuild();
const base = git('rev-parse', '--verify', `${options.base ?? git('merge-base', 'HEAD', 'origin/main')}^{commit}`);

/** Build the base commit in a folder of its own. Returns the folder and how to clear it away. */
function buildBase() {
  const dir = join(mkdtempSync(join(tmpdir(), 'picture-check-')), 'base');
  git('worktree', 'add', '--detach', dir, base);
  const clear = () => {
    // The link goes first, so that clearing the folder can never reach the packages it points to.
    rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
    git('worktree', 'remove', '--force', dir);
  };
  try {
    const same = readFileSync(join(dir, 'package-lock.json'), 'utf8') === readFileSync(join(ROOT, 'package-lock.json'), 'utf8');
    if (same) symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
    // execSync goes through a shell, because npm is npm.cmd on Windows. The commands are constants.
    else execSync('npm ci', { cwd: dir, stdio: 'ignore' });
    execSync('npm run build', { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
  } catch (error) {
    clear();
    throw error;
  }
  return { dir, clear };
}

/** Every file of a build with its contents, source maps aside: two equal builds draw equal pictures. */
const contents = (dist) => readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && !f.name.endsWith('.map') && !join(f.parentPath, f.name).startsWith(join(dist, 'data')))
  .map((f) => join(f.parentPath, f.name)).sort()
  .map((f) => `${f.slice(dist.length)}\n${readFileSync(f, 'base64')}`).join('\n');

/** Draw one view of one build. `touch` runs in the page before the picture is taken. */
async function draw(browser, dist, { query = '', hash, water }, touch) {
  const server = await startServer({ ...paths, dist });
  // Moving water stands still for someone who asked for less motion, and so in two pictures alike.
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, reducedMotion: water ? 'reduce' : 'no-preference' });
  try {
    // Full quality, because `auto` draws less on a machine that happens to be slow.
    await page.goto(`http://127.0.0.1:${server.port}/?bench=check&quality=high${query}${hash}`);
    await page.waitForFunction(() => window.__bench, null, { timeout: 30000 });
    if ((await page.evaluate(() => window.__bench.live(90000))) === null) return null;
    // An optional layer comes after the first whole picture. A build that does not have it is drawn without.
    if (water) await page.waitForFunction(() => window.map.getLayer('streams-flow'), null, { timeout: 10000 }).then(() => page.waitForTimeout(1000), () => {});
    if (touch) await page.evaluate(touch);
    if (!(await page.evaluate(() => window.__bench.settle(60000)))) return null;
    return await page.screenshot();
  } finally {
    await page.close();
    server.close();
  }
}

/** Compare two PNGs in the browser, which can read them; Node cannot without a package. */
async function compare(browser, before, after) {
  const server = await startServer({ ...paths });
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${server.port}/__bench/stats.mjs`);
    return await page.evaluate(async (pngs) => {
      const { pictureDifference } = await import('/__bench/stats.mjs');
      const [a, b] = await Promise.all(pngs.map(async (png) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      }));
      const result = pictureDifference(a.data, b.data);
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [b.width, b.height];
      for (let i = 0; i < b.data.length; i += 4) {
        const moved = pictureDifference(a.data.subarray(i, i + 4), b.data.subarray(i, i + 4)).movedShare > 0;
        const grey = 128 + (b.data[i] + b.data[i + 1] + b.data[i + 2]) / 6;
        b.data.set(moved ? [220, 0, 0, 255] : [grey, grey, grey, 255], i);
      }
      canvas.getContext('2d').putImageData(b, 0, 0);
      return { ...result, picture: canvas.toDataURL('image/png').split(',')[1] };
    }, [before.toString('base64'), after.toString('base64')]);
  } finally {
    await page.close();
    server.close();
  }
}

/** Turns the relief lamp by 10 degrees: a quiet change of the whole picture, which the check has to notice. */
const nudge = () => map.setPaintProperty('hillshade', 'hillshade-illumination-direction', map.getPaintProperty('hillshade', 'hillshade-illumination-direction') + 10);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const old = buildBase();
let browser;
try {
  const reasons = JSON.parse(readFileSync(join(ROOT, REASONS), 'utf8'));
  const before = existsSync(join(old.dir, REASONS)) ? JSON.parse(readFileSync(join(old.dir, REASONS), 'utf8')) : {};
  const dist = join(old.dir, 'dist');
  const moved = {};
  console.log(`Against ${base.slice(0, 7)}. A view is the same if at most ${SAME_PICTURE * 100}% of its pixels moved.`);
  browser = await launch({ software: true });
  let plain;
  if (contents(dist) === contents(paths.dist)) {
    console.log('     Both commits build the same files, so only the self-test is drawn.');
    for (const [name] of views) moved[name] = 0;
  } else {
    for (const [name, view] of views) {
      // One after the other: side by side they share one processor and time out on a slow runner.
      const [a, b] = [await draw(browser, dist, view), await draw(browser, paths.dist, view)];
      if (a) writeFileSync(join(OUT, `${name}-before.png`), a);
      if (b) writeFileSync(join(OUT, `${name}-after.png`), b);
      if (name === 'country') plain = a;
      moved[name] = null;
      if (!a || !b) continue;
      const { picture, movedShare, worst } = await compare(browser, a, b);
      moved[name] = movedShare;
      if (movedShare) writeFileSync(join(OUT, `${name}-difference.png`), Buffer.from(picture, 'base64'));
      console.log(`     ${name}: ${(movedShare * 100).toFixed(2)}% of the pixels moved, the furthest by ${worst} of 255`);
    }
  }
  // A check that cannot fail proves nothing. The same page twice must match, and a quiet change must not.
  plain ??= await draw(browser, dist, VIEWS.country);
  const again = await draw(browser, dist, VIEWS.country);
  const nudged = await draw(browser, dist, VIEWS.country, nudge);
  if (!plain || !again || !nudged) throw new Error('Self-test: the opening view never finished loading.');
  const noise = (await compare(browser, plain, again)).movedShare;
  const quiet = (await compare(browser, plain, nudged)).movedShare;
  console.log(`     Self-test: drawn twice ${(noise * 100).toFixed(2)}% moved, with the relief lamp turned by 10 degrees ${(quiet * 100).toFixed(2)}%.`);
  if (noise > SAME_PICTURE || quiet <= SAME_PICTURE) throw new Error('Self-test failed: the check cannot tell a changed picture from the same one.');
  // With --only, the reasons for the other views are not this run's business.
  const asked = Object.fromEntries(Object.entries(reasons).filter(([name]) => !(name in VIEWS) || name in moved));
  const problems = pictureProblems(moved, asked, before);
  for (const p of problems) console.log(`FAIL ${p}`);
  if (problems.length) process.exitCode = 1;
  else console.log('ok   Every view looks as this change says it should.');
} finally {
  await browser?.close();
  old.clear();
}

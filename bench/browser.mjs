// Starts a browser for the benchmark: the one that is already installed, so nothing is downloaded.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

/** Drawing on the processor, for machines with no graphics card (CI). Slow, but it runs the same shaders. */
const SOFTWARE = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
// Without precise memory info Chrome rounds the script memory and refreshes it rarely.
const ALWAYS = ['--enable-precise-memory-info', '--js-flags=--expose-gc'];
// A covered window would otherwise be slowed down like a background tab.
const STEADY = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];

export async function launch({ software = false, headless = software } = {}) {
  const args = [...ALWAYS, ...STEADY, ...(software ? SOFTWARE : ['--ignore-gpu-blocklist'])];
  const own = process.env.BENCH_BROWSER ?? '/opt/pw-browsers/chromium';
  const choices = existsSync(own) ? [{ executablePath: own }] : [{ channel: 'chrome' }, { channel: 'msedge' }];
  let last;
  for (const choice of choices) {
    try {
      return await chromium.launch({ ...choice, headless, args });
    } catch (error) {
      last = error;
    }
  }
  throw new Error(`No Chrome or Edge found. Install one, or set BENCH_BROWSER to its path.\n${last?.message}`);
}

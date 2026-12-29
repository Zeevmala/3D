// Ships MapLibre once. Its npm package holds two self-contained bundles, one for the page and one for its worker, and
// about two fifths of the startup code is what both carry. This builds the two from the package's own source instead,
// as two entries of one build, so that the common part becomes a file both import. (README, "MapLibre is built from its
// source")
//
// Only for `vite build`: the dev server keeps the package's bundles.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { normalizePath, transformWithOxc, type Plugin } from 'vite';

const PACKAGE = createRequire(import.meta.url).resolve('maplibre-gl/package.json');
const SRC = `${normalizePath(join(dirname(PACKAGE), 'src'))}/`;
const { version } = createRequire(import.meta.url)(PACKAGE) as { version: string };
const WORKER_IMPORT = 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
const WORKER_URL = '\0maplibre-worker-url';
// The notice the package's own bundles open with. Its licence asks that copies keep it.
const LICENCE = `/**\n * MapLibre GL JS\n * @license 3-Clause BSD. Full text of license: https://github.com/maplibre/maplibre-gl-js/blob/v${version}/LICENSE.txt\n */`;

const SHARED = 'maplibre-gl-shared';
const WORKER = 'maplibre-gl-worker';

const isLibrary = (id: string): boolean => normalizePath(id).startsWith(SRC);

export function maplibreOnce(): Plugin {
  return {
    name: 'maplibre-once',
    apply: 'build',
    enforce: 'pre',
    config: () => ({
      build: {
        rolldownOptions: {
          output: {
            // Named for a reader of the network panel; the common chunk would otherwise be called after one of its modules.
            chunkFileNames: (chunk) => `assets/${chunk.name === WORKER ? WORKER : chunk.moduleIds.some(isLibrary) ? SHARED : '[name]'}-[hash].js`,
            postBanner: (chunk) => (chunk.moduleIds.some(isLibrary) ? LICENCE : ''),
          },
        },
      },
    }),
    resolveId(id) {
      if (id === 'maplibre-gl') return `${SRC}index.ts`;
      if (id === WORKER_IMPORT) return WORKER_URL;
    },
    load(id) {
      if (id !== WORKER_URL) return;
      const worker = this.emitFile({ type: 'chunk', id: `${SRC}source/worker.ts`, name: WORKER });
      // In an iframe with `sandbox` the page has no origin, and MapLibre starts its worker from a copy of the file's text,
      // where a relative import leads nowhere. There it gets one line that imports the worker by its full address.
      return `const url = import.meta.ROLLUP_FILE_URL_${worker};
        export default globalThis.origin === 'null' ? 'data:text/javascript,' + encodeURIComponent('import ' + JSON.stringify(url)) : url;`;
    },
    // MapLibre is compiled with `useDefineForClassFields: false`. Under the standard rule, which this app follows, a field
    // that a subclass only declares would wipe the value its parent's constructor has just set.
    async transform(code, id) {
      if (!isLibrary(id) || !id.endsWith('.ts')) return;
      const out = await transformWithOxc(code, id, {
        lang: 'ts', target: 'es2022', tsconfig: false,
        assumptions: { setPublicClassFields: true },
        typescript: { removeClassFieldsWithoutInitializer: true },
      });
      return { code: out.code, map: out.map, moduleType: 'js' };
    },
  };
}

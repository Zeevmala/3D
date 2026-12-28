import { defineConfig } from 'vite';
import { maplibreOnce } from './scripts/maplibre-once.ts';

// Relative base so the same build works on GitHub Pages (/3D/) and any static host.
export default defineConfig({
  base: './',
  // Not a single-page app: a missing terrain tile must be a 404, not index.html.
  appType: 'mpa',
  plugins: [maplibreOnce()],
  build: { target: 'es2022', sourcemap: true },
});

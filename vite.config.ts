import { defineConfig } from 'vite';

// Relative base so the same build works on GitHub Pages (/3D/) and any static host.
export default defineConfig({
  base: './',
  build: { target: 'es2022', sourcemap: true },
});

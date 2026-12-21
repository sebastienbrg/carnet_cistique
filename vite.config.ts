import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base path so the bundle works on any GitHub Pages URL (/<repo>/ or /) and offline
  base: './',
  build: {
    // Compatible with older, un-updated Windows 10 browsers (Edge / Chrome / Firefox ~2019+)
    target: 'es2019',
    outDir: 'dist',
    sourcemap: false,
  },
});

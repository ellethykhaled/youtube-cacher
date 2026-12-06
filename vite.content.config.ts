import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { sourceAlias } from './vite.shared';

export default defineConfig({
  resolve: { alias: sourceAlias },
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    target: 'es2022',
    lib: {
      entry: resolve('src/content/index.ts'),
      name: 'YouTubeManagerContent',
      formats: ['iife'],
      fileName: () => 'content/index.js',
    },
  },
});

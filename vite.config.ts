import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { extensionHtmlPlugin, sourceAlias } from './vite.shared';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), extensionHtmlPlugin()],
  resolve: { alias: sourceAlias },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2022',
    modulePreload: false,
    rollupOptions: {
      input: {
        popup: resolve('src/popup/index.html'),
        dashboard: resolve('src/dashboard/index.html'),
        player: resolve('src/player/index.html'),
        background: resolve('src/background/index.ts'),
      },
      output: {
        entryFileNames(chunk) {
          return chunk.name === 'background' ? 'background/index.js' : 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});

import { defineConfig } from 'vitest/config';
import { sourceAlias } from './vite.shared';

export default defineConfig({
  resolve: { alias: sourceAlias },
  test: {
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    include: ['test/**/*.test.ts'],
  },
});

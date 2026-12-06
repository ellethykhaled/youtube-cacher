import { fileURLToPath, URL } from 'node:url';
import type { Plugin } from 'vite';

export const sourceAlias = {
  '@': fileURLToPath(new URL('./src', import.meta.url)),
};

export function extensionHtmlPlugin(): Plugin {
  return {
    name: 'extension-html',
    transformIndexHtml(html) {
      return html.replace(/\s+crossorigin(?:="[^"]*")?/g, '');
    },
  };
}

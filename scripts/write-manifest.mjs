import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

const manifest = {
  manifest_version: 3,
  name: 'YouTube Manager',
  version: pkg.version,
  minimum_chrome_version: '122',
  description:
    'Track YouTube viewing locally, keep an authorized video library, and prefer local playback when a copy exists.',
  incognito: 'not_allowed',
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; img-src 'self' https://i.ytimg.com data:",
  },
  action: {
    default_title: 'YouTube Manager',
    default_popup: 'src/popup/index.html',
    default_icon: {
      16: 'icons/16.png',
      32: 'icons/32.png',
    },
  },
  icons: {
    16: 'icons/16.png',
    32: 'icons/32.png',
    48: 'icons/48.png',
    128: 'icons/128.png',
  },
  background: {
    service_worker: 'background/index.js',
    type: 'module',
  },
  options_ui: {
    page: 'src/dashboard/index.html',
    open_in_tab: true,
  },
  permissions: ['storage', 'alarms', 'nativeMessaging', 'declarativeNetRequest', 'webNavigation'],
  host_permissions: [
    'https://www.youtube.com/*',
    'https://m.youtube.com/*',
    'https://music.youtube.com/*',
    'https://youtu.be/*',
    'https://*.googlevideo.com/*',
  ],
  optional_host_permissions: ['https://www.googleapis.com/*'],
  content_scripts: [
    {
      matches: [
        'https://www.youtube.com/*',
        'https://m.youtube.com/*',
        'https://music.youtube.com/*',
        'https://youtu.be/*',
      ],
      js: ['content/index.js'],
      run_at: 'document_start',
    },
  ],
  web_accessible_resources: [
    { resources: ['src/player/index.html', 'assets/*'], matches: ['https://www.youtube.com/*', 'https://m.youtube.com/*', 'https://music.youtube.com/*', 'https://youtu.be/*'] },
  ],
};

writeFileSync(resolve(root, 'dist/manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

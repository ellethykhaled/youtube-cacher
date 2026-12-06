import { YOUTUBE_PAGE_HOSTS } from '../constants/product';

export type SenderContext =
  | { kind: 'extension' }
  | { kind: 'youtube'; tabId: number | null };

export interface IncomingSender {
  id: string | undefined;
  extensionId: string;
  url: string | undefined;
  tabId: number | null;
}

const YOUTUBE_HOSTS = new Set<string>(YOUTUBE_PAGE_HOSTS);

export function classifySender(sender: IncomingSender): SenderContext | null {
  if (!sender.id || sender.id !== sender.extensionId || !sender.url) return null;
  let url: URL;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  if (url.protocol === 'chrome-extension:' && url.host === sender.extensionId) {
    return { kind: 'extension' };
  }
  if (url.protocol === 'https:' && YOUTUBE_HOSTS.has(url.hostname)) {
    return { kind: 'youtube', tabId: sender.tabId };
  }
  return null;
}

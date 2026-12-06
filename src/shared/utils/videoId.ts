import { isVideoId } from './validate';

const WATCH_HOSTS = new Set([
  'youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
]);

const PATH_MARKERS = new Set(['embed', 'live', 'v', 'e']);

/** Returns true when the URL points to a YouTube Shorts route. */
export function isShortsUrl(input: string): boolean {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'youtu.be' && !WATCH_HOSTS.has(host)) return false;
  return url.pathname.split('/').some((part) => part.toLowerCase() === 'shorts');
}

export function extractVideoId(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] ?? '';
    return isVideoId(id) ? id : null;
  }
  if (!WATCH_HOSTS.has(host)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.some((part) => part.toLowerCase() === 'shorts')) return null;
  const fromQuery = url.searchParams.get('v');
  if (fromQuery && isVideoId(fromQuery)) return fromQuery;
  const marker = parts[0];
  const pathId = parts[1];
  if (marker && pathId && PATH_MARKERS.has(marker) && isVideoId(pathId)) return pathId;
  return null;
}

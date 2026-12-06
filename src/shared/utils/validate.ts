export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const API_KEY = /^[A-Za-z0-9_-]{20,128}$/;
const THUMBNAIL_HOSTS = new Set(['i.ytimg.com', 'i9.ytimg.com', 'img.youtube.com']);
const SETTINGS_KEYS = new Set(['cacheOpenThreshold', 'autoLocalPlayback', 'storageLimitBytes', 'autoDownloadEligible']);
const MAX_STORAGE_BYTES = 10 * 1024 ** 4;
const MAX_DURATION_SEC = 48 * 60 * 60;

export function isVideoId(value: string): boolean {
  return VIDEO_ID.test(value);
}

export function assertVideoId(value: string): string {
  if (!isVideoId(value)) {
    throw new ValidationError('A YouTube video ID must be 11 letters, numbers, underscores, or hyphens.');
  }
  return value;
}

export function assertApiKey(value: string): string {
  const trimmed = value.trim();
  if (!API_KEY.test(trimmed)) {
    throw new ValidationError('The YouTube Data API key format is not valid.');
  }
  return trimmed;
}

export function assertThumbnailUrl(value: string | null): string | null {
  if (value == null || value === '') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ValidationError('Thumbnail URL is not valid.');
  }
  if (url.protocol !== 'https:' || !THUMBNAIL_HOSTS.has(url.hostname)) {
    throw new ValidationError('Thumbnail URL must use an official YouTube image host.');
  }
  return url.toString();
}

export function assertSafeRelativePath(value: string | null): string | null {
  if (value == null || value === '') return null;
  const normalized = value.replaceAll('\\', '/');
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(value) ||
    normalized.split('/').includes('..') ||
    normalized.includes('\0')
  ) {
    throw new ValidationError('Local path must stay inside the selected library folder.');
  }
  return normalized;
}

export function assertOptionalDuration(value: number | null): number | null {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 0 || value > MAX_DURATION_SEC) {
    throw new ValidationError('Duration is outside the supported range.');
  }
  return value;
}

export function assertByteCount(value: number | null): number | null {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError('File size must be a whole number of bytes.');
  }
  return value;
}

export function applySettingsPatch(patch: object): {
  cacheOpenThreshold?: number;
  autoLocalPlayback?: boolean;
  storageLimitBytes?: number | null;
  autoDownloadEligible?: boolean;
} {
  for (const key of Object.keys(patch)) {
    if (!SETTINGS_KEYS.has(key)) {
      throw new ValidationError(`Unknown setting: ${key}`);
    }
  }
  const source = patch as Record<string, unknown>;
  const next: {
    cacheOpenThreshold?: number;
    autoLocalPlayback?: boolean;
    storageLimitBytes?: number | null;
    autoDownloadEligible?: boolean;
  } = {};
  if ('cacheOpenThreshold' in source) {
    const value = source.cacheOpenThreshold;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100) {
      throw new ValidationError('Cache threshold must be a whole number from 1 to 100.');
    }
    next.cacheOpenThreshold = value;
  }
  if ('autoLocalPlayback' in source) {
    if (typeof source.autoLocalPlayback !== 'boolean') {
      throw new ValidationError('Automatic local playback must be on or off.');
    }
    next.autoLocalPlayback = source.autoLocalPlayback;
  }
  if ('storageLimitBytes' in source) {
    const value = source.storageLimitBytes;
    if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > MAX_STORAGE_BYTES)) {
      throw new ValidationError('Storage limit must be empty or a positive size up to 10 TiB.');
    }
    next.storageLimitBytes = value;
  }
  if ('autoDownloadEligible' in source) {
    if (typeof source.autoDownloadEligible !== 'boolean') throw new ValidationError('Automatic eligible downloads must be on or off.');
    next.autoDownloadEligible = source.autoDownloadEligible;
  }
  return next;
}


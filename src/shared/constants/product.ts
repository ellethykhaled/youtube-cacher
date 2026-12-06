export const SCHEMA_VERSION = 3;

export const DB_NAME = 'YouTubeManager';

export const RUNTIME_ALARM = 'runtime-heartbeat';

export const RUNTIME_ALARM_MINUTES = 1;

export const DEFAULT_CACHE_OPEN_THRESHOLD = 3;

export const LOG_LIMIT = 500;

export const YOUTUBE_API_KEY_FIELD = 'youtubeApiKey';

export const GOOGLE_API_ORIGIN = 'https://www.googleapis.com/*';

export const YOUTUBE_PAGE_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
] as const;

export const CAPABILITIES = [
  {
    id: 'settings',
    label: 'Settings storage',
    state: 'active',
    detail: 'Threshold, playback preference, and storage limit stay in the local database.',
  },
  {
    id: 'database',
    label: 'Local database',
    state: 'active',
    detail: 'Video, session, quality, network, and queue tables are created on this computer.',
  },
  {
    id: 'history',
    label: 'YouTube history tracking',
    state: 'inactive',
    detail: 'Pages are recognized, but openings and watch time are not counted yet.',
  },
  {
    id: 'sessions',
    label: 'Playback sessions',
    state: 'inactive',
    detail: 'Session recovery is not running yet.',
  },
  {
    id: 'folder',
    label: 'Local folder',
    state: 'inactive',
    detail: 'Directory selection is not available in this version.',
  },
  {
    id: 'player',
    label: 'Local playback',
    state: 'active',
    detail: 'A linked local file replaces the YouTube player area and blocks its media requests for that tab.',
  },
  {
    id: 'bandwidth',
    label: 'Bandwidth analytics',
    state: 'inactive',
    detail: 'No network measurements are collected yet.',
  },
] as const;

export type Capability = (typeof CAPABILITIES)[number];

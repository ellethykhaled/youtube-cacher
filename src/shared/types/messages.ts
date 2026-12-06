import type { AppSettings, DownloadFormat, SettingsPatch, VideoRecord } from './records';

export interface PageHello {
  host: string;
  videoId: string | null;
  title?: string;
  channelName?: string;
  durationSec?: number | null;
}

export interface PlaybackReport extends PageHello {
  host: string;
  videoId: string;
  watchMs: number;
  open: boolean;
  qualityLabel: string | null;
  width: number | null;
  height: number | null;
  encodedBytes: number;
  confidence: 'measured' | 'partial' | 'estimated' | 'unknown';
  sessionId: string;
  ended?: boolean;
  skipSession?: boolean;
}

export type VideoSort = 'lastOpenedAt' | 'firstSeenAt' | 'openCount' | 'totalWatchMs' | 'title' | 'channelName';

export interface VideoListQuery {
  query?: string;
  sort?: VideoSort;
  offset?: number;
  limit?: number;
  localStatus?: VideoRecord['localStatus'];
}

export interface VideoListResult {
  items: VideoRecord[];
  total: number;
}

export interface OverviewStats {
  videoCount: number;
  sessionCount: number;
  localVideoCount: number;
  eligibleCount: number;
  totalWatchMs: number;
  youtubeWatchMs: number;
  localWatchMs: number;
  measuredNetworkBytes: number;
  estimatedSavedBytes: number;
  schemaVersion: number;
}

export interface SettingsView {
  settings: AppSettings;
  apiKeyConfigured: boolean;
  debuggerAvailable: boolean;
}

export interface PingView {
  schemaVersion: number;
  bootedAt: number;
  lastAlarmAt: number | null;
  lastContentHelloAt: number | null;
  debuggerAvailable: boolean;
}

export interface DownloadFormatStatus {
  state: 'idle' | 'queued' | 'running' | 'completed' | 'failed';
  error?: string;
  updatedAt?: number;
}

export interface DownloadStatusView {
  videoId: string;
  video: DownloadFormatStatus;
  audio: DownloadFormatStatus;
}

export interface DownloadStartResult {
  started: boolean;
  alreadyRunning: boolean;
  format: DownloadFormat;
  status: DownloadStatusView;
}

export interface ClientRequestMap {
  ping: { type: 'ping' };
  'settings.get': { type: 'settings.get' };
  'settings.update': { type: 'settings.update'; patch: SettingsPatch };
  'secrets.setYoutubeApiKey': { type: 'secrets.setYoutubeApiKey'; apiKey: string };
  'stats.overview': { type: 'stats.overview' };
  'videos.list': { type: 'videos.list' } & VideoListQuery;
  'videos.get': { type: 'videos.get'; videoId: string };
  'videos.download': { type: 'videos.download'; videoId: string; format: DownloadFormat; title?: string; channelName?: string };
  'content.hello': { type: 'content.hello'; page: PageHello };
  'content.playback': { type: 'content.playback'; report: PlaybackReport };
  'content.localPlayback.resolve': { type: 'content.localPlayback.resolve'; videoId: string | null; forceServer?: boolean };
  'content.audioMode.set': { type: 'content.audioMode.set'; videoId: string; audioOnly: boolean };
  'content.download.start': { type: 'content.download.start'; videoId: string; format: DownloadFormat; title?: string; channelName?: string };
  'content.download.status': { type: 'content.download.status'; videoId: string };
  'player.localPlayback.report': { type: 'player.localPlayback.report'; videoId: string; sessionId: string; open: boolean; watchMs: number; durationSec?: number | null; qualityLabel: string | null; width: number | null; height: number | null; ended?: boolean };
}

export type ClientRequest = ClientRequestMap[keyof ClientRequestMap];

export interface ResponseDataMap {
  ping: PingView;
  'settings.get': SettingsView;
  'settings.update': SettingsView;
  'secrets.setYoutubeApiKey': { configured: boolean };
  'stats.overview': OverviewStats;
  'videos.list': VideoListResult;
  'videos.get': { video: VideoRecord | null };
  'videos.download': DownloadStartResult;
  'content.hello': { accepted: true };
  'content.playback': { accepted: true };
  'content.localPlayback.resolve': { useLocal: boolean; redirected: boolean; audioOnly: boolean; needsPermission?: boolean };
  'content.audioMode.set': { audioOnly: boolean };
  'content.download.start': DownloadStartResult;
  'content.download.status': DownloadStatusView;
  'player.localPlayback.report': { accepted: true };
}

export type ResponseData<T extends ClientRequest['type']> = ResponseDataMap[T];

export interface SuccessResponse<T> {
  ok: true;
  data: T;
}

export interface FailureResponse {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export type Envelope<T> = SuccessResponse<T> | FailureResponse;

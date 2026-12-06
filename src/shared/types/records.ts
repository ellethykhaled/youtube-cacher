export type MeasurementConfidence = 'measured' | 'partial' | 'estimated' | 'unknown';

export type LocalFileStatus = 'none' | 'available' | 'missing' | 'corrupt' | 'unsupported';

export type MetadataSource = 'dom' | 'youtube-api' | 'file' | 'mixed';

export type PlaybackSource = 'youtube' | 'local';

export type SessionState = 'active' | 'paused' | 'ended' | 'interrupted';

export type CacheJobState = 'queued' | 'paused' | 'running' | 'failed' | 'completed' | 'cancelled';

export type CacheSourceType = 'import' | 'authorized-url' | 'user-export';

export type DownloadFormat = 'video' | 'audio';

export interface VideoRecord {
  videoId: string;
  title: string;
  channelName: string;
  channelId: string;
  description: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
  audioOnly: boolean;
  category: string | null;
  tags: string[];
  openCount: number;
  playCount: number;
  firstSeenAt: number;
  lastOpenedAt: number;
  totalWatchMs: number;
  cacheEligible: boolean;
  cacheEligibleAt: number | null;
  localStatus: LocalFileStatus;
  localRelativePath: string | null;
  fileSizeBytes: number | null;
  audioLocalStatus: LocalFileStatus;
  audioLocalRelativePath: string | null;
  audioFileSizeBytes: number | null;
  metadataSource: MetadataSource;
  metadataUpdatedAt: number;
}

export interface VideoMetadataInput {
  videoId: string;
  title: string;
  channelName: string;
  channelId: string;
  description: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
  category: string | null;
  tags: string[];
  metadataSource: MetadataSource;
}

export interface SessionRecord {
  id: string;
  videoId: string;
  tabId: number | null;
  source: PlaybackSource;
  state: SessionState;
  startedAt: number;
  endedAt: number | null;
  lastHeartbeatAt: number;
  watchMs: number;
  positionSec: number;
  playbackRate: number;
  completed: boolean;
  visible: boolean;
  endReason: string | null;
}

export interface QualityEventRecord {
  id: string;
  sessionId: string;
  videoId: string;
  observedAt: number;
  qualityLabel: string | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  codec: string | null;
  confidence: MeasurementConfidence;
  source: PlaybackSource;
}

export interface NetworkEventRecord {
  id: string;
  sessionId: string | null;
  videoId: string | null;
  tabId: number | null;
  observedAt: number;
  kind: 'video' | 'audio' | 'muxed' | 'caption' | 'other';
  encodedBytes: number;
  fromCache: boolean;
  confidence: MeasurementConfidence;
  host: string;
  requestKey: string;
  status: number | null;
  measurementSource: 'resource-timing' | 'cdp';
}

export interface CacheJobRecord {
  id: string;
  videoId: string;
  sourceType: CacheSourceType;
  sourceLabel: string;
  format?: DownloadFormat;
  state: CacheJobState;
  bytesWritten: number;
  bytesTotal: number | null;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  id: 'app';
  cacheOpenThreshold: number;
  autoLocalPlayback: boolean;
  storageLimitBytes: number | null;
  autoDownloadEligible: boolean;
  updatedAt: number;
}

export interface SettingsPatch {
  cacheOpenThreshold?: number;
  autoLocalPlayback?: boolean;
  storageLimitBytes?: number | null;
  autoDownloadEligible?: boolean;
}

export interface DirectoryHandleRecord {
  id: 'library';
  handle: FileSystemDirectoryHandle;
  folderId: string;
  name: string;
  savedAt: number;
}

export interface RuntimeStateRecord {
  id: 'runtime';
  bootedAt: number;
  lastAlarmAt: number | null;
  lastContentHelloAt: number | null;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
  seq?: number;
  at: number;
  level: LogLevel;
  scope: string;
  message: string;
  data: unknown;
}

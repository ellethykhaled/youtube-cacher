import Dexie, { type EntityTable } from 'dexie';
import { DB_NAME, SCHEMA_VERSION } from '@/shared/constants/product';
import type {
  AppSettings,
  CacheJobRecord,
  DirectoryHandleRecord,
  LogRecord,
  NetworkEventRecord,
  QualityEventRecord,
  RuntimeStateRecord,
  SessionRecord,
  VideoRecord,
} from '@/shared/types/records';

export interface SchemaMigration {
  version: number;
  stores: Record<string, string>;
}

export const MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    stores: {
      videos: 'videoId, channelId, channelName, category, title, lastOpenedAt, firstSeenAt, openCount, totalWatchMs, localStatus',
      sessions: 'id, videoId, tabId, startedAt, state, source',
      qualityEvents: 'id, sessionId, videoId, observedAt',
      networkEvents: 'id, videoId, sessionId, observedAt, requestKey',
      cacheJobs: 'id, videoId, state, updatedAt',
      settings: 'id',
      directoryHandles: 'id',
      logs: '++seq, at, level',
      runtimeState: 'id',
    },
  },
  {
    version: 2,
    stores: {
      videos: 'videoId, channelId, channelName, category, title, lastOpenedAt, firstSeenAt, openCount, totalWatchMs, localStatus',
      sessions: 'id, videoId, tabId, startedAt, state, source',
      qualityEvents: 'id, sessionId, videoId, observedAt',
      networkEvents: 'id, videoId, sessionId, observedAt, requestKey',
      cacheJobs: 'id, videoId, state, updatedAt',
      settings: 'id',
      directoryHandles: 'id',
      logs: '++seq, at, level',
      runtimeState: 'id',
    },
  },
  {
    version: 3,
    stores: {
      videos: 'videoId, channelId, channelName, category, title, lastOpenedAt, firstSeenAt, openCount, totalWatchMs, localStatus, audioLocalStatus',
      sessions: 'id, videoId, tabId, startedAt, state, source',
      qualityEvents: 'id, sessionId, videoId, observedAt',
      networkEvents: 'id, videoId, sessionId, observedAt, requestKey',
      cacheJobs: 'id, videoId, state, updatedAt',
      settings: 'id',
      directoryHandles: 'id',
      logs: '++seq, at, level',
      runtimeState: 'id',
    },
  },
];

export const TABLE_NAMES = Object.keys(MIGRATIONS[MIGRATIONS.length - 1]?.stores ?? {});

export class AppDatabase extends Dexie {
  videos!: EntityTable<VideoRecord, 'videoId'>;
  sessions!: EntityTable<SessionRecord, 'id'>;
  qualityEvents!: EntityTable<QualityEventRecord, 'id'>;
  networkEvents!: EntityTable<NetworkEventRecord, 'id'>;
  cacheJobs!: EntityTable<CacheJobRecord, 'id'>;
  settings!: EntityTable<AppSettings, 'id'>;
  directoryHandles!: EntityTable<DirectoryHandleRecord, 'id'>;
  logs!: EntityTable<LogRecord, 'seq'>;
  runtimeState!: EntityTable<RuntimeStateRecord, 'id'>;

  constructor(name = DB_NAME) {
    super(name);
    const versions = MIGRATIONS.map((migration) => migration.version);
    if (versions.some((version, index) => version <= (versions[index - 1] ?? 0))) {
      throw new Error('Database migrations must use increasing versions.');
    }
    this.version(1).stores(MIGRATIONS[0]!.stores);
    this.version(2).stores(MIGRATIONS[1]!.stores).upgrade(async (transaction) => {
      await transaction.table('videos').toCollection().modify((video) => {
        if (typeof video.audioOnly !== 'boolean') video.audioOnly = false;
      });
    });
    this.version(3).stores(MIGRATIONS[2]!.stores).upgrade(async (transaction) => {
      await transaction.table('videos').toCollection().modify((video) => {
        const rel = typeof video.localRelativePath === 'string' ? video.localRelativePath : null;
        const isAudioPath = rel != null && (/-audio\.[^.]+$/i.test(rel) || /\.(m4a|mp3|ogg|opus)$/i.test(rel));
        if (isAudioPath) {
          if (video.audioLocalRelativePath == null) {
            video.audioLocalStatus = video.localStatus ?? 'available';
            video.audioLocalRelativePath = rel;
            video.audioFileSizeBytes = video.fileSizeBytes ?? null;
          }
          video.localStatus = 'none';
          video.localRelativePath = null;
          video.fileSizeBytes = null;
        } else {
          if (video.audioLocalStatus == null) video.audioLocalStatus = 'none';
          if (video.audioLocalRelativePath === undefined) video.audioLocalRelativePath = null;
          if (video.audioFileSizeBytes === undefined) video.audioFileSizeBytes = null;
        }
      });
    });
  }
}

let singleton: AppDatabase | null = null;

export function getDatabase(): AppDatabase {
  singleton ??= new AppDatabase();
  return singleton;
}

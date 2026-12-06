import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDatabase } from '@/storage/db';
import type { AppSettings, CacheJobRecord, VideoRecord } from '@/shared/types/records';
import {
  executeDownloadJob,
  getDownloadStatus,
  queueEligibleDownload,
  startManualDownload,
} from '@/background/nativeDownloader';
import { verifyLocalVideoReady } from '@/library/libraryService';

function makeVideoRecord(overrides: Partial<VideoRecord> = {}): VideoRecord {
  return {
    videoId: '5ek2Thq3G7M',
    title: 'Sample Video',
    channelName: 'Sample Channel',
    channelId: '',
    description: '',
    durationSec: 120,
    thumbnailUrl: null,
    audioOnly: false,
    category: null,
    tags: [],
    openCount: 1,
    playCount: 0,
    firstSeenAt: 1000,
    lastOpenedAt: 1000,
    totalWatchMs: 0,
    cacheEligible: false,
    cacheEligibleAt: null,
    localStatus: 'none',
    localRelativePath: null,
    fileSizeBytes: null,
    audioLocalStatus: 'none',
    audioLocalRelativePath: null,
    audioFileSizeBytes: null,
    metadataSource: 'dom',
    metadataUpdatedAt: 1000,
    ...overrides,
  };
}

function createInMemoryDb(initial: {
  videos?: VideoRecord[];
  cacheJobs?: CacheJobRecord[];
  settings?: AppSettings;
} = {}) {
  const videos = new Map<string, VideoRecord>((initial.videos ?? []).map((v) => [v.videoId, { ...v }]));
  const cacheJobs = new Map<string, CacheJobRecord>((initial.cacheJobs ?? []).map((j) => [j.id, { ...j }]));
  const settings = new Map<string, AppSettings>(initial.settings ? [[initial.settings.id, { ...initial.settings }]] : []);
  const directoryHandles = new Map<string, unknown>();

  const db = {
    videos: {
      get: async (id: string) => videos.get(id),
      put: async (record: VideoRecord) => {
        videos.set(record.videoId, { ...record });
        return record.videoId;
      },
      update: async (id: string, patch: Partial<VideoRecord>) => {
        const current = videos.get(id);
        if (!current) return 0;
        videos.set(id, { ...current, ...patch });
        return 1;
      },
      toArray: async () => [...videos.values()].map((v) => ({ ...v })),
    },
    cacheJobs: {
      get: async (id: string) => cacheJobs.get(id),
      put: async (record: CacheJobRecord) => {
        cacheJobs.set(record.id, { ...record });
        return record.id;
      },
      update: async (id: string, patch: Partial<CacheJobRecord>) => {
        const current = cacheJobs.get(id);
        if (!current) return 0;
        cacheJobs.set(id, { ...current, ...patch });
        return 1;
      },
      toArray: async () => [...cacheJobs.values()].map((j) => ({ ...j })),
    },
    settings: {
      get: async (id: string) => settings.get(id),
    },
    directoryHandles: {
      get: async (id: string) => directoryHandles.get(id),
    },
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    },
  };

  return { db: db as unknown as AppDatabase, videos, cacheJobs, settings, directoryHandles };
}

function mockNativeHost(
  handler: (request: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>,
) {
  const connectNative = vi.fn(() => {
    const listeners: Array<(reply: unknown) => void> = [];
    return {
      onMessage: {
        addListener: (cb: (reply: unknown) => void) => {
          listeners.push(cb);
        },
      },
      onDisconnect: {
        addListener: () => undefined,
      },
      postMessage: (request: Record<string, unknown>) => {
        void Promise.resolve(handler(request)).then((reply) => {
          for (const listener of listeners) listener(reply);
        });
      },
      disconnect: () => undefined,
    };
  });

  vi.stubGlobal('chrome', {
    runtime: {
      connectNative,
      lastError: null,
    },
  });

  return connectNative;
}

let activeMockDb: AppDatabase | null = null;
vi.mock('@/storage/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/storage/db')>();
  return {
    ...actual,
    getDatabase: () => {
      if (!activeMockDb) throw new Error('Test DB not initialized');
      return activeMockDb;
    },
  };
});

describe('native downloader failure handling, validation, and concurrency', () => {
  beforeEach(() => {
    activeMockDb = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records WinError 32 video rename failures without marking video completed or affecting audio', async () => {
    const videoId = '5ek2Thq3G7M';
    const { db, videos, cacheJobs } = createInMemoryDb({
      videos: [makeVideoRecord({ videoId })],
      cacheJobs: [
        {
          id: `yt-${videoId}`,
          videoId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${videoId}`,
          format: 'video',
          state: 'running',
          bytesWritten: 0,
          bytesTotal: null,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    mockNativeHost(() => ({
      ok: false,
      error:
        'The video file could not be finalized because it is locked by another process (WinError 32). Close any local player or program using the file and retry; partial files were preserved.',
    }));

    await expect(executeDownloadJob(db, videoId, 'video')).rejects.toThrow(/WinError 32/);

    const video = videos.get(videoId)!;
    expect(video.localStatus).toBe('none');
    expect(video.localRelativePath).toBeNull();
    expect(video.fileSizeBytes).toBeNull();
    expect(video.audioLocalStatus).toBe('none');

    const status = await getDownloadStatus(db, videoId);
    expect(status.video.state).toBe('failed');
    expect(status.video.error).toContain('WinError 32');
    expect(status.audio.state).toBe('idle');
    expect(cacheJobs.get(`yt-${videoId}`)?.state).toBe('failed');
  });

  it('rejects mismatched or invalid audio success responses and accepts valid m4a/webm responses', async () => {
    const videoId = '5ek2Thq3G7M';
    const { db, videos } = createInMemoryDb({
      videos: [makeVideoRecord({ videoId })],
      cacheJobs: [
        {
          id: `yt-${videoId}-audio`,
          videoId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${videoId}`,
          format: 'audio',
          state: 'running',
          bytesWritten: 0,
          bytesTotal: null,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });

    // Simulate legacy/mismatched response returning a video file for an audio request
    mockNativeHost(() => ({
      ok: true,
      videoId,
      fileName: `${videoId}.mp4`,
      extension: 'mp4',
      sizeBytes: 8_136_442,
    }));

    await expect(executeDownloadJob(db, videoId, 'audio')).rejects.toThrow(
      /The native downloader completed without valid file details/,
    );
    expect(videos.get(videoId)?.audioLocalStatus).toBe('none');
    expect((await getDownloadStatus(db, videoId)).audio.state).toBe('failed');

    // Simulate 0-byte audio response
    mockNativeHost(() => ({
      ok: true,
      videoId,
      format: 'audio',
      fileName: `${videoId}-audio.m4a`,
      extension: 'm4a',
      sizeBytes: 0,
    }));
    await expect(executeDownloadJob(db, videoId, 'audio')).rejects.toThrow(
      /The native downloader completed without valid file details/,
    );

    // Valid webm audio response succeeds
    mockNativeHost(() => ({
      ok: true,
      videoId,
      format: 'audio',
      fileName: `${videoId}-audio.webm`,
      extension: 'webm',
      sizeBytes: 945_120,
    }));
    await executeDownloadJob(db, videoId, 'audio');

    const record = videos.get(videoId)!;
    expect(record.audioLocalStatus).toBe('available');
    expect(record.audioLocalRelativePath).toBe(`videos/${videoId}-audio.webm`);
    expect(record.audioFileSizeBytes).toBe(945_120);
    expect(record.localStatus).toBe('none');
  });

  it('deduplicates concurrent requests for the same format while allowing video and audio in parallel', async () => {
    const videoId = '5ek2Thq3G7M';
    const { db, videos } = createInMemoryDb({
      videos: [makeVideoRecord({ videoId })],
    });

    let releaseVideo!: (value: Record<string, unknown>) => void;
    const videoPromise = new Promise<Record<string, unknown>>((resolve) => {
      releaseVideo = resolve;
    });

    const connectNative = mockNativeHost(async (req) => {
      if (req.format === 'video') {
        return videoPromise;
      }
      return {
        ok: true,
        videoId,
        format: 'audio',
        fileName: `${videoId}-audio.m4a`,
        extension: 'm4a',
        sizeBytes: 512_000,
      };
    });

    const first = await startManualDownload(db, { videoId, format: 'video' });
    const duplicate = await startManualDownload(db, { videoId, format: 'video' });
    const audio = await startManualDownload(db, { videoId, format: 'audio' });

    expect(first.started).toBe(true);
    expect(first.alreadyRunning).toBe(false);
    expect(duplicate.started).toBe(false);
    expect(duplicate.alreadyRunning).toBe(true);
    expect(audio.started).toBe(true);
    expect(connectNative).toHaveBeenCalledTimes(2);

    releaseVideo({
      ok: true,
      videoId,
      format: 'video',
      fileName: `${videoId}.mp4`,
      extension: 'mp4',
      sizeBytes: 8_136_442,
    });

    await vi.waitFor(() => {
      expect(videos.get(videoId)?.localStatus).toBe('available');
      expect(videos.get(videoId)?.audioLocalStatus).toBe('available');
    });
  });

  it('keeps audioOnly preference scoped to playback rather than overriding automatic or manual downloads', async () => {
    const videoId = '5ek2Thq3G7M';
    const { db, videos, directoryHandles } = createInMemoryDb({
      videos: [
        makeVideoRecord({
          videoId,
          audioOnly: true,
          cacheEligible: true,
          localStatus: 'available',
          localRelativePath: `videos/${videoId}.mp4`,
          fileSizeBytes: 8_000_000,
          audioLocalStatus: 'available',
          audioLocalRelativePath: `videos/${videoId}-audio.m4a`,
          audioFileSizeBytes: 900_000,
        }),
      ],
    });
    activeMockDb = db;

    const files: Record<string, { size: number; name: string; text?: () => Promise<string> }> = {
      [`${videoId}.mp4`]: { size: 8_000_000, name: `${videoId}.mp4` },
      [`${videoId}-audio.m4a`]: { size: 900_000, name: `${videoId}-audio.m4a` },
      '.youtube-cacher-folder-id': {
        size: 32,
        name: '.youtube-cacher-folder-id',
        text: async () => 'folder-123',
      },
    };
    const mockRootHandle = {
      name: 'YT Videos',
      queryPermission: async () => 'granted',
      getDirectoryHandle: async () => ({
        getFileHandle: async (name: string) => ({
          getFile: async () => files[name]!,
        }),
      }),
    } as unknown as FileSystemDirectoryHandle;
    directoryHandles.set('library', { id: 'library', handle: mockRootHandle, folderId: 'folder-123', name: 'YT Videos', savedAt: 1 });

    // Playback respects audioOnly preference by selecting the audio candidate
    const ready = await verifyLocalVideoReady(videoId, 'audio');
    expect(ready.ready).toBe(true);
    if (ready.ready) expect(ready.format).toBe('audio');

    // Automatic download still targets video format, not audio
    const autoVideoId = 'zzzzzzzzzzz';
    const autoRecord = makeVideoRecord({ videoId: autoVideoId, audioOnly: true, cacheEligible: true });
    await db.videos.put(autoRecord);
    const connectNative = mockNativeHost((req) => ({
      ok: true,
      videoId: autoVideoId,
      format: req.format,
      fileName: `${autoVideoId}.mp4`,
      extension: 'mp4',
      sizeBytes: 2_000_000,
    }));
    await queueEligibleDownload(db, autoRecord, true);
    expect(connectNative).toHaveBeenCalledTimes(1);
    expect(videos.get(autoVideoId)?.localStatus).toBe('available');
    expect(videos.get(autoVideoId)?.audioLocalStatus).toBe('none');
  });
});

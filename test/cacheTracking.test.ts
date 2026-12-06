import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDatabase } from '@/storage/db';
import type { AppSettings, CacheJobRecord, DownloadFormat, VideoRecord } from '@/shared/types/records';
import { executeDownloadJob, getDownloadStatus, startManualDownload } from '@/background/nativeDownloader';
import { calculateLibraryBytes, loadLocalVideo, rescanLibraryFolder, verifyLocalVideoReady } from '@/library/libraryService';
import { VideoRepository } from '@/storage/repositories/videoRepository';
import { StatsRepository } from '@/storage/repositories/statsRepository';
import { MIGRATIONS } from '@/storage/db';

function makeVideoRecord(overrides: Partial<VideoRecord> = {}): VideoRecord {
  return {
    videoId: 'dQw4w9WgXcQ',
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
    sessions: {
      toArray: async () => [],
    },
    networkEvents: {
      toArray: async () => [],
    },
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    },
  };

  return { db: db as unknown as AppDatabase, videos, cacheJobs, settings, directoryHandles };
}

function mockNativeHost(handler: (request: Record<string, unknown>) => Record<string, unknown>) {
  const listeners: Array<(reply: unknown) => void> = [];
  const connectNative = vi.fn(() => ({
    onMessage: {
      addListener: (cb: (reply: unknown) => void) => {
        listeners.push(cb);
      },
    },
    onDisconnect: {
      addListener: () => undefined,
    },
    postMessage: (request: Record<string, unknown>) => {
      const reply = handler(request);
      queueMicrotask(() => {
        for (const listener of listeners) listener(reply);
      });
    },
    disconnect: () => undefined,
  }));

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

describe('independent video and audio cache tracking', () => {
  beforeEach(() => {
    activeMockDb = null;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records video-only downloads in video fields without setting audio fields', async () => {
    const videoId = 'dQw4w9WgXcQ';
    const { db, videos } = createInMemoryDb({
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
      ok: true,
      videoId,
      format: 'video',
      fileName: `${videoId}.mp4`,
      extension: 'mp4',
      sizeBytes: 5_000_000,
    }));

    await executeDownloadJob(db, videoId, 'video');

    const record = videos.get(videoId)!;
    expect(record.localStatus).toBe('available');
    expect(record.localRelativePath).toBe(`videos/${videoId}.mp4`);
    expect(record.fileSizeBytes).toBe(5_000_000);
    expect(record.audioLocalStatus).toBe('none');
    expect(record.audioLocalRelativePath).toBeNull();
    expect(record.audioFileSizeBytes).toBeNull();
  });

  it('records audio-only downloads in audio fields without mislabeling video as available', async () => {
    const videoId = 'dQw4w9WgXcQ';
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

    mockNativeHost(() => ({
      ok: true,
      videoId,
      format: 'audio',
      fileName: `${videoId}-audio.m4a`,
      extension: 'm4a',
      sizeBytes: 1_200_000,
    }));

    await executeDownloadJob(db, videoId, 'audio');

    const record = videos.get(videoId)!;
    expect(record.localStatus).toBe('none');
    expect(record.localRelativePath).toBeNull();
    expect(record.fileSizeBytes).toBeNull();
    expect(record.audioLocalStatus).toBe('available');
    expect(record.audioLocalRelativePath).toBe(`videos/${videoId}-audio.m4a`);
    expect(record.audioFileSizeBytes).toBe(1_200_000);
  });

  it('preserves both files and independent statuses when both formats are downloaded', async () => {
    const videoId = 'dQw4w9WgXcQ';
    const { db, videos } = createInMemoryDb({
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

    mockNativeHost((req) => {
      const format = req.format as DownloadFormat;
      return format === 'audio'
        ? { ok: true, videoId, format: 'audio', fileName: `${videoId}-audio.m4a`, extension: 'm4a', sizeBytes: 900_000 }
        : { ok: true, videoId, format: 'video', fileName: `${videoId}.mp4`, extension: 'mp4', sizeBytes: 4_500_000 };
    });

    await executeDownloadJob(db, videoId, 'video');
    await executeDownloadJob(db, videoId, 'audio');

    const record = videos.get(videoId)!;
    expect(record.localStatus).toBe('available');
    expect(record.localRelativePath).toBe(`videos/${videoId}.mp4`);
    expect(record.fileSizeBytes).toBe(4_500_000);
    expect(record.audioLocalStatus).toBe('available');
    expect(record.audioLocalRelativePath).toBe(`videos/${videoId}-audio.m4a`);
    expect(record.audioFileSizeBytes).toBe(900_000);

    const status = await getDownloadStatus(db, videoId);
    expect(status.video.state).toBe('completed');
    expect(status.audio.state).toBe('completed');
  });

  it('starts manual downloads immediately without checking automatic cache eligibility', async () => {
    const videoId = 'aaaaaaaaaaa';
    const { db, videos } = createInMemoryDb({
      videos: [makeVideoRecord({ videoId, cacheEligible: false, openCount: 1 })],
      settings: {
        id: 'app',
        cacheOpenThreshold: 5,
        autoLocalPlayback: true,
        storageLimitBytes: null,
        autoDownloadEligible: false,
        updatedAt: 1,
      },
    });

    mockNativeHost(() => ({
      ok: true,
      videoId,
      format: 'audio',
      fileName: `${videoId}-audio.m4a`,
      extension: 'm4a',
      sizeBytes: 800_000,
    }));

    const result = await startManualDownload(db, {
      videoId,
      format: 'audio',
      title: 'Ineligible Video',
      channelName: 'Channel',
    });

    expect(result.started).toBe(true);
    expect(result.alreadyRunning).toBe(false);
    expect(result.format).toBe('audio');
    expect(result.status.audio.state).toBe('running');

    // Wait for background executeDownloadJob microtask chain to finish
    await vi.waitFor(() => {
      expect(videos.get(videoId)?.audioLocalStatus).toBe('available');
    });
    expect(videos.get(videoId)?.localStatus).toBe('none');
  });

  it('accounts for both formats in storage limits without double-counting replaced files', async () => {
    const videoA = makeVideoRecord({
      videoId: 'aaaaaaaaaaa',
      localStatus: 'available',
      localRelativePath: 'videos/aaaaaaaaaaa.mp4',
      fileSizeBytes: 500,
      audioLocalStatus: 'available',
      audioLocalRelativePath: 'videos/aaaaaaaaaaa-audio.m4a',
      audioFileSizeBytes: 200,
    });
    const videoB = makeVideoRecord({
      videoId: 'bbbbbbbbbbb',
      audioLocalStatus: 'available',
      audioLocalRelativePath: 'videos/bbbbbbbbbbb-audio.m4a',
      audioFileSizeBytes: 300,
    });

    // Total across all formats = 500 + 200 + 300 = 1000
    expect(calculateLibraryBytes([videoA, videoB])).toBe(1000);
    // Replacing videoA's video (500) keeps videoA's audio (200) and videoB's audio (300) = 500
    expect(calculateLibraryBytes([videoA, videoB], { videoId: 'aaaaaaaaaaa', format: 'video' })).toBe(500);
    // Replacing videoA's audio (200) keeps videoA's video (500) and videoB's audio (300) = 800
    expect(calculateLibraryBytes([videoA, videoB], { videoId: 'aaaaaaaaaaa', format: 'audio' })).toBe(800);

    const { db, cacheJobs } = createInMemoryDb({
      videos: [videoA, videoB],
      cacheJobs: [
        {
          id: 'yt-aaaaaaaaaaa',
          videoId: 'aaaaaaaaaaa',
          sourceType: 'authorized-url',
          sourceLabel: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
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
      settings: {
        id: 'app',
        cacheOpenThreshold: 3,
        autoLocalPlayback: true,
        storageLimitBytes: 1000,
        autoDownloadEligible: false,
        updatedAt: 1,
      },
    });

    const deletedRequests: Array<Record<string, unknown>> = [];
    mockNativeHost((req) => {
      if (req.type === 'delete') {
        deletedRequests.push(req);
        return { ok: true };
      }
      // Replacing videoA's video (was 500) with 600: 200 + 300 + 600 = 1100 > 1000 -> exceeds limit!
      return {
        ok: true,
        videoId: 'aaaaaaaaaaa',
        format: 'video',
        fileName: 'aaaaaaaaaaa.mp4',
        extension: 'mp4',
        sizeBytes: 600,
      };
    });

    await expect(executeDownloadJob(db, 'aaaaaaaaaaa', 'video')).rejects.toThrow(/storage limit/i);
    expect(deletedRequests).toEqual([{ type: 'delete', videoId: 'aaaaaaaaaaa', format: 'video' }]);
    expect(cacheJobs.get('yt-aaaaaaaaaaa')?.state).toBe('failed');
  });

  it('migrates legacy audio-only records and keeps existing video records usable', async () => {
    // Verify schema version 3 is registered in MIGRATIONS
    expect(MIGRATIONS.map((m) => m.version)).toEqual([1, 2, 3]);

    // Simulate the v3 upgrade logic on existing records
    const legacyAudioOnly = {
      videoId: 'ccccccccccc',
      localStatus: 'available',
      localRelativePath: 'videos/ccccccccccc-audio.m4a',
      fileSizeBytes: 420_000,
    } as Record<string, unknown>;
    const legacyVideoOnly = {
      videoId: 'ddddddddddd',
      localStatus: 'available',
      localRelativePath: 'videos/ddddddddddd.mp4',
      fileSizeBytes: 2_500_000,
    } as Record<string, unknown>;

    const { db, videos, directoryHandles } = createInMemoryDb({
      videos: [
        makeVideoRecord({
          videoId: 'ccccccccccc',
          localStatus: legacyAudioOnly.localStatus as VideoRecord['localStatus'],
          localRelativePath: legacyAudioOnly.localRelativePath as string,
          fileSizeBytes: legacyAudioOnly.fileSizeBytes as number,
        }),
        makeVideoRecord({
          videoId: 'ddddddddddd',
          localStatus: legacyVideoOnly.localStatus as VideoRecord['localStatus'],
          localRelativePath: legacyVideoOnly.localRelativePath as string,
          fileSizeBytes: legacyVideoOnly.fileSizeBytes as number,
        }),
      ],
    });
    activeMockDb = db;

    const files: Record<string, { size: number; name: string }> = {
      'ccccccccccc-audio.m4a': { size: 420_000, name: 'ccccccccccc-audio.m4a' },
      'ddddddddddd.mp4': { size: 2_500_000, name: 'ddddddddddd.mp4' },
      '.youtube-cacher-folder-id': { size: 10, name: '.youtube-cacher-folder-id' },
    };

    const mockVideosDir = {
      getFileHandle: async (name: string) => {
        if (!files[name]) throw new DOMException('Not found', 'NotFoundError');
        return {
          getFile: async () => ({
            size: files[name]!.size,
            name,
            text: async () => 'folder-123',
          }),
        };
      },
      values: async function* () {
        for (const name of Object.keys(files)) {
          if (name.startsWith('.')) continue;
          yield {
            kind: 'file',
            name,
            getFile: async () => ({ size: files[name]!.size, name }),
          };
        }
      },
    };
    const mockRootHandle = {
      name: 'Library',
      queryPermission: async () => 'granted',
      getDirectoryHandle: async (name: string) => {
        if (name !== 'videos') throw new DOMException('Not found', 'NotFoundError');
        return mockVideosDir;
      },
    } as unknown as FileSystemDirectoryHandle;

    directoryHandles.set('library', { id: 'library', handle: mockRootHandle, folderId: 'folder-123', name: 'Library', savedAt: 1 });

    // rescanLibraryFolder should also repair legacy audio-only records and preserve video-only records
    const scanResult = await rescanLibraryFolder(mockRootHandle);
    expect(scanResult.repaired).toBeGreaterThanOrEqual(1);

    const audioRec = videos.get('ccccccccccc')!;
    expect(audioRec.localStatus).toBe('none');
    expect(audioRec.localRelativePath).toBeNull();
    expect(audioRec.audioLocalStatus).toBe('available');
    expect(audioRec.audioLocalRelativePath).toBe('videos/ccccccccccc-audio.m4a');
    expect(audioRec.audioFileSizeBytes).toBe(420_000);

    const videoRec = videos.get('ddddddddddd')!;
    expect(videoRec.localStatus).toBe('available');
    expect(videoRec.localRelativePath).toBe('videos/ddddddddddd.mp4');
    expect(videoRec.audioLocalStatus).toBe('none');

    // Playback resolution & loading selects the right file per format
    const loadedAudio = await loadLocalVideo('ccccccccccc', 'video');
    expect(loadedAudio?.format).toBe('audio');
    expect(loadedAudio?.relativePath).toBe('videos/ccccccccccc-audio.m4a');

    const readyAudio = await verifyLocalVideoReady('ccccccccccc', 'audio');
    expect(readyAudio.ready).toBe(true);
    if (readyAudio.ready) expect(readyAudio.format).toBe('audio');

    const stats = await new StatsRepository(db).overview();
    expect(stats.localVideoCount).toBe(2);
  });

  it('loads the matching format file when both video and audio are available', async () => {
    const videoId = 'eeeeeeeeeee';
    const { db, directoryHandles } = createInMemoryDb({
      videos: [
        makeVideoRecord({
          videoId,
          localStatus: 'available',
          localRelativePath: `videos/${videoId}.mp4`,
          fileSizeBytes: 3_000_000,
          audioLocalStatus: 'available',
          audioLocalRelativePath: `videos/${videoId}-audio.m4a`,
          audioFileSizeBytes: 700_000,
        }),
      ],
    });
    activeMockDb = db;

    const files: Record<string, { size: number; name: string }> = {
      [`${videoId}.mp4`]: { size: 3_000_000, name: `${videoId}.mp4` },
      [`${videoId}-audio.m4a`]: { size: 700_000, name: `${videoId}-audio.m4a` },
    };
    const mockRootHandle = {
      name: 'Library',
      queryPermission: async () => 'granted',
      getDirectoryHandle: async () => ({
        getFileHandle: async (name: string) => ({
          getFile: async () => ({ size: files[name]!.size, name }),
        }),
      }),
    } as unknown as FileSystemDirectoryHandle;
    directoryHandles.set('library', { id: 'library', handle: mockRootHandle, folderId: 'folder-123', name: 'Library', savedAt: 1 });

    const videoLoaded = await loadLocalVideo(videoId, 'video');
    expect(videoLoaded?.format).toBe('video');
    expect(videoLoaded?.relativePath).toBe(`videos/${videoId}.mp4`);

    const audioLoaded = await loadLocalVideo(videoId, 'audio');
    expect(audioLoaded?.format).toBe('audio');
    expect(audioLoaded?.relativePath).toBe(`videos/${videoId}-audio.m4a`);

    // Repository attachLocalFile preserves existing format when attaching the other
    const repo = new VideoRepository(db);
    const updated = await repo.attachLocalFile({
      videoId,
      title: 'Updated Title',
      relativePath: `videos/${videoId}-audio.webm`,
      sizeBytes: 650_000,
      format: 'audio',
    });
    expect(updated.localStatus).toBe('available');
    expect(updated.localRelativePath).toBe(`videos/${videoId}.mp4`);
    expect(updated.audioLocalStatus).toBe('available');
    expect(updated.audioLocalRelativePath).toBe(`videos/${videoId}-audio.webm`);
    expect(updated.audioFileSizeBytes).toBe(650_000);
  });
});

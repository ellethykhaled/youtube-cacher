import { describe, expect, it } from 'vitest';
import type { AppDatabase } from '@/storage/db';
import type { CacheJobRecord, NetworkEventRecord, QualityEventRecord, SessionRecord, VideoRecord } from '@/shared/types/records';
import { deleteTrackedVideo } from '@/library/libraryService';
import { StatsRepository } from '@/storage/repositories/statsRepository';
import { VideoRepository } from '@/storage/repositories/videoRepository';

function makeVideo(overrides: Partial<VideoRecord> = {}): VideoRecord {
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
    openCount: 3,
    playCount: 1,
    firstSeenAt: 1000,
    lastOpenedAt: 2000,
    totalWatchMs: 30_000,
    cacheEligible: true,
    cacheEligibleAt: 2000,
    localStatus: 'none',
    localRelativePath: null,
    fileSizeBytes: null,
    audioLocalStatus: 'none',
    audioLocalRelativePath: null,
    audioFileSizeBytes: null,
    metadataSource: 'dom',
    metadataUpdatedAt: 2000,
    ...overrides,
  };
}

function createDeleteTestDb(initial: {
  videos?: VideoRecord[];
  cacheJobs?: CacheJobRecord[];
  sessions?: SessionRecord[];
  qualityEvents?: QualityEventRecord[];
  networkEvents?: NetworkEventRecord[];
} = {}) {
  const videos = new Map<string, VideoRecord>((initial.videos ?? []).map((v) => [v.videoId, { ...v }]));
  const cacheJobs = new Map<string, CacheJobRecord>((initial.cacheJobs ?? []).map((j) => [j.id, { ...j }]));
  const sessions = new Map<string, SessionRecord>((initial.sessions ?? []).map((s) => [s.id, { ...s }]));
  const qualityEvents = new Map<string, QualityEventRecord>((initial.qualityEvents ?? []).map((q) => [q.id, { ...q }]));
  const networkEvents = new Map<string, NetworkEventRecord>((initial.networkEvents ?? []).map((n) => [n.id, { ...n }]));

  function whereVideoId<T extends { videoId: string | null }>(store: Map<string, T>, idKey: keyof T) {
    return {
      where: (_field: string) => ({
        equals: (videoId: string) => ({
          toArray: async () => [...store.values()].filter((row) => row.videoId === videoId).map((row) => ({ ...row })),
          delete: async () => {
            let count = 0;
            for (const [k, row] of store) {
              if (row.videoId === videoId) {
                store.delete(k);
                count += 1;
              }
            }
            return count;
          },
        }),
      }),
      toArray: async () => [...store.values()].map((row) => ({ ...row })),
      get: async (id: string) => store.get(id),
      delete: async (id: string) => {
        store.delete(id);
      },
      put: async (row: T) => {
        store.set(String(row[idKey]), { ...row });
        return String(row[idKey]);
      },
    };
  }

  const db = {
    videos: whereVideoId(videos, 'videoId'),
    cacheJobs: whereVideoId(cacheJobs, 'id'),
    sessions: whereVideoId(sessions, 'id'),
    qualityEvents: whereVideoId(qualityEvents, 'id'),
    networkEvents: whereVideoId(networkEvents, 'id'),
    directoryHandles: {
      get: async () => undefined,
    },
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    },
  };

  return { db: db as unknown as AppDatabase, videos, cacheJobs, sessions, qualityEvents, networkEvents };
}

function createMockRootHandle(
  initialFiles: Record<string, boolean>,
  options: { permission?: PermissionState; failOnRemove?: Set<string> } = {},
) {
  const files = new Set(Object.keys(initialFiles).filter((k) => initialFiles[k]));
  const perm = options.permission ?? 'granted';

  return {
    files,
    handle: {
      name: 'Library',
      queryPermission: async () => perm,
      requestPermission: async () => perm,
      getDirectoryHandle: async (dirName: string) => {
        if (dirName !== 'videos') {
          throw new DOMException('Not found', 'NotFoundError');
        }
        return {
          removeEntry: async (fileName: string) => {
            const rel = `videos/${fileName}`;
            if (options.failOnRemove?.has(rel)) {
              throw new Error('Disk is read-only');
            }
            if (!files.has(rel)) {
              throw new DOMException('File not found', 'NotFoundError');
            }
            files.delete(rel);
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle,
  };
}

describe('deleteTrackedVideo', () => {
  it('deletes video, audio, local files, download jobs, and updates stats immediately', async () => {
    const targetId = 'dQw4w9WgXcQ';
    const otherId = 'aaaaaaaaaaa';
    const { db, videos, cacheJobs, sessions, qualityEvents, networkEvents } = createDeleteTestDb({
      videos: [
        makeVideo({
          videoId: targetId,
          localStatus: 'available',
          localRelativePath: `videos/${targetId}.mp4`,
          fileSizeBytes: 5_000_000,
          audioLocalStatus: 'available',
          audioLocalRelativePath: `videos/${targetId}-audio.m4a`,
          audioFileSizeBytes: 900_000,
        }),
        makeVideo({
          videoId: otherId,
          title: 'Other Video',
          cacheEligible: false,
          openCount: 1,
          totalWatchMs: 5_000,
        }),
      ],
      cacheJobs: [
        {
          id: `yt-${targetId}`,
          videoId: targetId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${targetId}`,
          format: 'video',
          state: 'completed',
          bytesWritten: 5_000_000,
          bytesTotal: 5_000_000,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: `yt-${targetId}-audio`,
          videoId: targetId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${targetId}`,
          format: 'audio',
          state: 'completed',
          bytesWritten: 900_000,
          bytesTotal: 900_000,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 2,
        },
        {
          id: `yt-${otherId}`,
          videoId: otherId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${otherId}`,
          format: 'video',
          state: 'failed',
          bytesWritten: 0,
          bytesTotal: null,
          attempts: 1,
          lastError: 'Network error',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      sessions: [
        {
          id: 'sess-target',
          videoId: targetId,
          tabId: 1,
          source: 'youtube',
          state: 'ended',
          startedAt: 1000,
          endedAt: 2000,
          lastHeartbeatAt: 2000,
          watchMs: 30_000,
          positionSec: 0,
          playbackRate: 1,
          completed: true,
          visible: true,
          endReason: 'ended',
        },
      ],
      qualityEvents: [
        {
          id: 'qe-target',
          sessionId: 'sess-target',
          videoId: targetId,
          observedAt: 1500,
          qualityLabel: '1080p',
          width: 1920,
          height: 1080,
          frameRate: null,
          codec: null,
          confidence: 'measured',
          source: 'youtube',
        },
      ],
      networkEvents: [
        {
          id: 'ne-target',
          sessionId: 'sess-target',
          videoId: targetId,
          tabId: 1,
          observedAt: 1500,
          kind: 'muxed',
          encodedBytes: 2_000_000,
          fromCache: false,
          confidence: 'partial',
          host: 'googlevideo.com',
          requestKey: 'k1',
          status: 200,
          measurementSource: 'resource-timing',
        },
      ],
    });

    const mockFs = createMockRootHandle({
      [`videos/${targetId}.mp4`]: true,
      [`videos/${targetId}-audio.m4a`]: true,
    });

    const result = await deleteTrackedVideo(targetId, { db, handle: mockFs.handle });

    expect(result.deleted).toBe(true);
    expect(result.deletedPaths).toEqual([`videos/${targetId}.mp4`, `videos/${targetId}-audio.m4a`]);
    expect(result.missingPaths).toEqual([]);
    expect(mockFs.files.size).toBe(0);

    expect(videos.has(targetId)).toBe(false);
    expect(videos.has(otherId)).toBe(true);
    expect(cacheJobs.has(`yt-${targetId}`)).toBe(false);
    expect(cacheJobs.has(`yt-${targetId}-audio`)).toBe(false);
    expect(cacheJobs.has(`yt-${otherId}`)).toBe(true);
    expect(sessions.size).toBe(0);
    expect(qualityEvents.size).toBe(0);
    expect(networkEvents.size).toBe(0);

    const overview = await new StatsRepository(db).overview();
    expect(overview.videoCount).toBe(1);
    expect(overview.localVideoCount).toBe(0);
    expect(overview.eligibleCount).toBe(0);
    expect(overview.totalWatchMs).toBe(5_000);
    expect(overview.measuredNetworkBytes).toBe(0);

    const listed = await new VideoRepository(db).list();
    expect(listed.total).toBe(1);
    expect(listed.items[0]?.videoId).toBe(otherId);
  });

  it('handles missing local files safely and still removes tracking data', async () => {
    const targetId = 'bbbbbbbbbbb';
    const { db, videos, cacheJobs } = createDeleteTestDb({
      videos: [
        makeVideo({
          videoId: targetId,
          localStatus: 'available',
          localRelativePath: `videos/${targetId}.mp4`,
          fileSizeBytes: 1_000_000,
        }),
      ],
      cacheJobs: [
        {
          id: `yt-${targetId}`,
          videoId: targetId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${targetId}`,
          format: 'video',
          state: 'completed',
          bytesWritten: 1_000_000,
          bytesTotal: 1_000_000,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });

    const mockFs = createMockRootHandle({});
    const result = await deleteTrackedVideo(targetId, { db, handle: mockFs.handle });

    expect(result.deleted).toBe(true);
    expect(result.deletedPaths).toEqual([]);
    expect(result.missingPaths).toEqual([`videos/${targetId}.mp4`]);
    expect(videos.size).toBe(0);
    expect(cacheJobs.size).toBe(0);
  });

  it('keeps database and folder in sync by aborting with a clear error when file deletion fails', async () => {
    const targetId = 'ccccccccccc';
    const { db, videos, cacheJobs } = createDeleteTestDb({
      videos: [
        makeVideo({
          videoId: targetId,
          localStatus: 'available',
          localRelativePath: `videos/${targetId}.mp4`,
        }),
      ],
      cacheJobs: [
        {
          id: `yt-${targetId}`,
          videoId: targetId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${targetId}`,
          format: 'video',
          state: 'completed',
          bytesWritten: 100,
          bytesTotal: 100,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });

    const mockFs = createMockRootHandle(
      { [`videos/${targetId}.mp4`]: true },
      { failOnRemove: new Set([`videos/${targetId}.mp4`]) },
    );

    await expect(deleteTrackedVideo(targetId, { db, handle: mockFs.handle })).rejects.toThrow(
      /Could not delete local file.*Disk is read-only/,
    );
    expect(videos.has(targetId)).toBe(true);
    expect(cacheJobs.has(`yt-${targetId}`)).toBe(true);
    expect(mockFs.files.has(`videos/${targetId}.mp4`)).toBe(true);
  });

  it('blocks deletion with a clear error when write permission is denied for available local files', async () => {
    const targetId = 'ddddddddddd';
    const { db, videos } = createDeleteTestDb({
      videos: [
        makeVideo({
          videoId: targetId,
          localStatus: 'available',
          localRelativePath: `videos/${targetId}.mp4`,
        }),
      ],
    });

    const mockFs = createMockRootHandle({ [`videos/${targetId}.mp4`]: true }, { permission: 'denied' });
    await expect(deleteTrackedVideo(targetId, { db, handle: mockFs.handle })).rejects.toThrow(
      /grant write access to the library folder/i,
    );
    expect(videos.has(targetId)).toBe(true);
  });

  it('blocks deletion while a download is running or queued', async () => {
    const targetId = 'eeeeeeeeeee';
    const { db, videos } = createDeleteTestDb({
      videos: [makeVideo({ videoId: targetId })],
      cacheJobs: [
        {
          id: `yt-${targetId}`,
          videoId: targetId,
          sourceType: 'authorized-url',
          sourceLabel: `https://www.youtube.com/watch?v=${targetId}`,
          format: 'video',
          state: 'running',
          bytesWritten: 0,
          bytesTotal: null,
          attempts: 1,
          lastError: null,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });

    await expect(deleteTrackedVideo(targetId, { db, handle: null })).rejects.toThrow(/download is in progress/i);
    expect(videos.has(targetId)).toBe(true);
  });
});

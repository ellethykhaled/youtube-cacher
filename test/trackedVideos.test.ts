import { describe, expect, it } from 'vitest';
import { buildDownloadStatusMap, filterTrackedVideos } from '@/dashboard/trackedVideos';
import type { CacheJobRecord, VideoRecord } from '@/shared/types/records';

function makeVideo(overrides: Partial<VideoRecord>): VideoRecord {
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
    playCount: 1,
    firstSeenAt: 1,
    lastOpenedAt: 1,
    totalWatchMs: 1000,
    cacheEligible: false,
    cacheEligibleAt: null,
    localStatus: 'none',
    localRelativePath: null,
    fileSizeBytes: null,
    audioLocalStatus: 'none',
    audioLocalRelativePath: null,
    audioFileSizeBytes: null,
    metadataSource: 'dom',
    metadataUpdatedAt: 1,
    ...overrides,
  };
}

describe('filterTrackedVideos', () => {
  const videos = [
    makeVideo({ videoId: 'aaaaaaaaaaa', title: 'Lo-Fi Beats to Study', channelName: 'Chillhop', category: 'Music', tags: ['lofi', 'focus'] }),
    makeVideo({ videoId: 'bbbbbbbbbbb', title: 'TypeScript Tips', channelName: 'Dev Channel', category: 'Education', tags: ['coding'] }),
  ];

  it('returns all videos when query is empty or whitespace', () => {
    expect(filterTrackedVideos(videos, '')).toHaveLength(2);
    expect(filterTrackedVideos(videos, '   ')).toHaveLength(2);
  });

  it('filters case-insensitively by title, channel, videoId, category, and tags', () => {
    expect(filterTrackedVideos(videos, 'lo-fi').map((v) => v.videoId)).toEqual(['aaaaaaaaaaa']);
    expect(filterTrackedVideos(videos, 'dev channel').map((v) => v.videoId)).toEqual(['bbbbbbbbbbb']);
    expect(filterTrackedVideos(videos, 'bbbbbbbbbbb').map((v) => v.videoId)).toEqual(['bbbbbbbbbbb']);
    expect(filterTrackedVideos(videos, 'music').map((v) => v.videoId)).toEqual(['aaaaaaaaaaa']);
    expect(filterTrackedVideos(videos, 'coding').map((v) => v.videoId)).toEqual(['bbbbbbbbbbb']);
  });

  it('returns empty array when nothing matches', () => {
    expect(filterTrackedVideos(videos, 'nonexistent')).toEqual([]);
  });
});

describe('buildDownloadStatusMap', () => {
  it('tracks video and audio download states separately per videoId', () => {
    const jobs: CacheJobRecord[] = [
      {
        id: 'yt-aaaaaaaaaaa',
        videoId: 'aaaaaaaaaaa',
        sourceType: 'authorized-url',
        sourceLabel: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
        format: 'video',
        state: 'completed',
        bytesWritten: 100,
        bytesTotal: 100,
        attempts: 1,
        lastError: null,
        createdAt: 1,
        updatedAt: 10,
      },
      {
        id: 'yt-aaaaaaaaaaa-audio',
        videoId: 'aaaaaaaaaaa',
        sourceType: 'authorized-url',
        sourceLabel: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
        format: 'audio',
        state: 'running',
        bytesWritten: 0,
        bytesTotal: null,
        attempts: 1,
        lastError: null,
        createdAt: 2,
        updatedAt: 20,
      },
    ];
    expect(buildDownloadStatusMap(jobs)).toEqual({
      aaaaaaaaaaa: {
        videoId: 'aaaaaaaaaaa',
        video: { state: 'completed', updatedAt: 10 },
        audio: { state: 'running', updatedAt: 20 },
      },
    });
  });
});

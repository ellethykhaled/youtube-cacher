import type { VideoListQuery, VideoListResult } from '@/shared/types/messages';
import type { DownloadFormat, VideoMetadataInput, VideoRecord } from '@/shared/types/records';
import {
  assertByteCount,
  assertOptionalDuration,
  assertSafeRelativePath,
  assertThumbnailUrl,
  assertVideoId,
  ValidationError,
} from '@/shared/utils/validate';
import type { AppDatabase } from '../db';

const SORTS = new Set(['lastOpenedAt', 'firstSeenAt', 'openCount', 'totalWatchMs', 'title', 'channelName']);
const DESCENDING = new Set(['lastOpenedAt', 'firstSeenAt', 'openCount', 'totalWatchMs']);

function cleanText(value: string, max: number, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ValidationError(`${label} is too long.`);
  return trimmed;
}

function sanitizeMetadata(input: VideoMetadataInput): Omit<
  VideoMetadataInput,
  'videoId'
> & { videoId: string } {
  return {
    videoId: assertVideoId(input.videoId),
    title: cleanText(input.title, 500, 'Title'),
    channelName: cleanText(input.channelName, 200, 'Channel name'),
    channelId: cleanText(input.channelId, 64, 'Channel ID'),
    description: cleanText(input.description, 10_000, 'Description'),
    durationSec: assertOptionalDuration(input.durationSec),
    thumbnailUrl: assertThumbnailUrl(input.thumbnailUrl),
    category: input.category == null ? null : cleanText(input.category, 80, 'Category'),
    tags: [...new Set(input.tags.map((tag) => cleanText(tag, 40, 'Tag')))].slice(0, 50),
    metadataSource: input.metadataSource,
  };
}

export class VideoRepository {
  constructor(private readonly db: AppDatabase) {}

  async get(videoId: string): Promise<VideoRecord | null> {
    return (await this.db.videos.get(assertVideoId(videoId))) ?? null;
  }

  async updateMetadata(input: VideoMetadataInput, now = Date.now()): Promise<VideoRecord> {
    const metadata = sanitizeMetadata(input);
    return this.db.transaction('rw', this.db.videos, async () => {
      const existing = await this.db.videos.get(metadata.videoId);
      const next: VideoRecord = existing
        ? {
            ...existing,
            ...metadata,
            title: metadata.title || existing.title,
            channelName: metadata.channelName || existing.channelName,
            channelId: metadata.channelId || existing.channelId,
            description: metadata.description || existing.description,
            durationSec: metadata.durationSec ?? existing.durationSec,
            thumbnailUrl: metadata.thumbnailUrl ?? existing.thumbnailUrl,
            category: metadata.category ?? existing.category,
            tags: metadata.tags.length > 0 ? metadata.tags : existing.tags,
            localRelativePath: assertSafeRelativePath(existing.localRelativePath),
            fileSizeBytes: assertByteCount(existing.fileSizeBytes),
            audioLocalStatus: existing.audioLocalStatus ?? 'none',
            audioLocalRelativePath: assertSafeRelativePath(existing.audioLocalRelativePath ?? null),
            audioFileSizeBytes: assertByteCount(existing.audioFileSizeBytes ?? null),
            metadataUpdatedAt: now,
          }
        : {
            ...metadata,
            audioOnly: false,
            openCount: 0,
            playCount: 0,
            firstSeenAt: now,
            lastOpenedAt: now,
            totalWatchMs: 0,
            cacheEligible: false,
            cacheEligibleAt: null,
            localStatus: 'none',
            localRelativePath: null,
            fileSizeBytes: null,
            audioLocalStatus: 'none',
            audioLocalRelativePath: null,
            audioFileSizeBytes: null,
            metadataUpdatedAt: now,
          };
      await this.db.videos.put(next);
      return next;
    });
  }

  async recordOpen(input: VideoMetadataInput, now = Date.now(), threshold = Number.MAX_SAFE_INTEGER): Promise<VideoRecord> {
    const metadata = sanitizeMetadata(input);
    return this.db.transaction('rw', this.db.videos, async () => {
      const existing = await this.db.videos.get(metadata.videoId);
      const next: VideoRecord = existing
        ? {
            ...existing,
            ...metadata,
            title: metadata.title || existing.title,
            channelName: metadata.channelName || existing.channelName,
            channelId: metadata.channelId || existing.channelId,
            description: metadata.description || existing.description,
            durationSec: metadata.durationSec ?? existing.durationSec,
            thumbnailUrl: metadata.thumbnailUrl ?? existing.thumbnailUrl,
            category: metadata.category ?? existing.category,
            tags: metadata.tags.length > 0 ? metadata.tags : existing.tags,
            openCount: existing.openCount + 1,
            lastOpenedAt: now,
            metadataUpdatedAt: now,
            cacheEligible: existing.cacheEligible || existing.openCount + 1 >= threshold,
            cacheEligibleAt: existing.cacheEligibleAt ?? (existing.openCount + 1 >= threshold ? now : null),
          }
        : { ...metadata, audioOnly: false, openCount: 1, playCount: 0, firstSeenAt: now, lastOpenedAt: now, totalWatchMs: 0,
            cacheEligible: threshold <= 1, cacheEligibleAt: threshold <= 1 ? now : null, localStatus: 'none', localRelativePath: null,
            fileSizeBytes: null, audioLocalStatus: 'none', audioLocalRelativePath: null, audioFileSizeBytes: null, metadataUpdatedAt: now };
      await this.db.videos.put(next);
      return next;
    });
  }

  async addWatchTime(videoId: string, watchMs: number): Promise<void> {
    if (!Number.isFinite(watchMs) || watchMs < 0 || watchMs > 60_000) throw new ValidationError('Watch interval is invalid.');
    await this.db.videos.where('videoId').equals(assertVideoId(videoId)).modify(video => {
      video.totalWatchMs += watchMs;
      video.playCount += 1;
    });
  }

  async setAudioOnly(videoId: string, audioOnly: boolean, now = Date.now()): Promise<void> {
    const safeId = assertVideoId(videoId);
    await this.db.transaction('rw', this.db.videos, async () => {
      const existing = await this.db.videos.get(safeId);
      if (existing) {
        await this.db.videos.update(safeId, { audioOnly, metadataUpdatedAt: now });
        return;
      }
      await this.db.videos.put({
        videoId: safeId, title: '', channelName: '', channelId: '', description: '', durationSec: null,
        thumbnailUrl: null, audioOnly, category: null, tags: [], openCount: 0, playCount: 0,
        firstSeenAt: now, lastOpenedAt: now, totalWatchMs: 0, cacheEligible: false, cacheEligibleAt: null,
        localStatus: 'none', localRelativePath: null, fileSizeBytes: null,
        audioLocalStatus: 'none', audioLocalRelativePath: null, audioFileSizeBytes: null,
        metadataSource: 'dom', metadataUpdatedAt: now,
      });
    });
  }

  async attachLocalFile(input: {
    videoId: string;
    title: string;
    relativePath: string;
    sizeBytes: number;
    format?: DownloadFormat;
    category?: string | null;
    tags?: string[];
    now?: number;
  }): Promise<VideoRecord> {
    const videoId = assertVideoId(input.videoId);
    const title = cleanText(input.title, 500, 'Title');
    const relativePath = assertSafeRelativePath(input.relativePath);
    if (!relativePath) throw new ValidationError('Local file path is missing.');
    const sizeBytes = assertByteCount(input.sizeBytes);
    if (sizeBytes == null) throw new ValidationError('Local file size is missing.');
    const format: DownloadFormat = input.format ?? 'video';
    const now = input.now ?? Date.now();
    const tags = [...new Set((input.tags ?? []).map((tag) => cleanText(tag, 40, 'Tag')).filter(Boolean))].slice(0, 50);
    const category = input.category == null ? null : cleanText(input.category, 80, 'Category') || null;
    const formatFields =
      format === 'audio'
        ? { audioLocalStatus: 'available' as const, audioLocalRelativePath: relativePath, audioFileSizeBytes: sizeBytes }
        : { localStatus: 'available' as const, localRelativePath: relativePath, fileSizeBytes: sizeBytes };
    return this.db.transaction('rw', this.db.videos, async () => {
      const existing = await this.db.videos.get(videoId);
      const next: VideoRecord = existing
        ? {
            ...existing,
            title: title || existing.title,
            category: category ?? existing.category,
            tags: tags.length ? tags : existing.tags,
            ...formatFields,
            metadataSource: existing.title ? 'mixed' : 'file',
            metadataUpdatedAt: now,
          }
        : {
            videoId,
            title,
            channelName: '',
            channelId: '',
            description: '',
            durationSec: null,
            thumbnailUrl: null,
            audioOnly: false,
            category,
            tags,
            openCount: 0,
            playCount: 0,
            firstSeenAt: now,
            lastOpenedAt: now,
            totalWatchMs: 0,
            cacheEligible: false,
            cacheEligibleAt: null,
            localStatus: 'none',
            localRelativePath: null,
            fileSizeBytes: null,
            audioLocalStatus: 'none',
            audioLocalRelativePath: null,
            audioFileSizeBytes: null,
            ...formatFields,
            metadataSource: 'file',
            metadataUpdatedAt: now,
          };
      await this.db.videos.put(next);
      return next;
    });
  }

  async list(query: VideoListQuery = {}): Promise<VideoListResult> {
    const sort = query.sort ?? 'lastOpenedAt';
    if (!SORTS.has(sort)) throw new ValidationError('That sort is not available.');
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new ValidationError('Page size must be from 1 to 200.');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new ValidationError('Page offset is not valid.');
    }
    const needle = query.query?.trim().toLocaleLowerCase() ?? '';
    const rows = await this.db.videos.toArray();
    const filtered = rows.filter((video) => {
      if (query.localStatus && video.localStatus !== query.localStatus) return false;
      if (!needle) return true;
      return [video.title, video.channelName, video.videoId, video.category ?? '']
        .join('\n')
        .toLocaleLowerCase()
        .includes(needle);
    });
    filtered.sort((left, right) => {
      const leftValue = left[sort];
      const rightValue = right[sort];
      const result =
        typeof leftValue === 'string' && typeof rightValue === 'string'
          ? leftValue.localeCompare(rightValue)
          : Number(leftValue) - Number(rightValue);
      const directed = DESCENDING.has(sort) ? -result : result;
      return directed || left.videoId.localeCompare(right.videoId);
    });
    return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
  }

  /** Delete a tracked video and all associated sessions, events, and cache jobs. */
  async deleteVideo(videoId: string): Promise<boolean> {
    const safeId = assertVideoId(videoId);
    return this.db.transaction(
      'rw',
      [this.db.videos, this.db.cacheJobs, this.db.sessions, this.db.qualityEvents, this.db.networkEvents],
      async () => {
        const existing = await this.db.videos.get(safeId);
        await Promise.all([
          this.db.videos.delete(safeId),
          this.db.cacheJobs.where('videoId').equals(safeId).delete(),
          this.db.sessions.where('videoId').equals(safeId).delete(),
          this.db.qualityEvents.where('videoId').equals(safeId).delete(),
          this.db.networkEvents.where('videoId').equals(safeId).delete(),
        ]);
        return Boolean(existing);
      },
    );
  }
}

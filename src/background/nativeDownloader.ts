import type { AppDatabase } from '@/storage/db';
import type { CacheJobRecord, DownloadFormat, VideoRecord } from '@/shared/types/records';
import type { DownloadFormatStatus, DownloadStartResult, DownloadStatusView } from '@/shared/types/messages';
import { calculateLibraryBytes } from '@/library/libraryService';
import { assertVideoId, ValidationError } from '@/shared/utils/validate';
import { VideoRepository } from '@/storage/repositories/videoRepository';

export const NATIVE_HOST_NAME = 'com.youtube_cacher.downloader';

const ALLOWED_EXTENSIONS: Record<DownloadFormat, readonly string[]> = {
  video: ['mp4', 'webm', 'm4v'],
  audio: ['m4a', 'webm', 'mp3', 'ogg', 'opus'],
};

const inFlightDownloads = new Map<string, Promise<void>>();

interface NativeReply {
  ok: boolean;
  error?: string;
  version?: string | null;
  outputDirectory?: string | null;
  folderId?: string | null;
  fileName?: string;
  extension?: string;
  sizeBytes?: number;
  message?: string;
  videoId?: string;
  format?: DownloadFormat;
}

export function jobIdFor(videoId: string, format: DownloadFormat = 'video'): string {
  return format === 'audio' ? `yt-${videoId}-audio` : `yt-${videoId}`;
}

export function assertDownloadFormat(value: unknown): DownloadFormat {
  if (value === 'video' || value === 'audio') return value;
  throw new ValidationError('Download format must be video or audio.');
}

function toFormatStatus(job: CacheJobRecord | undefined): DownloadFormatStatus {
  if (!job) return { state: 'idle' };
  const state = job.state === 'queued' || job.state === 'running' || job.state === 'completed' || job.state === 'failed'
    ? job.state
    : 'idle';
  return {
    state,
    ...(job.lastError ? { error: job.lastError } : {}),
    updatedAt: job.updatedAt,
  };
}

export async function getDownloadStatus(db: AppDatabase, videoId: string): Promise<DownloadStatusView> {
  const safeId = assertVideoId(videoId);
  const [videoJob, audioJob] = await Promise.all([
    db.cacheJobs.get(jobIdFor(safeId, 'video')),
    db.cacheJobs.get(jobIdFor(safeId, 'audio')),
  ]);
  return {
    videoId: safeId,
    video: toFormatStatus(videoJob),
    audio: toFormatStatus(audioJob),
  };
}

export function nativeRequest(request: Record<string, unknown>): Promise<NativeReply> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    const timeout = setTimeout(() => finish(new Error('The native downloader did not respond in time.')), 2 * 60 * 60 * 1000);
    const finish = (error?: Error, reply?: NativeReply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { port.disconnect(); } catch { /* The host may already have exited. */ }
      if (error) reject(error);
      else resolve(reply!);
    };
    port.onMessage.addListener((reply: NativeReply) => {
      if (!reply || typeof reply.ok !== 'boolean') return finish(new Error('The native downloader returned an invalid response.'));
      if (!reply.ok) return finish(new Error(reply.error || 'The native downloader failed.'));
      finish(undefined, reply);
    });
    port.onDisconnect.addListener(() => {
      if (settled) return;
      const reason = chrome.runtime.lastError?.message ?? 'The native downloader disconnected before finishing.';
      finish(new Error(reason));
    });
    try { port.postMessage(request); }
    catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
  });
}

export function executeDownloadJob(db: AppDatabase, videoId: string, format: DownloadFormat): Promise<void> {
  const id = jobIdFor(videoId, format);
  const existing = inFlightDownloads.get(id);
  if (existing) return existing;

  const task = (async () => {
    try {
      const result = await nativeRequest({ type: 'download', videoId, format });
      const expectedPrefix = format === 'audio' ? `${videoId}-audio.` : `${videoId}.`;
      const allowed = ALLOWED_EXTENSIONS[format];
      const extension = typeof result.extension === 'string' ? result.extension : '';
      if (
        result.videoId !== videoId ||
        result.format !== format ||
        result.fileName !== `${expectedPrefix}${extension}` ||
        !allowed.includes(extension) ||
        !Number.isSafeInteger(result.sizeBytes) ||
        result.sizeBytes! <= 0
      ) {
        const detail = result.fileName || result.format
          ? ` Expected ${format} (${expectedPrefix}<${allowed.join('|')}>), received ${result.fileName ?? 'unknown'} (${result.format ?? 'unspecified format'}).`
          : '';
        throw new Error(`The native downloader completed without valid file details.${detail}`);
      }
      const [settings, videos] = await Promise.all([db.settings.get('app'), db.videos.toArray()]);
      if (settings?.storageLimitBytes != null) {
        const usedBytes = calculateLibraryBytes(videos, { videoId, format });
        if (usedBytes + result.sizeBytes! > settings.storageLimitBytes) {
          await nativeRequest({ type: 'delete', videoId, format });
          throw new Error('The download was removed because it would exceed the configured library storage limit.');
        }
      }
      const relativePath = `videos/${result.fileName}`;
      await db.transaction('rw', db.cacheJobs, db.videos, async () => {
        await db.cacheJobs.update(id, {
          format,
          state: 'completed',
          bytesWritten: result.sizeBytes!,
          bytesTotal: result.sizeBytes!,
          lastError: null,
          updatedAt: Date.now(),
        });
        const existingVideo = await db.videos.get(videoId);
        if (existingVideo) {
          await db.videos.update(
            videoId,
            format === 'audio'
              ? {
                  audioLocalStatus: 'available',
                  audioLocalRelativePath: relativePath,
                  audioFileSizeBytes: result.sizeBytes!,
                }
              : {
                  localStatus: 'available',
                  localRelativePath: relativePath,
                  fileSizeBytes: result.sizeBytes!,
                },
          );
        }
      });
    } catch (error) {
      await db.cacheJobs.update(id, {
        format,
        state: 'failed',
        lastError: error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000),
        updatedAt: Date.now(),
      });
      throw error;
    } finally {
      inFlightDownloads.delete(id);
    }
  })();

  inFlightDownloads.set(id, task);
  return task;
}

export async function queueEligibleDownload(db: AppDatabase, video: VideoRecord, retryFailed = false): Promise<void> {
  const videoId = assertVideoId(video.videoId);
  const id = jobIdFor(videoId, 'video');
  if (inFlightDownloads.has(id)) return;
  const now = Date.now();
  const created = await db.transaction('rw', db.cacheJobs, async () => {
    if (inFlightDownloads.has(id)) return false;
    const job = await db.cacheJobs.get(id);
    if (job && ['queued', 'running'].includes(job.state)) return false;
    if (job?.state === 'completed' && video.localStatus === 'available') return false;
    if (job?.state === 'failed' && !retryFailed) return false;
    const next: CacheJobRecord = {
      id,
      videoId,
      sourceType: 'authorized-url',
      sourceLabel: `https://www.youtube.com/watch?v=${videoId}`,
      format: 'video',
      state: 'running',
      bytesWritten: 0,
      bytesTotal: null,
      attempts: (job?.attempts ?? 0) + 1,
      lastError: null,
      createdAt: job?.createdAt ?? now,
      updatedAt: now,
    };
    await db.cacheJobs.put(next);
    return true;
  });
  if (!created) return;
  await executeDownloadJob(db, videoId, 'video');
}

export async function startManualDownload(
  db: AppDatabase,
  input: { videoId: string; format: DownloadFormat; title?: string; channelName?: string },
): Promise<DownloadStartResult> {
  const videoId = assertVideoId(input.videoId);
  const format = assertDownloadFormat(input.format);
  const id = jobIdFor(videoId, format);
  const now = Date.now();

  const created = await db.transaction('rw', db.cacheJobs, db.videos, async () => {
    const existingVideo = await db.videos.get(videoId);
    if (!existingVideo) {
      await new VideoRepository(db).updateMetadata({
        videoId,
        title: typeof input.title === 'string' ? input.title.slice(0, 500) : '',
        channelName: typeof input.channelName === 'string' ? input.channelName.slice(0, 200) : '',
        channelId: '',
        description: '',
        durationSec: null,
        thumbnailUrl: null,
        category: null,
        tags: [],
        metadataSource: 'dom',
      }, now);
    }
    if (inFlightDownloads.has(id)) return false;
    const job = await db.cacheJobs.get(id);
    if (job && ['queued', 'running'].includes(job.state)) {
      return false;
    }
    const next: CacheJobRecord = {
      id,
      videoId,
      sourceType: 'authorized-url',
      sourceLabel: `https://www.youtube.com/watch?v=${videoId}`,
      format,
      state: 'running',
      bytesWritten: 0,
      bytesTotal: null,
      attempts: (job?.attempts ?? 0) + 1,
      lastError: null,
      createdAt: job?.createdAt ?? now,
      updatedAt: now,
    };
    await db.cacheJobs.put(next);
    return true;
  });

  if (created) {
    void executeDownloadJob(db, videoId, format).catch((error: unknown) => {
      console.error(`[youtube-manager] manual ${format} download failed`, error);
    });
  }

  return {
    started: created,
    alreadyRunning: !created,
    format,
    status: await getDownloadStatus(db, videoId),
  };
}

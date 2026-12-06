import type { DownloadFormatStatus, DownloadStatusView } from '@/shared/types/messages';
import type { CacheJobRecord, VideoRecord } from '@/shared/types/records';

export function filterTrackedVideos(videos: readonly VideoRecord[], query: string): VideoRecord[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...videos];
  return videos.filter((video) =>
    [
      video.title,
      video.channelName,
      video.videoId,
      video.category ?? '',
      video.tags.join(' '),
    ]
      .join('\n')
      .toLocaleLowerCase()
      .includes(needle),
  );
}

function toStatus(job: CacheJobRecord | undefined): DownloadFormatStatus {
  if (!job) return { state: 'idle' };
  const state =
    job.state === 'queued' || job.state === 'running' || job.state === 'completed' || job.state === 'failed'
      ? job.state
      : 'idle';
  return {
    state,
    ...(job.lastError ? { error: job.lastError } : {}),
    updatedAt: job.updatedAt,
  };
}

export function buildDownloadStatusMap(jobRows: readonly CacheJobRecord[]): Record<string, DownloadStatusView> {
  const byVideo = new Map<string, { video?: CacheJobRecord; audio?: CacheJobRecord }>();
  for (const job of jobRows) {
    const entry = byVideo.get(job.videoId) ?? {};
    if (job.format === 'audio' || job.id.endsWith('-audio')) {
      entry.audio = job;
    } else {
      entry.video = job;
    }
    byVideo.set(job.videoId, entry);
  }
  const result: Record<string, DownloadStatusView> = {};
  for (const [videoId, entry] of byVideo) {
    result[videoId] = {
      videoId,
      video: toStatus(entry.video),
      audio: toStatus(entry.audio),
    };
  }
  return result;
}

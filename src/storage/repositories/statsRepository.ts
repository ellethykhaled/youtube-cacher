import { SCHEMA_VERSION } from '@/shared/constants/product';
import type { OverviewStats } from '@/shared/types/messages';
import type { AppDatabase } from '../db';

export class StatsRepository {
  constructor(private readonly db: AppDatabase) {}

  async overview(): Promise<OverviewStats> {
    const [videos, sessions, networkEvents] = await Promise.all([
      this.db.videos.toArray(),
      this.db.sessions.toArray(),
      this.db.networkEvents.toArray(),
    ]);
    const videoById = new Map(videos.map((v) => [v.videoId, v]));
    let youtubeWatchMs = 0;
    let localWatchMs = 0;
    const localWatchByVideo = new Map<string, number>();

    for (const session of sessions) {
      if (session.source === 'local') {
        localWatchMs += session.watchMs;
        localWatchByVideo.set(session.videoId, (localWatchByVideo.get(session.videoId) ?? 0) + session.watchMs);
      } else {
        youtubeWatchMs += session.watchMs;
      }
    }

    let estimatedSavedBytes = 0;
    for (const [videoId, watchMs] of localWatchByVideo) {
      const video = videoById.get(videoId);
      const localBytes = video
        ? video.audioOnly
          ? (video.audioFileSizeBytes ?? video.fileSizeBytes)
          : (video.fileSizeBytes ?? video.audioFileSizeBytes)
        : null;
      if (localBytes && video?.durationSec && video.durationSec > 0 && watchMs > 0) {
        const bytesPerMs = localBytes / (video.durationSec * 1000);
        estimatedSavedBytes += Math.round(bytesPerMs * watchMs);
      }
    }

    const measuredNetworkBytes = networkEvents.reduce((sum, event) => sum + event.encodedBytes, 0);

    return {
      videoCount: videos.length,
      sessionCount: sessions.length,
      localVideoCount: videos.filter((video) => video.localStatus === 'available' || video.audioLocalStatus === 'available').length,
      eligibleCount: videos.filter((video) => video.cacheEligible).length,
      totalWatchMs: videos.reduce((sum, video) => sum + video.totalWatchMs, 0),
      youtubeWatchMs,
      localWatchMs,
      measuredNetworkBytes,
      estimatedSavedBytes,
      schemaVersion: SCHEMA_VERSION,
    };
  }
}

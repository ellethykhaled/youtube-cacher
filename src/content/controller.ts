import { extractVideoId } from '@/shared/utils/videoId';
import type { PlaybackReport } from '@/shared/types/messages';

export interface ContentControllerDeps {
  getHref: () => string;
  getHost: () => string;
  getVideo: () => HTMLVideoElement | null;
  getTitle: () => string;
  getChannel: () => string;
  getQuality: () => string | null;
  getEncodedBytes: () => { bytes: number; confidence: PlaybackReport['confidence'] };
  isLocalPlaybackActive?: () => boolean;
  onVideo: (videoId: string | null) => void;
  send: (message: unknown) => void;
  addWindowListener: (type: string, listener: () => void) => void;
  every: (callback: () => void, ms: number) => number;
}

export function createContentController(deps: ContentControllerDeps): { start: () => void } {
  let started = false;
  let currentVideoId: string | null = null;
  let sessionId = '';
  let activeSinceMs: number | null = null;
  let pendingWatchMs = 0;
  let attachedVideo: HTMLVideoElement | null = null;
  let hasReportedOpen = false;

  const isPlayingVisible = (video: HTMLVideoElement | null): boolean =>
    Boolean(video && !video.paused && !video.ended && !video.seeking && document.visibilityState === 'visible' && !deps.isLocalPlaybackActive?.());

  const accumulate = (now: number): void => {
    const video = deps.getVideo();
    if (activeSinceMs != null) {
      const delta = Math.max(0, Math.min(15_000, now - activeSinceMs));
      pendingWatchMs += delta;
    }
    activeSinceMs = isPlayingVisible(video) ? now : null;
  };

  const flush = (ended = false): void => {
    if (!currentVideoId) return;
    const now = Date.now();
    accumulate(now);
    const watchMs = Math.min(15_000, Math.round(pendingWatchMs));
    pendingWatchMs = 0;
    const video = deps.getVideo();
    const network = deps.getEncodedBytes();
    const skipSession = Boolean(deps.isLocalPlaybackActive?.()) && watchMs === 0 && network.bytes === 0;
    const open = !hasReportedOpen;
    hasReportedOpen = true;
    deps.send({
      type: 'content.playback',
      report: {
        host: deps.getHost(),
        videoId: currentVideoId,
        title: deps.getTitle(),
        channelName: deps.getChannel(),
        durationSec: Number.isFinite(video?.duration) ? Math.floor(video!.duration) : null,
        watchMs,
        open,
        sessionId,
        qualityLabel: deps.getQuality(),
        width: video?.videoWidth || null,
        height: video?.videoHeight || null,
        encodedBytes: network.bytes,
        confidence: network.confidence,
        ended,
        skipSession,
      },
    });
  };

  const onMediaStateChange = (): void => {
    const now = Date.now();
    accumulate(now);
    const video = deps.getVideo();
    if (video && (video.paused || video.ended) && pendingWatchMs > 0) {
      flush(video.ended);
    }
  };

  const attachVideoListeners = (): void => {
    const video = deps.getVideo();
    if (video === attachedVideo) return;
    if (attachedVideo) {
      attachedVideo.removeEventListener('play', onMediaStateChange);
      attachedVideo.removeEventListener('playing', onMediaStateChange);
      attachedVideo.removeEventListener('pause', onMediaStateChange);
      attachedVideo.removeEventListener('ended', onMediaStateChange);
      attachedVideo.removeEventListener('seeking', onMediaStateChange);
      attachedVideo.removeEventListener('seeked', onMediaStateChange);
    }
    attachedVideo = video;
    if (video) {
      video.addEventListener('play', onMediaStateChange);
      video.addEventListener('playing', onMediaStateChange);
      video.addEventListener('pause', onMediaStateChange);
      video.addEventListener('ended', onMediaStateChange);
      video.addEventListener('seeking', onMediaStateChange);
      video.addEventListener('seeked', onMediaStateChange);
    }
  };

  const syncRoute = (): void => {
    attachVideoListeners();
    const nextVideoId = extractVideoId(deps.getHref());
    if (nextVideoId !== currentVideoId) {
      if (currentVideoId) {
        flush(true);
      }
      currentVideoId = nextVideoId;
      activeSinceMs = null;
      pendingWatchMs = 0;
      hasReportedOpen = false;
      if (!nextVideoId) {
        deps.onVideo(null);
        return;
      }
      sessionId = crypto.randomUUID();
      deps.send({ type: 'content.hello', page: { host: deps.getHost(), videoId: nextVideoId } });
      deps.onVideo(nextVideoId);
      activeSinceMs = isPlayingVisible(deps.getVideo()) ? Date.now() : null;
      flush(false);
      return;
    }
    if (currentVideoId) {
      flush(false);
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      syncRoute();
      deps.addWindowListener('yt-navigate-finish', () => syncRoute());
      deps.addWindowListener('visibilitychange', () => {
        accumulate(Date.now());
        if (document.visibilityState === 'hidden' && pendingWatchMs > 0) {
          flush(false);
        }
      });
      deps.addWindowListener('pagehide', () => {
        if (currentVideoId) flush(true);
      });
      deps.every(() => {
        attachVideoListeners();
        if (!currentVideoId) return;
        accumulate(Date.now());
        if (pendingWatchMs > 0 || !hasReportedOpen) flush(false);
      }, 2_000);
    },
  };
}

import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getSavedLibrary, loadLocalVideo, requestLibraryPermission } from '@/library/libraryService';
import { getDatabase } from '@/storage/db';
import type { DownloadFormat, VideoRecord } from '@/shared/types/records';
import { isEditableEventTarget, toggleFullscreenFromGesture } from '@/shared/utils/fullscreenHotkey';
import './style.css';

const params = new URLSearchParams(location.search);
const videoId = params.get('videoId') ?? '';
const inline = params.get('inline') === '1';
const audioOnly = params.get('audioOnly') === 'true';
const fallbackCandidate = params.get('returnUrl') ?? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&localFallback=1`;
function safeFallback(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && ['www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(url.hostname)) return url.toString();
  } catch { /* Use the canonical watch URL. */ }
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&localFallback=1`;
}
const fallback = safeFallback(fallbackCandidate);

function postToParent(type: string): void {
  if (window.parent !== window) {
    window.parent.postMessage({ type, videoId }, '*');
  } else {
    location.assign(fallback);
  }
}

function App() {
  const [local, setLocal] = useState<{ video: VideoRecord; url: string; format: DownloadFormat; relativePath: string } | null>(null);
  const [message, setMessage] = useState('Looking for your local copy…');
  const [busy, setBusy] = useState(false);
  const objectUrl = useRef<string | null>(null);
  const mediaElement = useRef<HTMLMediaElement | null>(null);
  const localSessionId = useRef(crypto.randomUUID());
  const activeSinceMs = useRef<number | null>(null);
  const pendingWatchMs = useRef(0);
  const hasReportedOpen = useRef(false);
  const audioUnsupportedSent = useRef(false);

  const isPlayingVisible = (media: HTMLMediaElement | null): boolean =>
    Boolean(media && !media.paused && !media.ended && !media.seeking && document.visibilityState === 'visible');

  const accumulate = (now: number) => {
    const media = mediaElement.current;
    if (activeSinceMs.current != null) {
      pendingWatchMs.current += Math.max(0, Math.min(15_000, now - activeSinceMs.current));
    }
    activeSinceMs.current = isPlayingVisible(media) ? now : null;
  };

  const flushReport = (ended = false) => {
    if (!local) return;
    accumulate(Date.now());
    const watchMs = Math.min(15_000, Math.round(pendingWatchMs.current));
    pendingWatchMs.current = 0;
    const media = mediaElement.current;
    const isAudioPlayback = audioOnly || local.format === 'audio';
    const height = isAudioPlayback ? null : (media as HTMLVideoElement | null)?.videoHeight || null;
    const width = isAudioPlayback ? null : (media as HTMLVideoElement | null)?.videoWidth || null;
    const durationSec = media && Number.isFinite(media.duration) && media.duration > 0 ? Math.floor(media.duration) : null;
    const qualityLabel = isAudioPlayback ? 'Local audio' : height ? `${height}p local` : 'Local file';
    try {
      void chrome.runtime.sendMessage({
        type: 'player.localPlayback.report',
        videoId,
        sessionId: localSessionId.current,
        open: !hasReportedOpen.current,
        watchMs,
        durationSec,
        qualityLabel,
        width,
        height,
        ended,
      }).catch(() => undefined);
    } catch { /* The extension may be reloading. */ }
    hasReportedOpen.current = true;
  };

  const load = async () => {
    try {
      const loaded = await loadLocalVideo(videoId, audioOnly ? 'audio' : 'video');
      if (!loaded) {
        setLocal(null);
        setMessage('The local copy is unavailable or folder access needs to be restored.');
        const [current, library] = await Promise.all([
          getDatabase().videos.get(videoId),
          getSavedLibrary(),
        ]);
        const isMissing = audioOnly
          ? current?.audioLocalStatus === 'missing'
          : current?.localStatus === 'missing' || current?.audioLocalStatus === 'missing';
        if ((!library || isMissing) && window.parent !== window) {
          window.parent.postMessage({ type: 'youtube-cacher:local-file-missing', videoId }, '*');
        }
        return;
      }
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = URL.createObjectURL(loaded.file);
      audioUnsupportedSent.current = false;
      setLocal({ video: loaded.video, url: objectUrl.current, format: loaded.format, relativePath: loaded.relativePath });
      setMessage('');
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
  };

  useEffect(() => {
    localSessionId.current = crypto.randomUUID();
    hasReportedOpen.current = false;
    activeSinceMs.current = null;
    pendingWatchMs.current = 0;
    void load();
    return () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, [videoId]);

  useEffect(() => {
    if (!local) return;
    const onStateChange = () => {
      accumulate(Date.now());
      const media = mediaElement.current;
      if (media && (media.paused || media.ended) && pendingWatchMs.current > 0) {
        flushReport(media.ended);
      }
    };
    const onVisibility = () => {
      accumulate(Date.now());
      if (document.visibilityState === 'hidden' && pendingWatchMs.current > 0) {
        flushReport(false);
      }
    };
    const onPageHide = () => flushReport(true);
    const media = mediaElement.current;
    if (media) {
      media.addEventListener('play', onStateChange);
      media.addEventListener('playing', onStateChange);
      media.addEventListener('pause', onStateChange);
      media.addEventListener('ended', onStateChange);
      media.addEventListener('seeking', onStateChange);
      media.addEventListener('seeked', onStateChange);
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    const timer = window.setInterval(() => {
      accumulate(Date.now());
      if (pendingWatchMs.current > 0 || !hasReportedOpen.current) {
        flushReport(false);
      }
    }, 2_000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (media) {
        media.removeEventListener('play', onStateChange);
        media.removeEventListener('playing', onStateChange);
        media.removeEventListener('pause', onStateChange);
        media.removeEventListener('ended', onStateChange);
        media.removeEventListener('seeking', onStateChange);
        media.removeEventListener('seeked', onStateChange);
      }
      flushReport(true);
    };
  }, [local, audioOnly, videoId]);

  const handleHotkey = (key: string, code: string, shiftKey: boolean, allowFullscreen = true): boolean => {
    const media = mediaElement.current;
    if (!media) return false;
    const lower = key.toLowerCase();
    const duration = Number.isFinite(media.duration) ? media.duration : Infinity;
    if (lower === 'k' || code === 'Space') {
      if (media.paused || media.ended) void media.play().catch(() => undefined);
      else media.pause();
      return true;
    }
    if (lower === 'j') {
      media.currentTime = Math.max(0, media.currentTime - 10);
      return true;
    }
    if (lower === 'l') {
      media.currentTime = Math.min(duration, media.currentTime + 10);
      return true;
    }
    if (key === 'ArrowLeft') {
      media.currentTime = Math.max(0, media.currentTime - 5);
      return true;
    }
    if (key === 'ArrowRight') {
      media.currentTime = Math.min(duration, media.currentTime + 5);
      return true;
    }
    if (key === 'ArrowUp') {
      media.volume = Math.min(1, Math.round((media.volume + 0.05) * 100) / 100);
      media.muted = false;
      return true;
    }
    if (key === 'ArrowDown') {
      media.volume = Math.max(0, Math.round((media.volume - 0.05) * 100) / 100);
      return true;
    }
    if (lower === 'm') {
      media.muted = !media.muted;
      return true;
    }
    if (lower === 'f' && !audioOnly) {
      if (!allowFullscreen) return false;
      toggleFullscreenFromGesture(media, document);
      return true;
    }
    if (key === 'Home') {
      media.currentTime = 0;
      return true;
    }
    if (key === 'End' && Number.isFinite(duration)) {
      media.currentTime = duration;
      return true;
    }
    if (!shiftKey && /^[0-9]$/.test(key) && Number.isFinite(duration)) {
      media.currentTime = duration * (Number(key) / 10);
      return true;
    }
    if ((key === ',' || key === '.') && media.paused) {
      media.currentTime = Math.max(0, Math.min(duration, media.currentTime + (key === '.' ? 1 / 30 : -1 / 30)));
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!local) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableEventTarget(event)) return;
      if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
      if (handleHotkey(event.key, event.code, event.shiftKey, true)) {
        event.preventDefault();
      }
    };
    const onParentMessage = (event: MessageEvent<unknown>) => {
      if (!event.data || typeof event.data !== 'object') return;
      const data = event.data as { type?: unknown; key?: unknown; code?: unknown; shiftKey?: unknown };
      if (data.type !== 'youtube-cacher:hotkey' || typeof data.key !== 'string' || typeof data.code !== 'string') return;
      handleHotkey(data.key, data.code, Boolean(data.shiftKey), false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('message', onParentMessage);

    const media = mediaElement.current;
    const ms = 'mediaSession' in navigator ? navigator.mediaSession : null;
    const updateMediaSessionState = () => {
      if (!ms || !media) return;
      ms.playbackState = media.paused || media.ended ? 'paused' : 'playing';
      if (Number.isFinite(media.duration) && media.duration > 0) {
        try {
          ms.setPositionState({
            duration: media.duration,
            playbackRate: media.playbackRate || 1,
            position: Math.min(media.duration, Math.max(0, media.currentTime)),
          });
        } catch { /* Ignore invalid position state. */ }
      }
    };
    if (ms) {
      const thumb = local.video.thumbnailUrl || `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
      ms.metadata = new MediaMetadata({
        title: local.video.title || videoId,
        artist: local.video.channelName || 'YouTube Cacher',
        artwork: [{ src: thumb, sizes: '480x360', type: 'image/jpeg' }],
      });
      ms.setActionHandler('play', () => { void mediaElement.current?.play().catch(() => undefined); });
      ms.setActionHandler('pause', () => { mediaElement.current?.pause(); });
      ms.setActionHandler('seekbackward', (details) => {
        const el = mediaElement.current;
        if (el) el.currentTime = Math.max(0, el.currentTime - (details.seekOffset ?? 10));
      });
      ms.setActionHandler('seekforward', (details) => {
        const el = mediaElement.current;
        if (el) el.currentTime = Math.min(Number.isFinite(el.duration) ? el.duration : Infinity, el.currentTime + (details.seekOffset ?? 10));
      });
      ms.setActionHandler('seekto', (details) => {
        const el = mediaElement.current;
        if (el && typeof details.seekTime === 'number') el.currentTime = Math.max(0, details.seekTime);
      });
      ms.setActionHandler('stop', () => {
        const el = mediaElement.current;
        if (el) { el.pause(); el.currentTime = 0; }
      });
      updateMediaSessionState();
    }
    if (media) {
      media.addEventListener('play', updateMediaSessionState);
      media.addEventListener('pause', updateMediaSessionState);
      media.addEventListener('ended', updateMediaSessionState);
      media.addEventListener('loadedmetadata', updateMediaSessionState);
      media.addEventListener('seeked', updateMediaSessionState);
    }

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('message', onParentMessage);
      if (media) {
        media.removeEventListener('play', updateMediaSessionState);
        media.removeEventListener('pause', updateMediaSessionState);
        media.removeEventListener('ended', updateMediaSessionState);
        media.removeEventListener('loadedmetadata', updateMediaSessionState);
        media.removeEventListener('seeked', updateMediaSessionState);
      }
      if (ms) {
        for (const action of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'stop'] as const) {
          try { ms.setActionHandler(action, null); } catch { /* Ignore unsupported action. */ }
        }
      }
    };
  }, [local, audioOnly, videoId]);

  const grant = async () => {
    setBusy(true);
    try {
      if (await requestLibraryPermission()) await load();
      else setMessage('Folder access was not granted.');
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const handleAudioUnsupported = (reason: string) => {
    setMessage(reason);
    if (!audioUnsupportedSent.current) {
      audioUnsupportedSent.current = true;
      if (window.parent !== window) {
        window.parent.postMessage({ type: 'youtube-cacher:local-audio-unsupported', videoId }, '*');
      }
    }
  };

  const checkAudioTrack = (element: HTMLAudioElement) => {
    const decoded = (element as HTMLAudioElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
    if (element.currentTime > 0.4 && typeof decoded === 'number' && decoded === 0) {
      element.pause();
      handleAudioUnsupported('This local file has no supported audio track. Falling back to YouTube.');
    }
  };

  const isAudioFile = local?.format === 'audio' || /\.(m4a|mp3|ogg|opus)$/i.test(local?.relativePath ?? '') || /-audio\.[^.]+$/i.test(local?.relativePath ?? '');
  const effectiveAudioOnly = audioOnly || isAudioFile;
  const thumbnail = local?.video.thumbnailUrl || `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
  return <main className={`player-shell${inline ? ' inline-player' : ''}`}>
    {!inline && <header><span className="brand">YOUTUBE CACHER</span><a href={fallback} target="_top">Open YouTube</a></header>}
    {inline && local && (
      <button type="button" className="inline-youtube-btn" onClick={() => postToParent('youtube-cacher:use-youtube')}>
        Use YouTube
      </button>
    )}
    {local ? effectiveAudioOnly ? <section className="audio-player">
      <img className="thumbnail" src={thumbnail} alt="Video thumbnail" />
      <div className="audio-meta"><strong>{local.video.title || videoId}</strong><span>Playing local audio · YouTube video playback is blocked in this tab</span></div>
      <audio
        ref={element => { mediaElement.current = element; }}
        src={local.url}
        controls
        autoPlay
        onTimeUpdate={e => checkAudioTrack(e.currentTarget)}
        onError={() => handleAudioUnsupported('This local file could not be played as audio. It may not contain an audio track or use a supported format.')}
      />
      {message && <span className="audio-error">{message}</span>}
    </section> : <>
      <video
        ref={element => { mediaElement.current = element; }}
        className="video"
        src={local.url}
        controls
        autoPlay
        playsInline
        onError={() => {
          setMessage('This local video file could not be played.');
          if (window.parent !== window) {
            window.parent.postMessage({ type: 'youtube-cacher:local-file-missing', videoId }, '*');
          }
        }}
      />
      {!inline && <><h1>{local.video.title || videoId}</h1><p>Playing your local file · {videoId}</p></>}
    </> : <section className="empty"><h1>Local copy not ready</h1><p>{message}</p><div className="buttons"><button onClick={() => void grant()} disabled={busy}>Grant folder access</button><button type="button" className="button-secondary" onClick={() => postToParent('youtube-cacher:use-youtube')}>Play on YouTube</button></div></section>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);

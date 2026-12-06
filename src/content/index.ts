import { createContentController } from './controller';
import { computeOverlayRect, getSaveControlPresentation } from './playerOverlay';
import { isEditableEventTarget, toggleFullscreenFromGesture } from '@/shared/utils/fullscreenHotkey';
import type { DownloadStatusView } from '@/shared/types/messages';
import type { DownloadFormat } from '@/shared/types/records';

const priorSizes = new Map<string, number>();
let currentVideoId: string | null = null;
let currentAudioOnly = false;
let forceServerPlayback = false;
let needsFolderPermission = false;
let localOverlay: HTMLDivElement | null = null;
let localFrame: HTMLIFrameElement | null = null;
let controlsToolbar: HTMLDivElement | null = null;
let controlsRow: HTMLDivElement | null = null;
let saveVideoButton: HTMLButtonElement | null = null;
let saveAudioButton: HTMLButtonElement | null = null;
let audioButton: HTMLButtonElement | null = null;
let downloadStatusPill: HTMLDivElement | null = null;
let reconnectButton: HTMLButtonElement | null = null;
let observedHost: HTMLElement | null = null;
let hostResizeObserver: ResizeObserver | null = null;
let waitingForLocal: { videoId: string; audioOnly: boolean } | null = null;
let guardedVideo: HTMLVideoElement | null = null;
let downloadStatus: DownloadStatusView | null = null;
let downloadFeedback: { text: string; isError: boolean } | null = null;
let downloadPollTimer: number | null = null;
let feedbackClearTimer: number | null = null;
let previousStates: { video: string; audio: string } = { video: 'idle', audio: 'idle' };

const CONTROL_STYLE_ID = 'youtube-cacher-controls-style';
const BASE_BTN_STYLE = 'border:0;border-radius:6px;padding:8px 11px;background:rgba(20,20,20,.88);color:white;font:600 13px Arial,sans-serif;cursor:pointer;line-height:1.2;white-space:nowrap;';

function ensureControlStyles(): void {
  if (document.getElementById(CONTROL_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CONTROL_STYLE_ID;
  style.textContent = `
    .ytc-player-btn:hover:not(:disabled) { background: rgba(38,38,38,.96) !important; }
    .ytc-player-btn:disabled { opacity: .68; cursor: default !important; }
    .ytc-player-btn:focus-visible { outline: 2px solid #e1a13b !important; outline-offset: 2px !important; }
  `;
  (document.head ?? document.documentElement).append(style);
}

function getPageTitle(): string {
  return document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() ?? document.title.replace(/\s*-\s*YouTube$/, '');
}

function getPageChannel(): string {
  return document.querySelector('#owner #channel-name a')?.textContent?.trim() ?? '';
}

function stopDownloadPolling(): void {
  if (downloadPollTimer != null) {
    window.clearInterval(downloadPollTimer);
    downloadPollTimer = null;
  }
}

function setFeedback(text: string, isError: boolean, autoClearMs = 0): void {
  if (feedbackClearTimer != null) {
    window.clearTimeout(feedbackClearTimer);
    feedbackClearTimer = null;
  }
  downloadFeedback = { text, isError };
  if (autoClearMs > 0) {
    feedbackClearTimer = window.setTimeout(() => {
      downloadFeedback = null;
      syncControls();
    }, autoClearMs);
  }
  syncControls();
}

function applyDownloadStatus(next: DownloadStatusView): void {
  if (next.videoId !== currentVideoId) return;
  const prevVideo = previousStates.video;
  const prevAudio = previousStates.audio;
  downloadStatus = next;
  previousStates = { video: next.video.state, audio: next.audio.state };

  if ((prevVideo === 'running' || prevVideo === 'queued') && next.video.state === 'completed') {
    setFeedback('Saved video locally.', false, 6000);
  } else if ((prevVideo === 'running' || prevVideo === 'queued') && next.video.state === 'failed') {
    setFeedback(next.video.error || 'Video download failed.', true);
  } else if ((prevAudio === 'running' || prevAudio === 'queued') && next.audio.state === 'completed') {
    setFeedback('Saved audio locally.', false, 6000);
  } else if ((prevAudio === 'running' || prevAudio === 'queued') && next.audio.state === 'failed') {
    setFeedback(next.audio.error || 'Audio download failed.', true);
  } else {
    syncControls();
  }

  const anyActive =
    next.video.state === 'running' ||
    next.video.state === 'queued' ||
    next.audio.state === 'running' ||
    next.audio.state === 'queued';
  if (anyActive) {
    ensureDownloadPolling(next.videoId);
  } else {
    stopDownloadPolling();
  }
}

async function fetchDownloadStatus(videoId: string): Promise<void> {
  if (!chrome.runtime?.id || currentVideoId !== videoId) return;
  try {
    const response = await chrome.runtime.sendMessage({ type: 'content.download.status', videoId });
    if (response?.ok && response.data && currentVideoId === videoId) {
      applyDownloadStatus(response.data as DownloadStatusView);
    }
  } catch { /* Ignore transient extension reload errors. */ }
}

function ensureDownloadPolling(videoId: string): void {
  if (downloadPollTimer != null) return;
  downloadPollTimer = window.setInterval(() => {
    if (currentVideoId !== videoId) {
      stopDownloadPolling();
      return;
    }
    void fetchDownloadStatus(videoId);
  }, 1500);
}

function startLocalSave(format: DownloadFormat): void {
  if (!currentVideoId || !chrome.runtime?.id) return;
  const videoId = currentVideoId;
  const currentState = downloadStatus?.[format]?.state ?? 'idle';
  if (currentState === 'running' || currentState === 'queued') return;

  const optimistic: DownloadStatusView = downloadStatus ?? {
    videoId,
    video: { state: 'idle' },
    audio: { state: 'idle' },
  };
  applyDownloadStatus({
    ...optimistic,
    [format]: { state: 'running' },
  });
  setFeedback(format === 'video' ? 'Saving video locally…' : 'Saving audio locally…', false);

  void chrome.runtime.sendMessage({
    type: 'content.download.start',
    videoId,
    format,
    title: getPageTitle(),
    channelName: getPageChannel(),
  }).then((response) => {
    if (!response?.ok) throw new Error(response?.error?.message ?? `Could not start ${format} download.`);
    if (currentVideoId !== videoId) return;
    if (response.data?.status) {
      applyDownloadStatus(response.data.status as DownloadStatusView);
    }
    if (response.data?.alreadyRunning) {
      setFeedback(`${format === 'video' ? 'Video' : 'Audio'} download is already in progress.`, false, 4000);
    }
  }).catch((error: unknown) => {
    if (currentVideoId !== videoId) return;
    const message = error instanceof Error ? error.message : String(error);
    const current = downloadStatus ?? { videoId, video: { state: 'idle' }, audio: { state: 'idle' } };
    applyDownloadStatus({
      ...current,
      [format]: { state: 'failed', error: message },
    });
    setFeedback(message, true);
  });
}

function getExtensionUrl(path: string): string | null {
  try {
    if (!chrome.runtime?.id) return null;
    return chrome.runtime.getURL(path);
  } catch {
    return null;
  }
}

function getExtensionOrigin(): string | null {
  const root = getExtensionUrl('/');
  return root ? new URL(root).origin : null;
}

function findPlayerHost(): HTMLElement | null {
  return document.getElementById('movie_player') ?? document.querySelector<HTMLElement>('ytd-player #player-container, #player-container');
}

function pauseUnderlyingVideo(): void {
  if (!localFrame) return;
  const video = document.querySelector<HTMLVideoElement>('video.html5-main-video');
  if (video && !video.paused) video.pause();
}

function attachUnderlyingVideoGuard(): void {
  const video = document.querySelector<HTMLVideoElement>('video.html5-main-video');
  if (video === guardedVideo) return;
  if (guardedVideo) guardedVideo.removeEventListener('play', pauseUnderlyingVideo);
  guardedVideo = video;
  if (video) video.addEventListener('play', pauseUnderlyingVideo);
}

function syncControls(): void {
  const host = findPlayerHost();
  const buttonParent = localOverlay ?? host;
  if (!buttonParent || !currentVideoId) {
    controlsToolbar?.remove();
    controlsToolbar = null;
    controlsRow = null;
    saveVideoButton = null;
    saveAudioButton = null;
    audioButton = null;
    downloadStatusPill = null;
    reconnectButton?.remove();
    reconnectButton = null;
    return;
  }

  ensureControlStyles();
  if (!controlsToolbar || controlsToolbar.parentElement !== buttonParent) {
    controlsToolbar?.remove();
    controlsToolbar = document.createElement('div');
    controlsToolbar.setAttribute('role', 'toolbar');
    controlsToolbar.setAttribute('aria-label', 'YouTube Cacher controls');
    controlsToolbar.style.cssText = 'position:absolute;top:12px;right:12px;z-index:2147483001;display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:calc(100% - 24px);pointer-events:none;';

    controlsRow = document.createElement('div');
    controlsRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;pointer-events:auto;';

    saveVideoButton = document.createElement('button');
    saveVideoButton.type = 'button';
    saveVideoButton.className = 'ytc-player-btn';
    saveVideoButton.style.cssText = BASE_BTN_STYLE;
    saveVideoButton.addEventListener('click', () => startLocalSave('video'));

    saveAudioButton = document.createElement('button');
    saveAudioButton.type = 'button';
    saveAudioButton.className = 'ytc-player-btn';
    saveAudioButton.style.cssText = BASE_BTN_STYLE;
    saveAudioButton.addEventListener('click', () => startLocalSave('audio'));

    controlsRow.append(saveVideoButton, saveAudioButton);
    controlsToolbar.append(controlsRow);
    buttonParent.append(controlsToolbar);
  }

  const videoState = getSaveControlPresentation('video', downloadStatus?.video ?? { state: 'idle' });
  if (saveVideoButton) {
    if (saveVideoButton.textContent !== videoState.label) saveVideoButton.textContent = videoState.label;
    if (saveVideoButton.disabled !== videoState.disabled) saveVideoButton.disabled = videoState.disabled;
    saveVideoButton.setAttribute('aria-busy', String(videoState.disabled));
    if (saveVideoButton.getAttribute('aria-label') !== videoState.ariaLabel) saveVideoButton.setAttribute('aria-label', videoState.ariaLabel);
    if (saveVideoButton.title !== videoState.title) saveVideoButton.title = videoState.title;
  }

  const audioState = getSaveControlPresentation('audio', downloadStatus?.audio ?? { state: 'idle' });
  if (saveAudioButton) {
    if (saveAudioButton.textContent !== audioState.label) saveAudioButton.textContent = audioState.label;
    if (saveAudioButton.disabled !== audioState.disabled) saveAudioButton.disabled = audioState.disabled;
    saveAudioButton.setAttribute('aria-busy', String(audioState.disabled));
    if (saveAudioButton.getAttribute('aria-label') !== audioState.ariaLabel) saveAudioButton.setAttribute('aria-label', audioState.ariaLabel);
    if (saveAudioButton.title !== audioState.title) saveAudioButton.title = audioState.title;
  }

  if (forceServerPlayback) {
    audioButton?.remove();
    audioButton = null;
  } else if (controlsRow) {
    if (!audioButton || audioButton.parentElement !== controlsRow) {
      audioButton?.remove();
      audioButton = document.createElement('button');
      audioButton.type = 'button';
      audioButton.className = 'ytc-player-btn';
      audioButton.style.cssText = BASE_BTN_STYLE;
      audioButton.addEventListener('click', () => {
        if (!currentVideoId) return;
        const videoId = currentVideoId;
        const next = !currentAudioOnly;
        audioButton!.disabled = true;
        if (!chrome.runtime?.id) { audioButton!.disabled = false; return; }
        void chrome.runtime.sendMessage({ type: 'content.audioMode.set', videoId, audioOnly: next }).then((response) => {
          if (!response?.ok) throw new Error(response?.error?.message ?? 'Could not save audio preference.');
          currentAudioOnly = next;
          syncControls();
          void resolveLocalPlayback(videoId, forceServerPlayback);
        }).catch((error: unknown) => {
          if (audioButton) audioButton.title = error instanceof Error ? error.message : String(error);
        }).finally(() => { if (audioButton) audioButton.disabled = false; });
      });
      controlsRow.append(audioButton);
    }
    const nextText = currentAudioOnly ? '🎬 Use Video' : '♫ Mark as Audio';
    if (audioButton.textContent !== nextText) audioButton.textContent = nextText;
    const nextPressed = String(currentAudioOnly);
    if (audioButton.getAttribute('aria-pressed') !== nextPressed) audioButton.setAttribute('aria-pressed', nextPressed);
    const nextLabel = currentAudioOnly ? 'Switch back to video mode' : 'Mark video as audio-only';
    if (audioButton.getAttribute('aria-label') !== nextLabel) audioButton.setAttribute('aria-label', nextLabel);
    const nextTitle = currentAudioOnly
      ? 'Saved preference: play local audio with thumbnail when a local copy exists. Click to use video.'
      : 'Save a preference to play local audio with thumbnail when a local copy exists';
    if (audioButton.title !== nextTitle) audioButton.title = nextTitle;
  }

  if (downloadFeedback && controlsToolbar) {
    if (!downloadStatusPill || downloadStatusPill.parentElement !== controlsToolbar) {
      downloadStatusPill?.remove();
      downloadStatusPill = document.createElement('div');
      downloadStatusPill.setAttribute('role', 'status');
      downloadStatusPill.setAttribute('aria-live', 'polite');
      controlsToolbar.append(downloadStatusPill);
    }
    const bg = downloadFeedback.isError ? 'rgba(90,26,26,.94)' : 'rgba(20,20,20,.92)';
    const fg = downloadFeedback.isError ? '#ffd2d2' : '#d5efc4';
    downloadStatusPill.style.cssText = `pointer-events:auto;border-radius:6px;padding:6px 10px;background:${bg};color:${fg};font:600 12px Arial,sans-serif;max-width:340px;text-align:right;`;
    if (downloadStatusPill.textContent !== downloadFeedback.text) {
      downloadStatusPill.textContent = downloadFeedback.text;
    }
  } else {
    downloadStatusPill?.remove();
    downloadStatusPill = null;
  }

  if (needsFolderPermission && !localFrame && host) {
    if (!reconnectButton || reconnectButton.parentElement !== host) {
      reconnectButton?.remove();
      reconnectButton = document.createElement('button');
      reconnectButton.type = 'button';
      reconnectButton.textContent = 'Reconnect local folder';
      reconnectButton.title = 'Local copy found, but Chrome needs folder permission in the dashboard';
      reconnectButton.style.cssText = 'position:absolute;top:12px;left:12px;z-index:2147483001;border:0;border-radius:6px;padding:8px 11px;background:rgba(225,161,59,.94);color:#1d1710;font:700 12px Arial,sans-serif;cursor:pointer;';
      reconnectButton.addEventListener('click', () => {
        const dashUrl = getExtensionUrl(`src/dashboard/index.html${currentVideoId ? `?videoId=${encodeURIComponent(currentVideoId)}` : ''}`);
        if (dashUrl) window.open(dashUrl, '_blank', 'noopener');
      });
      host.append(reconnectButton);
    }
  } else {
    reconnectButton?.remove();
    reconnectButton = null;
  }
}

function observePlayerHost(host: HTMLElement): void {
  if (observedHost === host) return;
  observedHost = host;
  hostResizeObserver?.disconnect();
  if (typeof ResizeObserver === 'function') {
    hostResizeObserver = new ResizeObserver(() => syncLocalOverlayPosition());
    hostResizeObserver.observe(host);
  }
}

function syncLocalOverlayPosition(): void {
  if (!localOverlay) return;
  const host = findPlayerHost();
  if (!host) {
    localOverlay.style.display = 'none';
    return;
  }
  observePlayerHost(host);
  const layout = computeOverlayRect(host.getBoundingClientRect(), window.scrollX, window.scrollY);
  if (!layout.visible) {
    localOverlay.style.display = 'none';
    return;
  }
  localOverlay.style.display = 'block';
  localOverlay.style.left = `${layout.left}px`;
  localOverlay.style.top = `${layout.top}px`;
  localOverlay.style.width = `${layout.width}px`;
  localOverlay.style.height = `${layout.height}px`;
}

function showLocalPlayer(videoId: string, audioOnly: boolean): void {
  const host = findPlayerHost();
  if (!host) { waitingForLocal = { videoId, audioOnly }; return; }
  waitingForLocal = null;
  observePlayerHost(host);
  if (!localOverlay || !localFrame || localFrame.dataset.videoId !== videoId || localFrame.dataset.audioOnly !== String(audioOnly)) {
    localOverlay?.remove();
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:absolute;z-index:2010;overflow:hidden;background:#101114;';
    const frame = document.createElement('iframe');
    frame.title = audioOnly ? 'Local audio player' : 'Local video player';
    frame.dataset.videoId = videoId;
    frame.dataset.audioOnly = String(audioOnly);
    frame.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#101114;';
    const rawPlayerUrl = getExtensionUrl('src/player/index.html');
    if (!rawPlayerUrl) return;
    const playerUrl = new URL(rawPlayerUrl);
    playerUrl.searchParams.set('videoId', videoId);
    playerUrl.searchParams.set('inline', '1');
    playerUrl.searchParams.set('audioOnly', String(audioOnly));
    frame.src = playerUrl.toString();
    overlay.append(frame);
    (document.documentElement ?? document.body).append(overlay);
    localOverlay = overlay;
    localFrame = frame;
  }
  syncLocalOverlayPosition();
  attachUnderlyingVideoGuard();
  pauseUnderlyingVideo();
  syncControls();
}

function hideLocalPlayer(): void {
  hostResizeObserver?.disconnect();
  hostResizeObserver = null;
  observedHost = null;
  localOverlay?.remove();
  localOverlay = null;
  localFrame = null;
  waitingForLocal = null;
  syncControls();
}

async function resolveLocalPlayback(videoId: string | null, forceServer = false): Promise<void> {
  if (!chrome.runtime?.id) return;
  let response: { ok?: boolean; data?: { audioOnly?: boolean; needsPermission?: boolean; useLocal?: boolean } } | undefined;
  try {
    response = await chrome.runtime.sendMessage({ type: 'content.localPlayback.resolve', videoId, forceServer });
  } catch {
    return;
  }
  if (!response?.ok || !response.data || currentVideoId !== videoId) return;
  if (!videoId) {
    hideLocalPlayer();
    return;
  }
  currentAudioOnly = Boolean(response.data.audioOnly);
  needsFolderPermission = Boolean(response.data.needsPermission);
  syncControls();
  if (response.data.useLocal) showLocalPlayer(videoId, currentAudioOnly);
  else hideLocalPlayer();
}

async function fallbackToYouTube(videoId: string, useFallbackParam: boolean): Promise<void> {
  if (useFallbackParam) forceServerPlayback = true;
  hideLocalPlayer();
  await resolveLocalPlayback(videoId, useFallbackParam).catch(() => undefined);
  const video = document.querySelector<HTMLVideoElement>('video.html5-main-video');
  if (!video || video.error || video.readyState === 0) {
    const nextUrl = new URL(location.href);
    if (useFallbackParam) nextUrl.searchParams.set('localFallback', '1');
    location.replace(nextUrl.toString());
  }
}

let observerScheduled = false;
const playerObserver = new MutationObserver(() => {
  if (observerScheduled) return;
  observerScheduled = true;
  requestAnimationFrame(() => {
    observerScheduled = false;
    attachUnderlyingVideoGuard();
    syncLocalOverlayPosition();
    syncControls();
    if (waitingForLocal && currentVideoId === waitingForLocal.videoId) {
      showLocalPlayer(waitingForLocal.videoId, waitingForLocal.audioOnly);
    }
  });
});
playerObserver.observe(document, { childList: true, subtree: true });
window.addEventListener('resize', syncLocalOverlayPosition);

window.addEventListener('keydown', (event: KeyboardEvent) => {
  if (!localFrame || !localFrame.contentWindow) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (isEditableEventTarget(event)) return;
  const target = event.target;
  if (target instanceof HTMLElement) {
    const tag = target.tagName;
    if (event.code === 'Space' && (tag === 'BUTTON' || tag === 'A')) return;
  }
  const lower = event.key.toLowerCase();
  if (lower === 'f') {
    if (currentAudioOnly) return;
    event.preventDefault();
    event.stopPropagation();
    toggleFullscreenFromGesture(localFrame, document);
    return;
  }
  const isMediaHotkey =
    lower === 'j' ||
    lower === 'k' ||
    lower === 'l' ||
    lower === 'm' ||
    event.code === 'Space' ||
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'Home' ||
    event.key === 'End' ||
    event.key === ',' ||
    event.key === '.' ||
    (!event.shiftKey && /^[0-9]$/.test(event.key));
  if (!isMediaHotkey) return;
  const origin = getExtensionOrigin();
  if (!origin) return;
  event.preventDefault();
  event.stopPropagation();
  localFrame.contentWindow.postMessage(
    { type: 'youtube-cacher:hotkey', key: event.key, code: event.code, shiftKey: event.shiftKey },
    origin,
  );
}, true);

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const origin = getExtensionOrigin();
  if (!origin || !localFrame || event.source !== localFrame.contentWindow || event.origin !== origin) return;
  if (!event.data || typeof event.data !== 'object') return;
  const data = event.data as { type?: unknown; videoId?: unknown };
  if (data.videoId !== currentVideoId || !currentVideoId) return;
  if (data.type === 'youtube-cacher:local-file-missing') {
    void fallbackToYouTube(currentVideoId, false);
  } else if (data.type === 'youtube-cacher:local-audio-unsupported' || data.type === 'youtube-cacher:use-youtube') {
    void fallbackToYouTube(currentVideoId, true);
  }
});

function resourceBytes(): { bytes: number; confidence: 'measured' | 'partial' } {
  let bytes = 0;
  const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  for (const entry of entries) {
    if (!entry.name.includes('googlevideo.com')) continue;
    const previous = priorSizes.get(entry.name) ?? 0;
    const size = entry.encodedBodySize || entry.transferSize || 0;
    if (size > previous) bytes += size - previous;
    priorSizes.set(entry.name, Math.max(previous, size));
  }
  return { bytes, confidence: entries.some(entry => entry.name.includes('googlevideo.com')) ? 'partial' : 'measured' };
}

createContentController({
  getHref: () => location.href,
  getHost: () => location.hostname,
  getVideo: () => document.querySelector('video.html5-main-video'),
  getTitle: getPageTitle,
  getChannel: getPageChannel,
  getQuality: () => {
    const player = document.getElementById('movie_player') as (HTMLElement & { getPlaybackQuality?: () => string }) | null;
    return player?.getPlaybackQuality?.() ?? null;
  },
  getEncodedBytes: resourceBytes,
  isLocalPlaybackActive: () => Boolean(localFrame),
  onVideo(videoId) {
    currentVideoId = videoId;
    currentAudioOnly = false;
    needsFolderPermission = false;
    forceServerPlayback = videoId ? new URL(location.href).searchParams.get('localFallback') === '1' : false;
    downloadStatus = null;
    downloadFeedback = null;
    previousStates = { video: 'idle', audio: 'idle' };
    stopDownloadPolling();
    if (feedbackClearTimer != null) {
      window.clearTimeout(feedbackClearTimer);
      feedbackClearTimer = null;
    }
    hideLocalPlayer();
    syncControls();
    void resolveLocalPlayback(videoId, forceServerPlayback).catch(() => undefined);
    if (videoId) {
      void fetchDownloadStatus(videoId);
    }
  },
  send(message) {
    try { void chrome.runtime.sendMessage(message).catch(() => undefined); } catch { /* Extension was reloaded. */ }
  },
  addWindowListener(type, listener) {
    if (type === 'visibilitychange') document.addEventListener(type, listener);
    else window.addEventListener(type, listener);
  },
  every(callback, ms) { return window.setInterval(callback, ms); },
}).start();

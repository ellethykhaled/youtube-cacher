import { useEffect, useState } from 'react';
import { getSaveControlPresentation } from '@/content/playerOverlay';
import {
  chooseLibraryFolder,
  deleteTrackedVideo,
  getSavedLibrary,
  importLocalVideo,
  requestLibraryPermission,
  rescanLibraryFolder,
  verifyLibraryMarker,
} from '@/library/libraryService';
import type { DownloadStatusView, OverviewStats } from '@/shared/types/messages';
import type { DownloadFormat, VideoRecord } from '@/shared/types/records';
import { formatBytes, formatDuration } from '@/shared/utils/format';
import { extractVideoId } from '@/shared/utils/videoId';
import { getDatabase } from '@/storage/db';
import { StatsRepository } from '@/storage/repositories/statsRepository';
import { VideoRepository } from '@/storage/repositories/videoRepository';
import { SettingsRepository } from '@/storage/repositories/settingsRepository';
import { nativeRequest, queueEligibleDownload } from '@/background/nativeDownloader';
import { buildDownloadStatusMap, filterTrackedVideos } from './trackedVideos';
import './style.css';

export interface AppProps {
  isPopup?: boolean;
}

export function App({ isPopup = false }: AppProps) {
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [latestQuality, setLatestQuality] = useState<Record<string, string>>({});
  const [folder, setFolder] = useState('No folder selected');
  const [folderPermission, setFolderPermission] = useState<PermissionState | 'none'>('none');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageIsError, setMessageIsError] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [videoId, setVideoId] = useState(new URLSearchParams(location.search).get('videoId') ?? '');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [threshold, setThreshold] = useState(3);
  const [autoDownload, setAutoDownload] = useState(false);
  const [nativeOutput, setNativeOutput] = useState('Not configured');
  const [nativeVersion, setNativeVersion] = useState('Not connected');
  const [nativeFolderId, setNativeFolderId] = useState<string | null>(null);
  const [folderMatch, setFolderMatch] = useState(false);
  const [folderStatusText, setFolderStatusText] = useState('Not configured');
  const [downloadStatuses, setDownloadStatuses] = useState<Record<string, DownloadStatusView>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [activeVideo, setActiveVideo] = useState<{ videoId: string; title: string } | null>(null);

  const refresh = async (autoScan = true) => {
    const db = getDatabase();
    let saved = await getSavedLibrary();
    let perm: PermissionState | 'none' = 'none';
    if (saved) {
      perm = await (saved.handle as FileSystemDirectoryHandle & {
        queryPermission: (d: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
      }).queryPermission({ mode: 'read' });
    }

    let helperVersion = 'Helper not installed or Chrome needs a restart';
    let helperOutput = 'Not configured';
    let helperFolderId: string | null = null;
    let matched = false;
    let statusText = saved ? 'Native helper unavailable' : 'Not configured';

    try {
      const status = await nativeRequest({ type: 'status' });
      helperVersion = status.version ?? 'Not installed (will install on first download)';
      helperOutput = status.outputDirectory ?? 'Not configured';
      helperFolderId = status.folderId ?? null;
      if (!status.folderId) {
        statusText = 'Step 1: Choose a folder';
      } else if (!saved) {
        statusText = 'Step 2: Confirm this folder in Chrome';
      } else if (perm !== 'granted') {
        statusText = 'Grant Chrome permission to access this folder';
      } else if (saved.folderId !== status.folderId) {
        statusText = 'Step 2: Confirm the new folder in Chrome';
      } else {
        const verification = await verifyLibraryMarker(saved.handle, status.folderId);
        matched = verification.ok;
        statusText = verification.ok ? 'Connected & ready' : (verification.message ?? 'Folder verification failed');
        if (verification.ok && autoScan) {
          await rescanLibraryFolder(saved.handle).catch(() => undefined);
        }
      }
    } catch {
      /* Helper unavailable. */
    }

    const [list, settings, overview, qualityRows, jobRows] = await Promise.all([
      new VideoRepository(db).list({ sort: 'lastOpenedAt', limit: 200 }),
      db.settings.get('app'),
      new StatsRepository(db).overview(),
      db.qualityEvents.orderBy('observedAt').toArray(),
      db.cacheJobs.toArray(),
    ]);

    setVideos(list.items);
    setStats(overview);
    const qualityMap: Record<string, string> = {};
    for (const q of qualityRows) {
      const label = q.qualityLabel || (q.height ? `${q.height}p` : null);
      if (label) qualityMap[q.videoId] = `${label} (${q.source})`;
    }
    setLatestQuality(qualityMap);
    setFolder(saved?.name ?? 'No folder selected');
    setFolderPermission(perm);
    setNativeVersion(helperVersion);
    setNativeOutput(helperOutput);
    setNativeFolderId(helperFolderId);
    setFolderMatch(matched);
    setFolderStatusText(statusText);
    setThreshold(settings?.cacheOpenThreshold ?? 3);
    setAutoDownload(settings?.autoDownloadEligible ?? false);
    setDownloadStatuses(buildDownloadStatusMap(jobRows));
  };

  const refreshLiveStats = async () => {
    const db = getDatabase();
    const [list, overview, qualityRows, jobRows] = await Promise.all([
      new VideoRepository(db).list({ sort: 'lastOpenedAt', limit: 200 }),
      new StatsRepository(db).overview(),
      db.qualityEvents.orderBy('observedAt').toArray(),
      db.cacheJobs.toArray(),
    ]);
    setVideos(list.items);
    setStats(overview);
    const qualityMap: Record<string, string> = {};
    for (const q of qualityRows) {
      const label = q.qualityLabel || (q.height ? `${q.height}p` : null);
      if (label) qualityMap[q.videoId] = `${label} (${q.source})`;
    }
    setLatestQuality(qualityMap);
    setDownloadStatuses(buildDownloadStatusMap(jobRows));
  };

  useEffect(() => {
    void refresh().catch((e: unknown) => setMessage(String(e)));
    if (isPopup && typeof chrome !== 'undefined' && chrome.tabs?.query) {
      void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
        const tab = tabs[0];
        const id = tab?.url ? extractVideoId(tab.url) : null;
        if (id) {
          const cleanTitle = (tab?.title ?? '').replace(/\s*-\s*YouTube$/, '').trim();
          setActiveVideo({ videoId: id, title: cleanTitle || id });
        } else {
          setActiveVideo(null);
        }
      }).catch(() => undefined);
    }
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void refreshLiveStats().catch(() => undefined);
      }
    };
    const timer = window.setInterval(tick, 2_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [isPopup]);

  const confirmFolderInChrome = async () => {
    setBusy(true); setMessage('');
    try {
      if (!nativeFolderId) throw new Error('Choose a folder first.');
      setFolder(await chooseLibraryFolder(nativeFolderId));
      await refresh(false);
      setMessage('Folder connected and ready. Local files are automatically detected.');
    }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const reconnect = async () => {
    setBusy(true); setMessage('');
    try {
      const granted = await requestLibraryPermission();
      await refresh();
      setMessage(granted ? 'Folder access granted.' : 'Choose or confirm the folder to grant access.');
    }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const changeFolder = async () => {
    setBusy(true); setMessage('');
    try {
      const result = await nativeRequest({ type: 'chooseFolder' });
      if (!result.outputDirectory) throw new Error('The helper did not return a folder.');
      setNativeOutput(result.outputDirectory);
      if (!result.folderId) throw new Error('The native helper needs to be updated before the folder can be connected.');
      setNativeFolderId(result.folderId);
      await refresh(false);
      const folderName = result.outputDirectory.split(/[\\/]/).filter(Boolean).pop() ?? result.outputDirectory;
      setMessage(`Download folder set to ${result.outputDirectory}. Now click "Confirm in Chrome" and select "${folderName}" in Chrome's picker.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const saveFile = async () => {
    if (!folderMatch) { setMessage('Connect the library folder before importing files.'); return; }
    if (!file) { setMessage('Choose a video file to import.'); return; }
    setBusy(true); setMessage('Copying the video into your library…');
    try {
      const saved = await importLocalVideo({ videoId, file, title, category, tags: tags.split(',').map(tag => tag.trim()).filter(Boolean) });
      setMessage(`Saved “${saved.title}” locally and linked it to ${saved.videoId}.`);
      setFile(null); setTitle(''); setCategory(''); setTags('');
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const saveDownloadSettings = async () => {
    if (autoDownload && !folderMatch) { setMessage('Set up and confirm your library folder before enabling automatic downloads.'); return; }
    setBusy(true); setMessage('Saving download settings…');
    try {
      await new SettingsRepository(getDatabase()).update({ autoDownloadEligible: autoDownload });
      if (autoDownload) {
        const eligible = (await getDatabase().videos.toArray()).filter(video => video.cacheEligible && video.localStatus !== 'available');
        for (const video of eligible) await queueEligibleDownload(getDatabase(), video, true);
        setMessage(`Automatic downloads enabled. Queued ${eligible.length} eligible video${eligible.length === 1 ? '' : 's'}.`);
      } else setMessage('Automatic download settings saved.');
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const openLocal = (id: string, audioOnly: boolean) => chrome.tabs.create({ url: chrome.runtime.getURL(`src/player/index.html?videoId=${encodeURIComponent(id)}&audioOnly=${audioOnly}&returnUrl=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}&localFallback=1`)}`) });
  const openFullDashboard = () => void chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard/index.html') });

  const startLocalSave = async (
    targetVideoId: string,
    format: DownloadFormat,
    targetTitle?: string,
    targetChannel?: string,
  ) => {
    if (!folderMatch) {
      setMessage('Connect the library folder before downloading.');
      return;
    }
    const currentStatus = downloadStatuses[targetVideoId]?.[format]?.state ?? 'idle';
    if (currentStatus === 'running' || currentStatus === 'queued') {
      setMessage(`${format === 'video' ? 'Video' : 'Audio'} download is already in progress for ${targetVideoId}.`);
      return;
    }
    setMessage(`Saving ${format} locally for ${targetTitle || targetVideoId}…`);
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'videos.download',
        videoId: targetVideoId,
        format,
        title: targetTitle,
        channelName: targetChannel,
      });
      if (!response?.ok) {
        throw new Error(response?.error?.message ?? `Could not start ${format} download.`);
      }
      if (response.data?.status) {
        setDownloadStatuses((prev) => ({
          ...prev,
          [targetVideoId]: response.data.status as DownloadStatusView,
        }));
      }
      if (response.data?.alreadyRunning) {
        setMessage(`${format === 'video' ? 'Video' : 'Audio'} download is already in progress for ${targetVideoId}.`);
      }
      setMessageIsError(false);
      await refreshLiveStats();
    } catch (e) {
      setMessageIsError(true);
      setMessage(e instanceof Error ? e.message : String(e));
      await refreshLiveStats();
    }
  };

  const handleDeleteVideo = async (target: VideoRecord) => {
    setBusy(true);
    setConfirmDeleteId(null);
    const label = target.title || target.videoId;
    setMessageIsError(false);
    setMessage(`Deleting “${label}”…`);
    try {
      const result = await deleteTrackedVideo(target.videoId, {
        fallbackDelete: async (format) => {
          await nativeRequest({ type: 'delete', videoId: target.videoId, format });
        },
      });
      setVideos((prev) => prev.filter((item) => item.videoId !== target.videoId));
      setDownloadStatuses((prev) => {
        const next = { ...prev };
        delete next[target.videoId];
        return next;
      });
      setLatestQuality((prev) => {
        const next = { ...prev };
        delete next[target.videoId];
        return next;
      });
      await refreshLiveStats();
      if (result.deletedPaths.length > 0) {
        setMessage(`Deleted “${label}” and ${result.deletedPaths.length} local file${result.deletedPaths.length === 1 ? '' : 's'}.`);
      } else if (result.missingPaths.length > 0) {
        setMessage(`Deleted “${label}” from tracking (local file was already missing).`);
      } else {
        setMessage(`Deleted “${label}” from tracked videos.`);
      }
    } catch (e) {
      setMessageIsError(true);
      setMessage(e instanceof Error ? e.message : `Could not delete “${label}”.`);
      await refreshLiveStats().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const displayPath = nativeOutput !== 'Not configured' ? nativeOutput : folder;
  const filteredVideos = filterTrackedVideos(videos, searchQuery);
  const activeRecord = activeVideo ? videos.find((v) => v.videoId === activeVideo.videoId) ?? null : null;
  const activeStatus = activeVideo
    ? (downloadStatuses[activeVideo.videoId] ?? { videoId: activeVideo.videoId, video: { state: 'idle' as const }, audio: { state: 'idle' as const } })
    : null;

  return <main className={isPopup ? 'shell popup-shell' : 'shell'}>
    <header className="header">
      <div>
        <p className="eyebrow">YOUTUBE CACHER</p>
        <h1>Your local library</h1>
        <p className="subtle">Keep authorized video files in one folder on this PC and play them inside YouTube without sending media requests.</p>
      </div>
      <div className="folder">
        <span>Library folder</span>
        <strong title={displayPath}>{displayPath}</strong>
        <span>{folderStatusText} · Helper: {nativeVersion}</span>
        <div className="actions">
          <button className={nativeFolderId ? 'quiet' : ''} onClick={() => void changeFolder()} disabled={busy}>
            {nativeOutput !== 'Not configured' ? 'Change folder' : 'Choose folder'}
          </button>
          {nativeFolderId && !folderMatch && folderPermission !== 'prompt' && (
            <button onClick={() => void confirmFolderInChrome()} disabled={busy}>Confirm in Chrome</button>
          )}
          {nativeFolderId && !folderMatch && folderPermission === 'prompt' && (
            <button onClick={() => void reconnect()} disabled={busy}>Grant access</button>
          )}
          {isPopup && (
            <button className="quiet" onClick={openFullDashboard} disabled={busy}>Open full tab</button>
          )}
        </div>
      </div>
    </header>
    {activeVideo && activeStatus && (
      <section className="panel current-video-panel" aria-label="Current YouTube video">
        <div className="section-title">
          <div>
            <h2>Current video</h2>
            <p>{activeRecord?.title || activeVideo.title}{activeRecord?.channelName ? ` · ${activeRecord.channelName}` : ''} · <span className="video-id">{activeVideo.videoId}</span></p>
          </div>
          <div className="video-actions-group">
            {(() => {
              const videoCtrl = getSaveControlPresentation('video', activeStatus.video);
              const audioCtrl = getSaveControlPresentation('audio', activeStatus.audio);
              return (
                <>
                  <button
                    type="button"
                    onClick={() => void startLocalSave(activeVideo.videoId, 'video', activeRecord?.title || activeVideo.title, activeRecord?.channelName)}
                    disabled={busy || videoCtrl.disabled}
                    aria-label={videoCtrl.ariaLabel}
                    title={videoCtrl.title}
                  >
                    {videoCtrl.label}
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => void startLocalSave(activeVideo.videoId, 'audio', activeRecord?.title || activeVideo.title, activeRecord?.channelName)}
                    disabled={busy || audioCtrl.disabled}
                    aria-label={audioCtrl.ariaLabel}
                    title={audioCtrl.title}
                  >
                    {audioCtrl.label}
                  </button>
                </>
              );
            })()}
          </div>
        </div>
        {(activeStatus.video.state !== 'idle' || activeStatus.audio.state !== 'idle') && (
          <p className="subtle" role="status">
            {activeStatus.video.state !== 'idle' && `Video: ${activeStatus.video.state}${activeStatus.video.error ? ` (${activeStatus.video.error})` : ''}`}
            {activeStatus.video.state !== 'idle' && activeStatus.audio.state !== 'idle' ? ' · ' : ''}
            {activeStatus.audio.state !== 'idle' && `Audio: ${activeStatus.audio.state}${activeStatus.audio.error ? ` (${activeStatus.audio.error})` : ''}`}
          </p>
        )}
      </section>
    )}
    {stats && (
      <section className="panel stats-grid" aria-label="Playback analytics">
        <div className="stat-card"><span>Tracked videos</span><strong>{stats.videoCount}</strong><small>{stats.localVideoCount} local · {stats.eligibleCount} eligible</small></div>
        <div className="stat-card"><span>Watch time</span><strong>{formatDuration(stats.totalWatchMs)}</strong><small>YouTube {formatDuration(stats.youtubeWatchMs)} · Local {formatDuration(stats.localWatchMs)}</small></div>
        <div className="stat-card"><span>Measured YouTube traffic</span><strong>{formatBytes(stats.measuredNetworkBytes)}</strong><small>Actual googlevideo.com bytes observed</small></div>
        <div className="stat-card"><span>Estimated bytes saved</span><strong>{formatBytes(stats.estimatedSavedBytes)}</strong><small>Estimate from local file size &amp; watch time</small></div>
      </section>
    )}
    <section className="panel"><div className="section-title"><div><h2>Import a local video</h2><p>Copy an existing video file into your library folder and link it to a YouTube ID.</p></div></div>
      <div className="form-grid">
        <label>YouTube video ID<input value={videoId} onChange={e => setVideoId(e.target.value)} placeholder="11-character video ID" /></label>
        <label>Display title<input value={title} onChange={e => setTitle(e.target.value)} placeholder="Optional; uses the file name" /></label>
        <label>Category<input value={category} onChange={e => setCategory(e.target.value)} placeholder="Optional" /></label>
        <label>Tags<input value={tags} onChange={e => setTags(e.target.value)} placeholder="Comma-separated, optional" /></label>
        <label className="file-field">Video file<input type="file" accept=".mp4,.webm,.m4v,video/mp4,video/webm,video/x-m4v" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
        <div className="submit"><button onClick={() => void saveFile()} disabled={busy || !file || !folderMatch}>Import and link</button></div>
      </div>
    </section>
    <section className="panel"><div className="section-title"><div><h2>Automatic downloads</h2><p>Downloads eligible videos directly into your library folder when a video reaches {threshold} opens.</p></div></div>
      <div className="download-options-single">
        <label className="check-row"><input type="checkbox" checked={autoDownload} onChange={e => setAutoDownload(e.target.checked)} />Automatically download eligible videos</label>
        <p className="subtle">Uses yt-dlp via the Windows helper (installed automatically on first download if missing). Files are saved directly in your library folder and detected automatically.</p>
        <button onClick={() => void saveDownloadSettings()} disabled={busy || (autoDownload && !folderMatch)}>Save download settings</button>
      </div>
    </section>
    {message && <p className={messageIsError ? 'notice error' : 'notice'} role={messageIsError ? 'alert' : 'status'}>{message}</p>}
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>Tracked videos</h2>
          <p>
            {searchQuery.trim()
              ? `${filteredVideos.length} of ${videos.length} videos matching “${searchQuery.trim()}”`
              : `${videos.length} videos in your history`}
          </p>
        </div>
        <button className="quiet" onClick={() => void refresh()}>Refresh</button>
      </div>
      <div className="search-bar">
        <label className="search-label" htmlFor="tracked-videos-search">Search tracked videos</label>
        <div className="search-input-row">
          <input
            id="tracked-videos-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by title, channel, video ID, category, or tags…"
            aria-label="Search tracked videos"
          />
          {searchQuery && (
            <button type="button" className="quiet" onClick={() => setSearchQuery('')} aria-label="Clear search">
              Clear
            </button>
          )}
        </div>
      </div>
      {videos.length === 0 ? (
        <p className="empty">Open videos on YouTube to build your history, or import a local file above.</p>
      ) : filteredVideos.length === 0 ? (
        <div className="empty-search" role="status">
          <p className="empty">No tracked videos match “{searchQuery.trim()}”.</p>
          <button type="button" className="quiet" onClick={() => setSearchQuery('')}>Clear search</button>
        </div>
      ) : (
        <div className="video-list">
          {filteredVideos.map((video) => {
            const jobStatus = downloadStatuses[video.videoId] ?? {
              videoId: video.videoId,
              video: { state: 'idle' as const },
              audio: { state: 'idle' as const },
            };
            const videoCtrl = getSaveControlPresentation('video', jobStatus.video);
            const audioCtrl = getSaveControlPresentation('audio', jobStatus.audio);
            const hasLocalVideo = video.localStatus === 'available';
            const hasLocalAudio = video.audioLocalStatus === 'available';
            const hasAnyLocal = hasLocalVideo || hasLocalAudio;
            return (
              <article className="video-row" key={video.videoId}>
                <div className="video-info">
                  <strong>{video.title || video.videoId}</strong>
                  <span>
                    {video.channelName || 'Local import'} · {video.openCount} opens · {formatDuration(video.totalWatchMs)} watched
                    {latestQuality[video.videoId] ? ` · ${latestQuality[video.videoId]}` : ''} ·{' '}
                    {video.cacheEligible ? 'Eligible' : `Eligible after ${Math.max(0, threshold - video.openCount)} more opens`}
                  </span>
                  {video.audioOnly && <span>Playback preference: audio-only (when local copy exists)</span>}
                  {video.category && <span>Category: {video.category}</span>}
                  {video.tags.length > 0 && <span>Tags: {video.tags.join(', ')}</span>}
                  {jobStatus.video.state !== 'idle' && (
                    <span>Video download: {jobStatus.video.state}{jobStatus.video.error ? ` · ${jobStatus.video.error}` : ''}</span>
                  )}
                  {jobStatus.audio.state !== 'idle' && (
                    <span>Audio download: {jobStatus.audio.state}{jobStatus.audio.error ? ` · ${jobStatus.audio.error}` : ''}</span>
                  )}
                </div>
                <div className="video-action">
                  <div className="video-actions-group">
                    {hasLocalVideo && (
                      <button type="button" onClick={() => openLocal(video.videoId, false)}>
                        {hasLocalAudio ? 'Play video' : 'Play local'}
                      </button>
                    )}
                    {hasLocalAudio && (
                      <button type="button" className={hasLocalVideo ? 'quiet' : ''} onClick={() => openLocal(video.videoId, true)}>
                        {hasLocalVideo ? 'Play audio' : 'Play local audio'}
                      </button>
                    )}
                    <button
                      type="button"
                      className={hasLocalVideo ? 'quiet' : ''}
                      onClick={() => void startLocalSave(video.videoId, 'video', video.title, video.channelName)}
                      disabled={busy || videoCtrl.disabled}
                      aria-label={videoCtrl.ariaLabel}
                      title={videoCtrl.title}
                    >
                      {videoCtrl.label}
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => void startLocalSave(video.videoId, 'audio', video.title, video.channelName)}
                      disabled={busy || audioCtrl.disabled}
                      aria-label={audioCtrl.ariaLabel}
                      title={audioCtrl.title}
                    >
                      {audioCtrl.label}
                    </button>
                    {confirmDeleteId !== video.videoId && (
                      <button
                        type="button"
                        className="quiet danger"
                        onClick={() => setConfirmDeleteId(video.videoId)}
                        disabled={
                          busy ||
                          jobStatus.video.state === 'running' ||
                          jobStatus.video.state === 'queued' ||
                          jobStatus.audio.state === 'running' ||
                          jobStatus.audio.state === 'queued'
                        }
                        aria-label={`Delete ${video.title || video.videoId}`}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  {confirmDeleteId === video.videoId && (
                    <div className="delete-confirm" role="group" aria-label={`Confirm delete ${video.title || video.videoId}`}>
                      <span>Delete{hasAnyLocal ? ' video and local files' : ''}?</span>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => void handleDeleteVideo(video)}
                        disabled={busy}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => setConfirmDeleteId(null)}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  {!hasAnyLocal && (
                    <span className="missing">{video.localStatus === 'missing' || video.audioLocalStatus === 'missing' ? 'Missing local file' : 'No local file'}</span>
                  )}
                  <span className="video-id">{video.videoId}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
    <footer>Local copies stay in the folder you choose. Removing the extension does not delete those files.</footer>
  </main>;
}

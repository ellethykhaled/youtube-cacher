import { SCHEMA_VERSION } from '@/shared/constants/product';
import { Logger } from '@/shared/logging/logger';
import type { ClientRequest, Envelope, ResponseData } from '@/shared/types/messages';
import { ForbiddenError, ValidationError } from '@/shared/utils/validate';
import type { SenderContext } from '@/shared/utils/sender';
import { isVideoId } from '@/shared/utils/validate';
import { YOUTUBE_PAGE_HOSTS } from '@/shared/constants/product';
import type { AppDatabase } from '@/storage/db';
import { RuntimeRepository } from '@/storage/repositories/runtimeRepository';
import { SettingsRepository } from '@/storage/repositories/settingsRepository';
import { StatsRepository } from '@/storage/repositories/statsRepository';
import { VideoRepository } from '@/storage/repositories/videoRepository';
import { writeYoutubeApiKey, type SecretStore } from '@/storage/secrets/youtubeApiKey';
import { verifyLocalVideoReady } from '@/library/libraryService';
import { assertDownloadFormat, getDownloadStatus, queueEligibleDownload, startManualDownload } from './nativeDownloader';

const YOUTUBE_HOSTS = new Set<string>(YOUTUBE_PAGE_HOSTS);

export interface DispatchDependencies {
  db: AppDatabase;
  now: () => number;
  secrets: SecretStore;
  debuggerAvailable: boolean;
  setLocalMediaBlocking: (tabId: number, blocked: boolean, videoId?: string | null) => Promise<void>;
  ensureReady: () => Promise<void>;
  logger: Logger;
}

function fail(code: string, message: string): Envelope<never> {
  return { ok: false, error: { code, message } };
}

function ok<T>(data: T): Envelope<T> {
  return { ok: true, data };
}

function requireExtension(sender: SenderContext): void {
  if (sender.kind !== 'extension') throw new ForbiddenError('This action is only available in YouTube Manager.');
}

function isRequest(value: unknown): value is ClientRequest {
  if (!value || typeof value !== 'object' || !('type' in value)) return false;
  const type = (value as { type?: unknown }).type;
  return (
    type === 'ping' ||
    type === 'settings.get' ||
    type === 'settings.update' ||
    type === 'secrets.setYoutubeApiKey' ||
    type === 'stats.overview' ||
    type === 'videos.list' ||
    type === 'videos.get' ||
    type === 'videos.download' ||
    type === 'content.hello' ||
    type === 'content.playback' ||
    type === 'content.localPlayback.resolve' ||
    type === 'content.audioMode.set' ||
    type === 'content.download.start' ||
    type === 'content.download.status' ||
    type === 'player.localPlayback.report'
  );
}

async function settingsView(deps: DispatchDependencies) {
  const settings = await new SettingsRepository(deps.db).get(deps.now());
  return {
    settings,
    apiKeyConfigured: Boolean(await deps.secrets.getYoutubeApiKey()),
    debuggerAvailable: deps.debuggerAvailable,
  };
}

export async function dispatch(
  message: unknown,
  sender: SenderContext,
  deps: DispatchDependencies,
): Promise<Envelope<ResponseData<ClientRequest['type']>>> {
  try {
    await deps.ensureReady();
    if (!isRequest(message)) return fail('invalid', 'The message was not recognized.');
    switch (message.type) {
      case 'ping': {
        const runtime = await new RuntimeRepository(deps.db).get(deps.now());
        return ok({
          schemaVersion: SCHEMA_VERSION,
          bootedAt: runtime.bootedAt,
          lastAlarmAt: runtime.lastAlarmAt,
          lastContentHelloAt: runtime.lastContentHelloAt,
          debuggerAvailable: deps.debuggerAvailable,
        });
      }
      case 'settings.get': {
        requireExtension(sender);
        return ok(await settingsView(deps));
      }
      case 'settings.update': {
        requireExtension(sender);
        if (!message.patch || typeof message.patch !== 'object') return fail('invalid', 'Settings patch is missing.');
        await new SettingsRepository(deps.db).update(message.patch, deps.now());
        await deps.logger.info('settings', 'Settings updated', { keys: Object.keys(message.patch) });
        return ok(await settingsView(deps));
      }
      case 'secrets.setYoutubeApiKey': {
        requireExtension(sender);
        if (typeof message.apiKey !== 'string') return fail('invalid', 'API key is missing.');
        const configured = await writeYoutubeApiKey(deps.secrets, message.apiKey);
        await deps.logger.info('settings', configured ? 'YouTube API key stored' : 'YouTube API key removed');
        return ok({ configured });
      }
      case 'stats.overview': {
        requireExtension(sender);
        return ok(await new StatsRepository(deps.db).overview());
      }
      case 'videos.list': {
        requireExtension(sender);
        const { type: _type, ...query } = message;
        return ok(await new VideoRepository(deps.db).list(query));
      }
      case 'videos.get': {
        requireExtension(sender);
        return ok({ video: await new VideoRepository(deps.db).get(message.videoId) });
      }
      case 'videos.download': {
        requireExtension(sender);
        if (!isVideoId(message.videoId)) return fail('invalid', 'Video ID is invalid.');
        const format = assertDownloadFormat(message.format);
        const result = await startManualDownload(deps.db, {
          videoId: message.videoId,
          format,
          title: message.title,
          channelName: message.channelName,
        });
        await deps.logger.info('download', `Manual ${format} download requested`, {
          videoId: message.videoId,
          started: result.started,
          alreadyRunning: result.alreadyRunning,
        });
        return ok(result);
      }
      case 'content.hello': {
        if (sender.kind !== 'youtube') throw new ForbiddenError('Page reports are only accepted from YouTube.');
        if (!YOUTUBE_HOSTS.has(message.page?.host)) return fail('invalid', 'That page is outside YouTube.');
        if (message.page.videoId != null && !isVideoId(message.page.videoId)) {
          return fail('invalid', 'The video ID on the page is not valid.');
        }
        await new RuntimeRepository(deps.db).markContentHello(deps.now());
        return ok({ accepted: true as const });
      }
      case 'content.playback': {
        if (sender.kind !== 'youtube') throw new ForbiddenError('Playback reports are only accepted from YouTube.');
        const report = message.report;
        if (!report || !YOUTUBE_HOSTS.has(report.host) || !isVideoId(report.videoId) ||
            typeof report.watchMs !== 'number' || !Number.isFinite(report.watchMs) || report.watchMs < 0 || report.watchMs > 15_000 ||
            typeof report.encodedBytes !== 'number' || !Number.isSafeInteger(report.encodedBytes) || report.encodedBytes < 0 ||
            typeof report.open !== 'boolean') return fail('invalid', 'Playback report is invalid.');
        const videos = new VideoRepository(deps.db);
        const metadata = {
          videoId: report.videoId,
          title: typeof report.title === 'string' ? report.title.slice(0, 500) : '',
          channelName: typeof report.channelName === 'string' ? report.channelName.slice(0, 200) : '',
          channelId: '', description: '', durationSec: report.durationSec ?? null,
          thumbnailUrl: null, category: null, tags: [], metadataSource: 'dom' as const,
        };
        if (report.open) {
          const [settings, library] = await Promise.all([
            new SettingsRepository(deps.db).get(deps.now()),
            deps.db.directoryHandles.get('library'),
          ]);
          const opened = await videos.recordOpen(metadata, deps.now(), settings.cacheOpenThreshold);
          if (opened.cacheEligible && opened.localStatus !== 'available' && settings.autoDownloadEligible && library?.folderId) {
            void queueEligibleDownload(deps.db, opened, true).catch((error: unknown) => console.error('[youtube-manager] auto-download failed', error));
          }
        }
        else await videos.updateMetadata(metadata, deps.now());
        if (report.watchMs > 0) await videos.addWatchTime(report.videoId, report.watchMs);
        if (report.skipSession) return ok({ accepted: true as const });
        const id = typeof report.sessionId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(report.sessionId)
          ? report.sessionId : crypto.randomUUID();
        const observedAt = deps.now();
        const nextState = report.ended ? 'ended' : 'active';
        await deps.db.transaction('rw', deps.db.sessions, deps.db.qualityEvents, deps.db.networkEvents, async () => {
          const session = await deps.db.sessions.get(id);
          if (session) {
            session.watchMs += report.watchMs;
            session.lastHeartbeatAt = observedAt;
            session.positionSec = 0;
            session.state = nextState;
            if (report.ended) session.endedAt = observedAt;
            await deps.db.sessions.put(session);
          } else {
            await deps.db.sessions.put({ id, videoId: report.videoId, tabId: sender.tabId, source: 'youtube', state: nextState,
              startedAt: observedAt, endedAt: report.ended ? observedAt : null, lastHeartbeatAt: observedAt, watchMs: report.watchMs,
              positionSec: 0, playbackRate: 1, completed: Boolean(report.ended), visible: true, endReason: report.ended ? 'ended' : null });
          }
          if (report.watchMs > 0 || report.qualityLabel || report.height) {
            await deps.db.qualityEvents.put({ id: crypto.randomUUID(), sessionId: id, videoId: report.videoId, observedAt,
              qualityLabel: report.qualityLabel, width: report.width, height: report.height, frameRate: null, codec: null,
              confidence: report.confidence, source: 'youtube' });
          }
          if (report.encodedBytes > 0) await deps.db.networkEvents.put({ id: crypto.randomUUID(), sessionId: id,
            videoId: report.videoId, tabId: sender.tabId, observedAt, kind: 'muxed', encodedBytes: report.encodedBytes,
            fromCache: false, confidence: report.confidence, host: 'googlevideo.com', requestKey: `timing:${id}:${observedAt}`,
            status: null, measurementSource: 'resource-timing' });
        });
        return ok({ accepted: true as const });
      }
      case 'content.localPlayback.resolve': {
        if (sender.kind !== 'youtube') throw new ForbiddenError('Local playback checks are only accepted from YouTube.');
        if (message.videoId === null) {
          if (sender.tabId != null) await deps.setLocalMediaBlocking(sender.tabId, false, null);
          return ok({ useLocal: false, redirected: false, audioOnly: false });
        }
        if (typeof message.videoId !== 'string' || !isVideoId(message.videoId) || (message.forceServer != null && typeof message.forceServer !== 'boolean')) {
          return fail('invalid', 'Video ID is invalid.');
        }
        const [settings, video] = await Promise.all([
          new SettingsRepository(deps.db).get(deps.now()),
          new VideoRepository(deps.db).get(message.videoId),
        ]);
        let useLocal = false;
        let needsPermission = false;
        if (!message.forceServer && settings.autoLocalPlayback && sender.tabId != null) {
          const verified = await verifyLocalVideoReady(message.videoId, video?.audioOnly ? 'audio' : 'video');
          useLocal = verified.ready;
          needsPermission = !verified.ready && verified.reason === 'permission';
        }
        if (sender.tabId != null) await deps.setLocalMediaBlocking(sender.tabId, useLocal, message.videoId);
        return ok({ useLocal, redirected: false, audioOnly: video?.audioOnly ?? false, needsPermission });
      }
      case 'content.audioMode.set': {
        if (sender.kind !== 'youtube') throw new ForbiddenError('Audio preferences can only be changed from YouTube.');
        if (!isVideoId(message.videoId) || typeof message.audioOnly !== 'boolean') {
          return fail('invalid', 'Audio preference is invalid.');
        }
        await new VideoRepository(deps.db).setAudioOnly(message.videoId, message.audioOnly, deps.now());
        return ok({ audioOnly: message.audioOnly });
      }
      case 'content.download.start': {
        if (sender.kind !== 'youtube') throw new ForbiddenError('Local downloads can only be started from YouTube.');
        if (!isVideoId(message.videoId)) return fail('invalid', 'Video ID is invalid.');
        const format = assertDownloadFormat(message.format);
        const result = await startManualDownload(deps.db, {
          videoId: message.videoId,
          format,
          title: message.title,
          channelName: message.channelName,
        });
        await deps.logger.info('download', `Player ${format} download requested`, {
          videoId: message.videoId,
          started: result.started,
          alreadyRunning: result.alreadyRunning,
        });
        return ok(result);
      }
      case 'content.download.status': {
        if (sender.kind !== 'youtube') throw new ForbiddenError('Download status checks are only accepted from YouTube.');
        if (!isVideoId(message.videoId)) return fail('invalid', 'Video ID is invalid.');
        return ok(await getDownloadStatus(deps.db, message.videoId));
      }
      case 'player.localPlayback.report': {
        requireExtension(sender);
        if (!isVideoId(message.videoId) || !/^[a-zA-Z0-9_-]{8,80}$/.test(message.sessionId) ||
            typeof message.open !== 'boolean' || typeof message.watchMs !== 'number' ||
            !Number.isFinite(message.watchMs) || message.watchMs < 0 || message.watchMs > 15_000 ||
            (message.durationSec != null && (!Number.isInteger(message.durationSec) || message.durationSec < 0)) ||
            (message.qualityLabel != null && typeof message.qualityLabel !== 'string') ||
            (message.width != null && (!Number.isInteger(message.width) || message.width < 0)) ||
            (message.height != null && (!Number.isInteger(message.height) || message.height < 0))) {
          return fail('invalid', 'Local playback report is invalid.');
        }
        if (message.watchMs > 0) await new VideoRepository(deps.db).addWatchTime(message.videoId, message.watchMs);
        if (message.durationSec != null && message.durationSec > 0) {
          const existingVideo = await deps.db.videos.get(message.videoId);
          if (existingVideo && (!existingVideo.durationSec || existingVideo.durationSec <= 0)) {
            await deps.db.videos.update(message.videoId, { durationSec: message.durationSec });
          }
        }
        const observedAt = deps.now();
        const nextState = message.ended ? 'ended' : 'active';
        await deps.db.transaction('rw', deps.db.sessions, deps.db.qualityEvents, async () => {
          const existing = await deps.db.sessions.get(message.sessionId);
          if (existing) {
            existing.watchMs += message.watchMs;
            existing.lastHeartbeatAt = observedAt;
            existing.state = nextState;
            if (message.ended) existing.endedAt = observedAt;
            existing.visible = true;
            await deps.db.sessions.put(existing);
          } else {
            await deps.db.sessions.put({ id: message.sessionId, videoId: message.videoId, tabId: null,
              source: 'local', state: nextState, startedAt: observedAt, endedAt: message.ended ? observedAt : null, lastHeartbeatAt: observedAt,
              watchMs: message.watchMs, positionSec: 0, playbackRate: 1, completed: Boolean(message.ended), visible: true, endReason: message.ended ? 'ended' : null });
          }
          if (message.watchMs > 0 || message.qualityLabel || message.height) {
            await deps.db.qualityEvents.put({ id: crypto.randomUUID(), sessionId: message.sessionId, videoId: message.videoId,
              observedAt, qualityLabel: message.qualityLabel, width: message.width, height: message.height,
              frameRate: null, codec: null, confidence: message.height ? 'measured' : 'unknown', source: 'local' });
          }
        });
        return ok({ accepted: true as const });
      }
      default:
        return fail('invalid', 'The message was not recognized.');
    }
  } catch (error) {
    if (error instanceof ValidationError) return fail('invalid', error.message);
    if (error instanceof ForbiddenError) return fail('forbidden', error.message);
    console.error('[youtube-manager] dispatch failed', error);
    return fail('internal', 'YouTube Manager could not complete that action.');
  }
}

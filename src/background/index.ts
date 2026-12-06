import { RUNTIME_ALARM, RUNTIME_ALARM_MINUTES } from '@/shared/constants/product';
import { Logger } from '@/shared/logging/logger';
import { classifySender } from '@/shared/utils/sender';
import { extractVideoId } from '@/shared/utils/videoId';
import { isVideoId } from '@/shared/utils/validate';
import { getDatabase } from '@/storage/db';
import { LogRepository } from '@/storage/repositories/logRepository';
import { RuntimeRepository } from '@/storage/repositories/runtimeRepository';
import { chromeSecretStore } from '@/storage/secrets/youtubeApiKey';
import { verifyLocalVideoReady } from '@/library/libraryService';
import { bootstrap } from './bootstrap';
import { dispatch } from './dispatch';

const db = getDatabase();
const logger = new Logger(new LogRepository(db));
const secrets = chromeSecretStore();

async function createAlarm(): Promise<void> {
  await chrome.alarms.create(RUNTIME_ALARM, { periodInMinutes: RUNTIME_ALARM_MINUTES });
}

async function ensureReady(): Promise<void> {
  await bootstrap({ db, now: () => Date.now(), createAlarm, logger });
}

function reportFailure(error: unknown): void {
  console.error('[youtube-manager] background failure', error);
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureReady().catch(reportFailure);
});

chrome.runtime.onStartup.addListener(() => {
  void ensureReady().catch(reportFailure);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== RUNTIME_ALARM) return;
  void ensureReady()
    .then(() => new RuntimeRepository(db).markAlarm(Date.now()))
    .catch(reportFailure);
});

const mediaRuleLocks = new Map<number, Promise<void>>();
const activeVideoByTab = new Map<number, string | null>();
async function setLocalMediaBlocking(tabId: number, blocked: boolean, videoId?: string | null): Promise<void> {
  const previous = mediaRuleLocks.get(tabId) ?? Promise.resolve();
  const update = previous.catch(() => undefined).then(async () => {
    if (videoId !== undefined && activeVideoByTab.get(tabId) !== videoId) return;
    const ruleId = tabId + 1;
    const existing = (await chrome.declarativeNetRequest.getSessionRules()).some((rule) => rule.id === ruleId);
    if (existing === blocked) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: existing ? [ruleId] : [],
      addRules: blocked ? [{
        id: ruleId,
        priority: 1,
        action: { type: 'block' },
        condition: { tabIds: [tabId], requestDomains: ['googlevideo.com'] },
      }] : [],
    });
  });
  mediaRuleLocks.set(tabId, update);
  try { await update; } finally { if (mediaRuleLocks.get(tabId) === update) mediaRuleLocks.delete(tabId); }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  activeVideoByTab.delete(tabId);
  void setLocalMediaBlocking(tabId, false).catch(reportFailure);
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (typeof changeInfo.url !== 'string') return;
  let host = '';
  try { host = new URL(changeInfo.url).hostname; } catch { /* Ignore malformed tab URLs. */ }
  const isYoutube = host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
  if (!isYoutube) {
    activeVideoByTab.delete(tabId);
    void setLocalMediaBlocking(tabId, false).catch(reportFailure);
  }
});

function handleNavigation(details: { frameId: number; tabId: number; url: string }): void {
  if (details.frameId !== 0 || details.tabId < 0) return;
  let forceServer = false;
  try { forceServer = new URL(details.url).searchParams.get('localFallback') === '1'; } catch { /* Ignore malformed URLs. */ }
  const videoId = extractVideoId(details.url);
  activeVideoByTab.set(details.tabId, videoId);
  void ensureReady().then(async () => {
    if (!videoId || forceServer) { await setLocalMediaBlocking(details.tabId, false, videoId); return; }
    const settings = await db.settings.get('app');
    if (!settings?.autoLocalPlayback) { await setLocalMediaBlocking(details.tabId, false, videoId); return; }
    const verified = await verifyLocalVideoReady(videoId);
    await setLocalMediaBlocking(details.tabId, verified.ready, videoId);
  }).catch((error: unknown) => {
    reportFailure(error);
    void setLocalMediaBlocking(details.tabId, false, videoId).catch(reportFailure);
  });
}

chrome.webNavigation.onBeforeNavigate.addListener(handleNavigation);
chrome.webNavigation.onHistoryStateUpdated.addListener(handleNavigation);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const context = classifySender({
    id: sender.id,
    extensionId: chrome.runtime.id,
    url: sender.url,
    tabId: sender.tab?.id ?? null,
  });
  if (!context) return false;
  if (context.kind === 'youtube' && sender.tab?.id != null && message && typeof message === 'object' &&
      'type' in message && (message as { type?: unknown }).type === 'content.localPlayback.resolve') {
    const videoId = (message as { videoId?: unknown }).videoId;
    activeVideoByTab.set(sender.tab.id, typeof videoId === 'string' && isVideoId(videoId) ? videoId : null);
  }
  void dispatch(message, context, {
    db,
    now: () => Date.now(),
    secrets,
    debuggerAvailable: typeof chrome.debugger?.sendCommand === 'function',
    setLocalMediaBlocking,
    ensureReady,
    logger,
  }).then(sendResponse, (error: unknown) => {
    reportFailure(error);
    sendResponse({ ok: false, error: { code: 'internal', message: 'YouTube Manager could not complete that action.' } });
  });
  return true;
});

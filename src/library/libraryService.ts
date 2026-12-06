import { assertVideoId, assertSafeRelativePath, ValidationError } from '@/shared/utils/validate';
import { getDatabase, type AppDatabase } from '@/storage/db';
import { VideoRepository } from '@/storage/repositories/videoRepository';
import type { DirectoryHandleRecord, DownloadFormat, VideoRecord } from '@/shared/types/records';

const LIBRARY_ID = 'library' as const;
const FOLDER_ID_FILE = '.youtube-cacher-folder-id';
const ALLOWED_EXTENSIONS = new Set(['mp4', 'webm', 'm4v']);
type PermissionMode = 'read' | 'readwrite';
type PermissionedDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission: (descriptor: { mode: PermissionMode }) => Promise<PermissionState>;
  requestPermission: (descriptor: { mode: PermissionMode }) => Promise<PermissionState>;
};
interface DirectoryPickerOptionsLocal { id?: string; mode?: 'readwrite'; startIn?: 'videos' }
type DirectoryPickerWindow = Window & { showDirectoryPicker?: (options?: DirectoryPickerOptionsLocal) => Promise<FileSystemDirectoryHandle> };

function extensionFor(file: File): string {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeOk = !file.type || file.type === 'video/mp4' || file.type === 'video/webm' || file.type === 'video/x-m4v';
  if (!ALLOWED_EXTENSIONS.has(ext) || !mimeOk) {
    throw new ValidationError('Choose an MP4, WebM, or M4V video file that Chrome can play.');
  }
  return ext;
}

export interface FolderVerificationResult {
  ok: boolean;
  reason?: 'missing-videos' | 'missing-marker' | 'mismatch' | 'inaccessible';
  message?: string;
  folderId?: string;
}

export async function verifyLibraryMarker(
  handle: FileSystemDirectoryHandle,
  expectedFolderId?: string | null,
): Promise<FolderVerificationResult> {
  let videos: FileSystemDirectoryHandle;
  try {
    videos = await handle.getDirectoryHandle('videos');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      return {
        ok: false,
        reason: 'missing-videos',
        message: 'That folder does not contain a videos subfolder. Select the exact download folder.',
      };
    }
    return {
      ok: false,
      reason: 'inaccessible',
      message: 'That folder could not be read. Check permissions and try again.',
    };
  }
  try {
    const marker = await videos.getFileHandle(FOLDER_ID_FILE);
    const actual = (await (await marker.getFile()).text()).trim();
    if (!actual) {
      return {
        ok: false,
        reason: 'missing-marker',
        message: 'The folder identity marker is empty. Re-select the download folder in the native helper.',
      };
    }
    if (expectedFolderId && actual !== expectedFolderId) {
      return {
        ok: false,
        reason: 'mismatch',
        message: `The folder "${handle.name}" has a different identity marker than your selected download folder. Pick the exact same folder you chose in Windows.`,
      };
    }
    return { ok: true, folderId: actual };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      return {
        ok: false,
        reason: 'missing-marker',
        message: 'That folder does not have a YouTube Cacher identity marker (.youtube-cacher-folder-id).',
      };
    }
    return {
      ok: false,
      reason: 'inaccessible',
      message: 'Could not read the folder identity marker.',
    };
  }
}

export async function libraryMatchesDownloadFolder(handle: FileSystemDirectoryHandle, expectedFolderId: string | null | undefined): Promise<boolean> {
  if (!expectedFolderId) return false;
  const result = await verifyLibraryMarker(handle, expectedFolderId);
  return result.ok;
}

export function isAudioCachePath(relativePath: string | null | undefined): boolean {
  if (!relativePath) return false;
  return /-audio\.[^.]+$/i.test(relativePath) || /\.(m4a|mp3|ogg|opus)$/i.test(relativePath);
}

export function calculateLibraryBytes(
  videos: readonly VideoRecord[],
  exclude?: { videoId: string; format: DownloadFormat },
): number {
  return videos.reduce((sum, item) => {
    let next = sum;
    if (
      item.localStatus === 'available' &&
      !(exclude?.videoId === item.videoId && exclude.format === 'video')
    ) {
      next += item.fileSizeBytes ?? 0;
    }
    if (
      item.audioLocalStatus === 'available' &&
      !(exclude?.videoId === item.videoId && exclude.format === 'audio')
    ) {
      next += item.audioFileSizeBytes ?? 0;
    }
    return next;
  }, 0);
}

export async function rescanLibraryFolder(handle: FileSystemDirectoryHandle): Promise<{ repaired: number; missing: number }> {
  const db = getDatabase();
  const foundVideoById = new Map<string, { relativePath: string; sizeBytes: number; exact: boolean }>();
  const foundAudioById = new Map<string, { relativePath: string; sizeBytes: number; exact: boolean }>();
  try {
    const videosDir = await handle.getDirectoryHandle('videos');
    const iterable = videosDir as FileSystemDirectoryHandle & {
      values: () => AsyncIterable<FileSystemHandle>;
    };
    for await (const entry of iterable.values()) {
      if (entry.kind !== 'file') continue;
      const match = /^([A-Za-z0-9_-]{11})(?:-[^.]*)?\.(mp4|webm|m4v|m4a|mp3|ogg|opus)$/i.exec(entry.name);
      if (!match) continue;
      const id = match[1]!;
      const ext = match[2]!.toLowerCase();
      const isAudio = isAudioCachePath(entry.name);
      const targetMap = isAudio ? foundAudioById : foundVideoById;
      const exact = isAudio
        ? entry.name.toLowerCase().startsWith(`${id.toLowerCase()}-audio.`)
        : entry.name.toLowerCase().startsWith(`${id.toLowerCase()}.`) && ['mp4', 'webm', 'm4v'].includes(ext);
      const existing = targetMap.get(id);
      if (existing && existing.exact && !exact) continue;
      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        targetMap.set(id, { relativePath: `videos/${entry.name}`, sizeBytes: file.size, exact });
      } catch { /* Skip unreadable file entry. */ }
    }
  } catch { /* videos directory missing or unreadable. */ }

  let repaired = 0;
  let missing = 0;
  const seenIds = new Set<string>();
  const videos = await db.videos.toArray();
  for (const video of videos) {
    seenIds.add(video.videoId);
    const patch: Partial<VideoRecord> = {};
    let videoRepaired = false;
    let videoMissing = false;

    const legacyAudioPath = isAudioCachePath(video.localRelativePath) ? video.localRelativePath : null;
    const videoPathToCheck = legacyAudioPath ? null : video.localRelativePath;

    if (videoPathToCheck) {
      try {
        const file = await readLocalFile(handle, videoPathToCheck);
        if (video.localStatus !== 'available' || video.fileSizeBytes !== file.size) {
          patch.localStatus = 'available';
          patch.fileSizeBytes = file.size;
          videoRepaired = true;
        }
      } catch {
        const foundVideo = foundVideoById.get(video.videoId);
        if (foundVideo) {
          patch.localStatus = 'available';
          patch.localRelativePath = foundVideo.relativePath;
          patch.fileSizeBytes = foundVideo.sizeBytes;
          videoRepaired = true;
        } else if (video.localStatus === 'available') {
          patch.localStatus = 'missing';
          videoMissing = true;
        }
      }
    } else {
      const foundVideo = foundVideoById.get(video.videoId);
      if (foundVideo) {
        patch.localStatus = 'available';
        patch.localRelativePath = foundVideo.relativePath;
        patch.fileSizeBytes = foundVideo.sizeBytes;
        videoRepaired = true;
      } else if (legacyAudioPath || video.localStatus === 'available') {
        patch.localStatus = legacyAudioPath ? 'none' : 'missing';
        if (legacyAudioPath) {
          patch.localRelativePath = null;
          patch.fileSizeBytes = null;
        } else {
          videoMissing = true;
        }
      }
    }

    const audioPathToCheck = video.audioLocalRelativePath ?? legacyAudioPath;
    if (audioPathToCheck) {
      try {
        const file = await readLocalFile(handle, audioPathToCheck);
        if (
          video.audioLocalStatus !== 'available' ||
          video.audioLocalRelativePath !== audioPathToCheck ||
          video.audioFileSizeBytes !== file.size
        ) {
          patch.audioLocalStatus = 'available';
          patch.audioLocalRelativePath = audioPathToCheck;
          patch.audioFileSizeBytes = file.size;
          videoRepaired = true;
        }
      } catch {
        const foundAudio = foundAudioById.get(video.videoId);
        if (foundAudio) {
          patch.audioLocalStatus = 'available';
          patch.audioLocalRelativePath = foundAudio.relativePath;
          patch.audioFileSizeBytes = foundAudio.sizeBytes;
          videoRepaired = true;
        } else if (video.audioLocalStatus === 'available') {
          patch.audioLocalStatus = 'missing';
          videoMissing = true;
        }
      }
    } else {
      const foundAudio = foundAudioById.get(video.videoId);
      if (foundAudio) {
        patch.audioLocalStatus = 'available';
        patch.audioLocalRelativePath = foundAudio.relativePath;
        patch.audioFileSizeBytes = foundAudio.sizeBytes;
        videoRepaired = true;
      } else if (video.audioLocalStatus === 'available') {
        patch.audioLocalStatus = 'missing';
        videoMissing = true;
      }
    }

    if (Object.keys(patch).length > 0) {
      await db.videos.update(video.videoId, patch);
    }
    if (videoRepaired) repaired++;
    if (videoMissing) missing++;
  }

  const repo = new VideoRepository(db);
  const unattachedIds = new Set([...foundVideoById.keys(), ...foundAudioById.keys()]);
  for (const id of unattachedIds) {
    if (seenIds.has(id)) continue;
    const foundVideo = foundVideoById.get(id);
    const foundAudio = foundAudioById.get(id);
    if (foundVideo) {
      await repo.attachLocalFile({
        videoId: id,
        title: id,
        relativePath: foundVideo.relativePath,
        sizeBytes: foundVideo.sizeBytes,
        format: 'video',
      });
    }
    if (foundAudio) {
      await repo.attachLocalFile({
        videoId: id,
        title: id,
        relativePath: foundAudio.relativePath,
        sizeBytes: foundAudio.sizeBytes,
        format: 'audio',
      });
    }
    repaired++;
  }
  return { repaired, missing };
}

export async function chooseLibraryFolder(expectedFolderId: string): Promise<string> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error('This Chrome version does not support folder access from extension pages.');
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await picker({ id: 'youtube-manager-library', mode: 'readwrite', startIn: 'videos' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Folder selection was cancelled.');
    }
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Folder access permission was denied.');
    }
    throw error;
  }
  const verification = await verifyLibraryMarker(handle, expectedFolderId);
  if (!verification.ok) {
    throw new Error(verification.message ?? 'That is not the configured download folder.');
  }
  const db = getDatabase();
  const record: DirectoryHandleRecord = { id: LIBRARY_ID, handle, folderId: expectedFolderId, name: handle.name, savedAt: Date.now() };
  await db.directoryHandles.put(record);
  await rescanLibraryFolder(handle);
  return handle.name;
}

export async function getSavedLibrary(): Promise<DirectoryHandleRecord | null> {
  return (await getDatabase().directoryHandles.get(LIBRARY_ID)) ?? null;
}

export async function requestLibraryPermission(): Promise<boolean> {
  const record = await getSavedLibrary();
  if (!record) return false;
  const handle = record.handle as PermissionedDirectoryHandle;
  const current = await handle.queryPermission({ mode: 'readwrite' });
  const granted = current === 'granted' || (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
  if (granted) {
    await rescanLibraryFolder(record.handle).catch(() => undefined);
  }
  return granted;
}

export async function importLocalVideo(input: {
  videoId: string;
  file: File;
  title: string;
  category: string;
  tags: string[];
}): Promise<VideoRecord> {
  const videoId = assertVideoId(input.videoId.trim());
  const extension = extensionFor(input.file);
  const library = await getSavedLibrary();
  if (!library) throw new Error('Choose a library folder first.');
  const permissionedHandle = library.handle as PermissionedDirectoryHandle;
  const permission = await permissionedHandle.queryPermission({ mode: 'readwrite' });
  if (permission !== 'granted' && (await permissionedHandle.requestPermission({ mode: 'readwrite' })) !== 'granted') {
    throw new Error('Folder access was not granted. Choose the folder again to continue.');
  }
  const db = getDatabase();
  const settings = await db.settings.get('app');
  const existing = await db.videos.get(videoId);
  if (settings?.storageLimitBytes != null) {
    const total = calculateLibraryBytes(await db.videos.toArray(), { videoId, format: 'video' });
    if (total + input.file.size > settings.storageLimitBytes) {
      throw new Error('This file would exceed the configured library storage limit.');
    }
  }

  const relativePath = `videos/${videoId}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
  const safePath = assertSafeRelativePath(relativePath)!;
  const parts = safePath.split('/');
  let directory = library.handle;
  for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
  const fileHandle = await directory.getFileHandle(parts.at(-1)!, { create: true });
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  try {
    await input.file.stream().pipeTo(writable);
  } catch (error) {
    try { await writable.abort(error); } catch { /* The failed write may already be closed. */ }
    throw error;
  }

  const title = input.title.trim() || existing?.title || input.file.name.replace(/\.[^.]+$/, '');
  const attached = await new VideoRepository(db).attachLocalFile({
    videoId, title, relativePath: safePath, sizeBytes: input.file.size, format: 'video',
    category: input.category.trim() || existing?.category || null,
    tags: input.tags.length ? input.tags : existing?.tags ?? [],
  });
  if (existing?.localRelativePath && existing.localRelativePath !== safePath) {
    await deleteRelativeFile(library.handle, existing.localRelativePath).catch(() => undefined);
  }
  return attached;
}

async function deleteRelativeFile(root: FileSystemDirectoryHandle, relativePath: string): Promise<void> {
  const safePath = assertSafeRelativePath(relativePath);
  if (!safePath) return;
  const parts = safePath.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
  await directory.removeEntry(parts.at(-1)!);
}

export async function loadLocalVideo(
  videoId: string,
  preferredFormat: DownloadFormat = 'video',
): Promise<{ video: VideoRecord; file: File; format: DownloadFormat; relativePath: string } | null> {
  const safeId = assertVideoId(videoId);
  const db = getDatabase();
  const [video, library] = await Promise.all([db.videos.get(safeId), getSavedLibrary()]);
  if (!video || !library) return null;
  const permission = await (library.handle as PermissionedDirectoryHandle).queryPermission({ mode: 'read' });
  if (permission !== 'granted') return null;

  const candidates: Array<{ format: DownloadFormat; relativePath: string }> =
    preferredFormat === 'audio'
      ? [
          ...(video.audioLocalRelativePath ? [{ format: 'audio' as const, relativePath: video.audioLocalRelativePath }] : []),
          ...(video.localRelativePath ? [{ format: 'video' as const, relativePath: video.localRelativePath }] : []),
        ]
      : [
          ...(video.localRelativePath ? [{ format: 'video' as const, relativePath: video.localRelativePath }] : []),
          ...(video.audioLocalRelativePath ? [{ format: 'audio' as const, relativePath: video.audioLocalRelativePath }] : []),
        ];

  let current = video;
  for (const candidate of candidates) {
    try {
      const file = await readLocalFile(library.handle, candidate.relativePath);
      const effectiveFormat: DownloadFormat = isAudioCachePath(candidate.relativePath) ? 'audio' : candidate.format;
      if (effectiveFormat === 'audio') {
        if (current.audioLocalStatus !== 'available' || current.audioFileSizeBytes !== file.size) {
          const patch = { audioLocalStatus: 'available' as const, audioFileSizeBytes: file.size };
          await db.videos.update(safeId, patch);
          current = { ...current, ...patch };
        }
      } else {
        if (current.localStatus !== 'available' || current.fileSizeBytes !== file.size) {
          const patch = { localStatus: 'available' as const, fileSizeBytes: file.size };
          await db.videos.update(safeId, patch);
          current = { ...current, ...patch };
        }
      }
      return { video: current, file, format: effectiveFormat, relativePath: candidate.relativePath };
    } catch {
      if (candidate.format === 'audio') {
        await db.videos.update(safeId, { audioLocalStatus: 'missing' });
        current = { ...current, audioLocalStatus: 'missing' };
      } else {
        await db.videos.update(safeId, { localStatus: 'missing' });
        current = { ...current, localStatus: 'missing' };
      }
    }
  }
  return null;
}

async function readLocalFile(root: FileSystemDirectoryHandle, relativePath: string): Promise<File> {
  const safePath = assertSafeRelativePath(relativePath);
  if (!safePath) throw new Error('Local file path is invalid.');
  const parts = safePath.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
  const fileHandle = await directory.getFileHandle(parts.at(-1)!);
  return fileHandle.getFile();
}

export async function hasAvailableLocalVideo(videoId: string): Promise<boolean> {
  const safeId = assertVideoId(videoId);
  const video = await getDatabase().videos.get(safeId);
  return (
    (video?.localStatus === 'available' && Boolean(video.localRelativePath)) ||
    (video?.audioLocalStatus === 'available' && Boolean(video.audioLocalRelativePath))
  );
}

export async function verifyLocalVideoReady(
  videoId: string,
  preferredFormat: DownloadFormat = 'video',
): Promise<{ ready: true; video: VideoRecord; format: DownloadFormat } | { ready: false; reason: 'unavailable' | 'permission' | 'mismatch' | 'missing' }> {
  const safeId = assertVideoId(videoId);
  const db = getDatabase();
  const [video, library] = await Promise.all([db.videos.get(safeId), getSavedLibrary()]);
  if (!video || !library || !library.folderId) {
    return { ready: false, reason: 'unavailable' };
  }
  const videoCandidate = video.localStatus === 'available' && video.localRelativePath
    ? { format: 'video' as const, relativePath: video.localRelativePath }
    : null;
  const audioCandidate = video.audioLocalStatus === 'available' && video.audioLocalRelativePath
    ? { format: 'audio' as const, relativePath: video.audioLocalRelativePath }
    : null;
  const candidate = preferredFormat === 'audio'
    ? (audioCandidate ?? videoCandidate)
    : (videoCandidate ?? audioCandidate);
  if (!candidate) {
    return { ready: false, reason: 'unavailable' };
  }
  const permission = await (library.handle as PermissionedDirectoryHandle).queryPermission({ mode: 'read' });
  if (permission !== 'granted') {
    return { ready: false, reason: 'permission' };
  }
  const marker = await verifyLibraryMarker(library.handle, library.folderId);
  if (!marker.ok) {
    return { ready: false, reason: 'mismatch' };
  }
  try {
    const file = await readLocalFile(library.handle, candidate.relativePath);
    const effectiveFormat: DownloadFormat = isAudioCachePath(candidate.relativePath) ? 'audio' : candidate.format;
    if (effectiveFormat === 'audio') {
      if (video.audioFileSizeBytes !== file.size) {
        await db.videos.update(safeId, { audioFileSizeBytes: file.size });
      }
      return { ready: true, video: { ...video, audioFileSizeBytes: file.size }, format: effectiveFormat };
    }
    if (video.fileSizeBytes !== file.size) {
      await db.videos.update(safeId, { fileSizeBytes: file.size });
    }
    return { ready: true, video: { ...video, fileSizeBytes: file.size }, format: effectiveFormat };
  } catch {
    if (candidate.format === 'audio') {
      await db.videos.update(safeId, { audioLocalStatus: 'missing' });
    } else {
      await db.videos.update(safeId, { localStatus: 'missing' });
    }
    return { ready: false, reason: 'missing' };
  }
}

function isNotFoundError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'NotFoundError');
}

async function ensureReadWritePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const permissioned = handle as PermissionedDirectoryHandle;
  const current = await permissioned.queryPermission({ mode: 'readwrite' });
  if (current === 'granted') return true;
  if (typeof permissioned.requestPermission === 'function') {
    const requested = await permissioned.requestPermission({ mode: 'readwrite' });
    return requested === 'granted';
  }
  return false;
}

export interface DeleteVideoOptions {
  db?: AppDatabase;
  handle?: FileSystemDirectoryHandle | null;
  fallbackDelete?: (format: DownloadFormat) => Promise<void>;
}

/** Delete any saved video/audio files for a tracked video, ignoring already-missing files. */
export async function deleteVideoFiles(
  video: Pick<VideoRecord, 'videoId' | 'localStatus' | 'localRelativePath' | 'audioLocalStatus' | 'audioLocalRelativePath'>,
  options?: Pick<DeleteVideoOptions, 'handle' | 'fallbackDelete'>,
): Promise<{ deletedPaths: string[]; missingPaths: string[] }> {
  const targets: Array<{ format: DownloadFormat; path: string | null; available: boolean }> = [
    { format: 'video', path: video.localRelativePath, available: video.localStatus === 'available' },
    { format: 'audio', path: video.audioLocalRelativePath, available: video.audioLocalStatus === 'available' },
  ];
  const uniquePaths = [...new Set(targets.map((t) => t.path).filter((p): p is string => Boolean(p)))];
  const availableFormats = targets.filter((t) => t.available).map((t) => t.format);
  if (uniquePaths.length === 0 && availableFormats.length === 0) {
    return { deletedPaths: [], missingPaths: [] };
  }

  const handle = options?.handle !== undefined ? options.handle : (await getSavedLibrary())?.handle ?? null;
  if (handle && (await ensureReadWritePermission(handle))) {
    const deletedPaths: string[] = [];
    const missingPaths: string[] = [];
    for (const relativePath of uniquePaths) {
      try {
        await deleteRelativeFile(handle, relativePath);
        deletedPaths.push(relativePath);
      } catch (error) {
        if (isNotFoundError(error)) {
          missingPaths.push(relativePath);
        } else {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(`Could not delete local file "${relativePath}": ${detail}`);
        }
      }
    }
    return { deletedPaths, missingPaths };
  }

  if (options?.fallbackDelete && availableFormats.length > 0) {
    for (const format of availableFormats) {
      await options.fallbackDelete(format);
    }
    return {
      deletedPaths: targets.filter((t) => t.available && t.path).map((t) => t.path!),
      missingPaths: [],
    };
  }

  if (availableFormats.length > 0) {
    throw new Error('Could not delete local files: grant write access to the library folder and try again.');
  }

  return { deletedPaths: [], missingPaths: uniquePaths };
}

/** Delete a tracked video, its local files, and all related database records. */
export async function deleteTrackedVideo(
  videoId: string,
  options?: DeleteVideoOptions,
): Promise<{ deleted: boolean; deletedPaths: string[]; missingPaths: string[] }> {
  const safeId = assertVideoId(videoId);
  const db = options?.db ?? getDatabase();
  const jobs = await db.cacheJobs.where('videoId').equals(safeId).toArray();
  if (jobs.some((job) => job.state === 'running' || job.state === 'queued')) {
    throw new Error('Cannot delete a video while a download is in progress.');
  }

  const video = await db.videos.get(safeId);
  if (!video) {
    await new VideoRepository(db).deleteVideo(safeId);
    return { deleted: false, deletedPaths: [], missingPaths: [] };
  }

  const { deletedPaths, missingPaths } = await deleteVideoFiles(video, {
    handle: options?.handle,
    fallbackDelete: options?.fallbackDelete,
  });
  const deleted = await new VideoRepository(db).deleteVideo(safeId);
  return { deleted, deletedPaths, missingPaths };
}

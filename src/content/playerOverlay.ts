import type { DownloadFormatStatus } from '@/shared/types/messages';
import type { DownloadFormat } from '@/shared/types/records';

export interface BoxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type OverlayLayout =
  | { visible: false }
  | { visible: true; left: number; top: number; width: number; height: number };

export interface SaveControlPresentation {
  label: string;
  disabled: boolean;
  ariaLabel: string;
  title: string;
}

export function getSaveControlPresentation(
  format: DownloadFormat,
  status: DownloadFormatStatus,
): SaveControlPresentation {
  const isVideo = format === 'video';
  if (status.state === 'running' || status.state === 'queued') {
    return {
      label: isVideo ? 'Saving video…' : 'Saving audio…',
      disabled: true,
      ariaLabel: isVideo ? 'Saving video locally' : 'Saving audio locally',
      title: isVideo ? 'Saving video to your configured local folder…' : 'Saving audio to your configured local folder…',
    };
  }
  if (status.state === 'completed') {
    return {
      label: isVideo ? '✓ Video saved' : '✓ Audio saved',
      disabled: false,
      ariaLabel: isVideo ? 'Save video locally (already saved)' : 'Save audio locally (already saved)',
      title: isVideo ? 'Video saved locally. Click to verify or save again.' : 'Audio saved locally. Click to verify or save again.',
    };
  }
  if (status.state === 'failed') {
    return {
      label: isVideo ? 'Save video locally' : 'Save audio locally',
      disabled: false,
      ariaLabel: isVideo ? 'Retry saving video locally' : 'Retry saving audio locally',
      title: status.error ? `Last ${format} save failed: ${status.error}` : `Retry saving ${format} locally`,
    };
  }
  return {
    label: isVideo ? 'Save video locally' : 'Save audio locally',
    disabled: false,
    ariaLabel: isVideo ? 'Save video locally' : 'Save audio locally',
    title: isVideo ? 'Download and save this video locally' : 'Download and save audio locally',
  };
}

export function computeOverlayRect(rect: BoxRect, scrollX: number, scrollY: number): OverlayLayout {
  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return { visible: false };
  }

  return {
    visible: true,
    left: Math.round(rect.left + scrollX),
    top: Math.round(rect.top + scrollY),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

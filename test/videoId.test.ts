import { describe, expect, it, vi } from 'vitest';
import { createContentController } from '@/content/controller';
import { extractVideoId, isShortsUrl } from '@/shared/utils/videoId';

describe('extractVideoId and Shorts filtering', () => {
  it('ignores YouTube Shorts URLs', () => {
    expect(extractVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBeNull();
    expect(extractVideoId('https://m.youtube.com/shorts/dQw4w9WgXcQ?feature=share')).toBeNull();
    expect(extractVideoId('https://youtube.com/shorts/dQw4w9WgXcQ?v=dQw4w9WgXcQ')).toBeNull();
    expect(extractVideoId('https://www.youtube.com/SHORTS/dQw4w9WgXcQ')).toBeNull();
    expect(isShortsUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(true);
    expect(isShortsUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(isShortsUrl('https://example.com/shorts/dQw4w9WgXcQ')).toBe(false);
  });

  it('still extracts IDs for standard YouTube video URLs', () => {
    expect(extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('does not track or report playback on YouTube Shorts pages', () => {
    vi.stubGlobal('document', { visibilityState: 'visible' });
    const listeners = new Map<string, () => void>();
    const sent: unknown[] = [];
    const onVideo = vi.fn();
    let href = 'https://www.youtube.com/shorts/dQw4w9WgXcQ';

    const controller = createContentController({
      getHref: () => href,
      getHost: () => 'www.youtube.com',
      getVideo: () => null,
      getTitle: () => 'A Short',
      getChannel: () => 'Channel',
      getQuality: () => null,
      getEncodedBytes: () => ({ bytes: 0, confidence: 'measured' }),
      onVideo,
      send: (message) => sent.push(message),
      addWindowListener: (type, listener) => listeners.set(type, listener),
      every: () => 1,
    });

    controller.start();
    expect(sent).toEqual([]);
    expect(onVideo).not.toHaveBeenCalled();

    // Navigating to a regular watch page tracks it, then navigating back to a Short clears it
    href = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    listeners.get('yt-navigate-finish')?.();
    expect(onVideo).toHaveBeenLastCalledWith('dQw4w9WgXcQ');
    expect(sent.some((m) => (m as { type?: string }).type === 'content.hello')).toBe(true);

    const sentCountBeforeShort = sent.length;
    href = 'https://www.youtube.com/shorts/aaaaaaaaaaa';
    listeners.get('yt-navigate-finish')?.();
    expect(onVideo).toHaveBeenLastCalledWith(null);
    // Only the final flush for the previous watch video should be emitted, never any message for the Short
    const messagesAfter = sent.slice(sentCountBeforeShort) as Array<{ type?: string; report?: { videoId?: string } }>;
    expect(messagesAfter.every((m) => m.report?.videoId === 'dQw4w9WgXcQ')).toBe(true);
    vi.unstubAllGlobals();
  });
});

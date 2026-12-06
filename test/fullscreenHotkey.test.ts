import { describe, expect, it, vi } from 'vitest';
import { isEditableEventTarget, toggleFullscreenFromGesture } from '@/shared/utils/fullscreenHotkey';

describe('isEditableEventTarget', () => {
  it('detects direct input, textarea, select, and contentEditable targets', () => {
    expect(isEditableEventTarget({ target: { tagName: 'INPUT' } as unknown as EventTarget })).toBe(true);
    expect(isEditableEventTarget({ target: { tagName: 'TEXTAREA' } as unknown as EventTarget })).toBe(true);
    expect(isEditableEventTarget({ target: { tagName: 'SELECT' } as unknown as EventTarget })).toBe(true);
    expect(isEditableEventTarget({ target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget })).toBe(true);
    expect(isEditableEventTarget({ target: { tagName: 'DIV', isContentEditable: false } as unknown as EventTarget })).toBe(false);
  });

  it('detects editable targets inside shadow DOM composedPath', () => {
    const host = { tagName: 'YTD-SEARCHBOX', isContentEditable: false } as unknown as EventTarget;
    const innerInput = { tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget;
    expect(
      isEditableEventTarget({
        target: host,
        composedPath: () => [innerInput, host],
      }),
    ).toBe(true);
  });
});

describe('toggleFullscreenFromGesture', () => {
  it('calls requestFullscreen synchronously when not in fullscreen', () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    toggleFullscreenFromGesture(
      { requestFullscreen },
      { fullscreenElement: null, exitFullscreen },
    );

    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it('calls exitFullscreen synchronously when already in fullscreen', () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    toggleFullscreenFromGesture(
      { requestFullscreen },
      { fullscreenElement: {} as Element, exitFullscreen },
    );

    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(requestFullscreen).not.toHaveBeenCalled();
  });

  it('handles rejected promises and synchronous throws gracefully', async () => {
    const rejected = vi.fn().mockRejectedValue(new Error('not allowed'));
    expect(() =>
      toggleFullscreenFromGesture(
        { requestFullscreen: rejected },
        { fullscreenElement: null },
      ),
    ).not.toThrow();
    await Promise.resolve();

    const throwing = vi.fn(() => {
      throw new Error('sync error');
    });
    expect(() =>
      toggleFullscreenFromGesture(
        { requestFullscreen: throwing },
        { fullscreenElement: null },
      ),
    ).not.toThrow();
  });
});

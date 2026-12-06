import { describe, expect, it } from 'vitest';
import { computeOverlayRect, getSaveControlPresentation } from '@/content/playerOverlay';

describe('computeOverlayRect', () => {
  it('computes document-relative coordinates from viewport rect and scroll offsets', () => {
    expect(
      computeOverlayRect({ left: 24.4, top: 80.6, width: 854.2, height: 480.4 }, 0, 120),
    ).toEqual({
      visible: true,
      left: 24,
      top: 201,
      width: 854,
      height: 480,
    });
  });

  it('hides the overlay without unmounting when the host collapses during layout transitions', () => {
    expect(computeOverlayRect({ left: 0, top: 0, width: 0, height: 480 }, 0, 0)).toEqual({
      visible: false,
    });
    expect(computeOverlayRect({ left: 0, top: 0, width: 854, height: 0 }, 0, 0)).toEqual({
      visible: false,
    });
  });

  it('rejects non-finite rect values', () => {
    expect(
      computeOverlayRect({ left: Number.NaN, top: 0, width: 854, height: 480 }, 0, 0),
    ).toEqual({ visible: false });
  });
});

describe('getSaveControlPresentation', () => {
  it('distinguishes video and audio labels and prevents duplicate starts when running', () => {
    expect(getSaveControlPresentation('video', { state: 'idle' })).toMatchObject({
      label: 'Save video locally',
      disabled: false,
      ariaLabel: 'Save video locally',
    });
    expect(getSaveControlPresentation('audio', { state: 'idle' })).toMatchObject({
      label: 'Save audio locally',
      disabled: false,
      ariaLabel: 'Save audio locally',
    });
    expect(getSaveControlPresentation('video', { state: 'running' })).toMatchObject({
      label: 'Saving video…',
      disabled: true,
      ariaLabel: 'Saving video locally',
    });
    expect(getSaveControlPresentation('audio', { state: 'queued' })).toMatchObject({
      label: 'Saving audio…',
      disabled: true,
      ariaLabel: 'Saving audio locally',
    });
  });

  it('shows completion and failure feedback clearly', () => {
    expect(getSaveControlPresentation('video', { state: 'completed' })).toMatchObject({
      label: '✓ Video saved',
      disabled: false,
    });
    expect(getSaveControlPresentation('audio', { state: 'failed', error: 'Helper missing' })).toMatchObject({
      label: 'Save audio locally',
      disabled: false,
      title: 'Last audio save failed: Helper missing',
    });
  });
});

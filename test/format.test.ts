import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration } from '@/shared/utils/format';

describe('formatDuration', () => {
  it('formats zero and invalid values as 0s', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(-500)).toBe('0s');
    expect(formatDuration(Number.NaN)).toBe('0s');
  });

  it('formats sub-minute durations with per-second sensitivity', () => {
    expect(formatDuration(400)).toBe('1s');
    expect(formatDuration(5_000)).toBe('5s');
    expect(formatDuration(45_200)).toBe('45s');
  });

  it('formats minute and hour durations including seconds', () => {
    expect(formatDuration(65_000)).toBe('1m 5s');
    expect(formatDuration(3_665_000)).toBe('1h 1m 5s');
  });
});

describe('formatBytes', () => {
  it('formats bytes and larger units with higher decimal sensitivity', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(12.34 * 1024 * 1024)).toBe('12.34 MB');
    expect(formatBytes(125.4 * 1024 * 1024)).toBe('125.4 MB');
  });
});

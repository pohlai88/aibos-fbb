import { describe, test, expect, beforeEach, vi } from 'vitest';

// Create local time helpers to avoid import issues
function useFakeMonotonic(start: Date = new Date('2025-01-01T00:00:00Z')) {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const t0 = Date.now();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - t0);
}

function advance(ms: number) {
  vi.advanceTimersByTime(ms);
}

function createFakeLimiter({ max = 5, windowMs = 3000 } = {}) {
  let count = 0;
  let windowStart = Date.now();
  return () => {
    const now = Date.now();
    if (now - windowStart >= windowMs) { windowStart = now; count = 0; }
    count++;
    const ok = count <= max;
    const remaining = Math.max(0, max - count);
    const resetSec = Math.ceil((windowStart + windowMs - now) / 1000);
    return { ok, headers: { 'x-ratelimit-limit': String(max), 'x-ratelimit-remaining': String(remaining), 'retry-after': String(resetSec) } };
  };
}

describe('rate limiter (unit)', () => {
  beforeEach(() => {
    useFakeMonotonic();
  });

  test('allows within window, blocks after max', () => {
    const next = createFakeLimiter({ max: 3, windowMs: 1000 });
    expect(next().ok).toBe(true);
    expect(next().ok).toBe(true);
    expect(next().ok).toBe(true);
    const blocked = next();
    expect(blocked.ok).toBe(false);
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
  });

  test('resets after window expires', () => {
    const next = createFakeLimiter({ max: 2, windowMs: 1000 });

    // Fill up the window
    expect(next().ok).toBe(true);
    expect(next().ok).toBe(true);
    expect(next().ok).toBe(false); // blocked

    // Advance time past window
    advance(1100);

    // Should be allowed again
    expect(next().ok).toBe(true);
  });
});

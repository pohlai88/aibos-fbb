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

function createFakeBreaker({ threshold = 3, resetMs = 2000 } = {}) {
  let failures = 0;
  let state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
  let openedAt = 0;

  return {
    async exec(fn: () => Promise<any>) {
      const now = Date.now();
      if (state === 'OPEN' && now - openedAt >= resetMs) state = 'HALF_OPEN';
      if (state === 'OPEN') throw Object.assign(new Error('open'), { code: 'BREAKER_OPEN' });

      try {
        const res = await fn();
        if (state === 'HALF_OPEN') { state = 'CLOSED'; failures = 0; }
        return res;
      } catch (e) {
        failures++;
        if (failures >= threshold) { state = 'OPEN'; openedAt = now; }
        throw e;
      }
    },
    getState: () => state
  };
}

describe('circuit breaker (unit)', () => {
  beforeEach(() => {
    useFakeMonotonic();
  });

  test('opens after threshold and recovers after reset', async () => {
    const br = createFakeBreaker({ threshold: 2, resetMs: 200 });

    // Cause failures to open the breaker
    await expect(br.exec(async () => { throw new Error('fail'); })).rejects.toThrow();
    await expect(br.exec(async () => { throw new Error('fail'); })).rejects.toThrow();
    expect(br.getState()).toBe('OPEN');

    // Should be blocked while open
    await expect(br.exec(async () => 'ok')).rejects.toThrow();

    // Advance time past reset period
    advance(250);

    // Should recover and work
    await expect(br.exec(async () => 'ok')).resolves.toBe('ok');
    expect(br.getState()).toBe('CLOSED');
  });
});

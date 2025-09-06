import { vi } from 'vitest';

let epoch = 0;
function patchMonotonic() {
    epoch = Date.now();
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - epoch);
}

// Make monotonic time track fake timers in all tests by default.
try {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    patchMonotonic();
} catch { /* some suites may override; safe to ignore */ }

export function advance(ms: number) {
    vi.advanceTimersByTime(ms);
}

// Legacy exports for compatibility
export function useFakeMonotonic(start: Date = new Date('2025-01-01T00:00:00Z')) {
    vi.useFakeTimers();
    vi.setSystemTime(start);
    patchMonotonic();
}



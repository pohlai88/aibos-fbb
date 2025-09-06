/**
 * Clock utilities with monotonic time support
 * Provides clock skew resilience for rate limiting and idempotency
 */

/**
 * Get current time in milliseconds with monotonic support
 * Falls back to Date.now() if performance.now() is unavailable
 */
export function nowMs(): number {
    // Use performance.now() for monotonic time if available
    if (typeof globalThis !== 'undefined' && globalThis.performance?.now) {
        return globalThis.performance.now();
    }

    // Fallback to Date.now()
    return Date.now();
}

/**
 * Get current time in seconds (for TTL calculations)
 */
export function nowSec(): number {
    return Math.floor(nowMs() / 1000);
}

/**
 * Convert milliseconds to seconds
 */
export function msToSec(ms: number): number {
    return Math.floor(ms / 1000);
}

/**
 * Convert seconds to milliseconds
 */
export function secToMs(sec: number): number {
    return sec * 1000;
}

/**
 * Calculate duration between two timestamps
 */
export function duration(startMs: number, endMs?: number): number {
    return (endMs ?? nowMs()) - startMs;
}

/**
 * Create a timestamp that's resilient to clock skew
 * Uses monotonic time with a base offset
 */
class MonotonicClock {
    private baseTime: number;
    private baseMonotonic: number;

    constructor() {
        this.baseTime = Date.now();
        this.baseMonotonic = globalThis.performance?.now?.() ?? 0;
    }

    /**
     * Get current timestamp (wall clock time)
     */
    now(): number {
        if (globalThis.performance?.now) {
            const monotonicDelta = globalThis.performance.now() - this.baseMonotonic;
            return this.baseTime + monotonicDelta;
        }
        return Date.now();
    }

    /**
     * Get elapsed time since a previous timestamp
     */
    elapsed(since: number): number {
        return this.now() - since;
    }

    /**
     * Check if a timestamp is expired
     */
    isExpired(timestamp: number, ttlMs: number): boolean {
        return this.elapsed(timestamp) > ttlMs;
    }
}

// Global monotonic clock instance
const monotonicClock = new MonotonicClock();

/**
 * Get monotonic timestamp (resilient to clock adjustments)
 */
export function monotonicNow(): number {
    return monotonicClock.now();
}

/**
 * Check if a monotonic timestamp is expired
 */
export function isMonotonicExpired(timestamp: number, ttlMs: number): boolean {
    return monotonicClock.isExpired(timestamp, ttlMs);
}

/**
 * Get elapsed time from a monotonic timestamp
 */
export function monotonicElapsed(since: number): number {
    return monotonicClock.elapsed(since);
}

/**
 * Create a TTL checker using monotonic time
 */
export function createTTLChecker(ttlMs: number) {
    return {
        create: () => monotonicNow(),
        isExpired: (timestamp: number) => isMonotonicExpired(timestamp, ttlMs),
        timeLeft: (timestamp: number) => Math.max(0, ttlMs - monotonicElapsed(timestamp))
    };
}

/**
 * Sleep for a specified duration (useful for testing)
 */
export function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Create a timeout promise that rejects after specified time
 */
export function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return Promise.race([
        promise,
        new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Operation timed out after ${ms}ms`)), ms)
        )
    ]);
}

/**
 * Rate limiter window utilities using monotonic time
 */
export const RateLimitWindow = {
    /**
     * Create a sliding window timestamp
     */
    create: (windowMs: number) => ({
        start: monotonicNow(),
        windowMs,
        isActive: function () {
            return !isMonotonicExpired(this.start, this.windowMs);
        },
        timeLeft: function () {
            return Math.max(0, this.windowMs - monotonicElapsed(this.start));
        }
    }),

    /**
     * Check if a window is still active
     */
    isActive: (start: number, windowMs: number) =>
        !isMonotonicExpired(start, windowMs)
};

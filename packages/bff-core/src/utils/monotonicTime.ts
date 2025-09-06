/**
 * Monotonic time provider immune to clock skew and NTP adjustments
 * Uses process.hrtime.bigint() for monotonic millisecond precision
 */
export class MonotonicTime {
    private static startTime = Date.now();
    private static startHrTime = process.hrtime();

    /**
     * Get monotonic milliseconds since process start
     * Immune to clock adjustments and NTP sync
     */
    static now(): number {
        const [seconds, nanoseconds] = process.hrtime(MonotonicTime.startHrTime);
        return seconds * 1000 + nanoseconds / 1000000;
    }

    /**
     * Get wall clock time (for logging and external APIs)
     * Should NOT be used for duration calculations
     */
    static wallClockNow(): number {
        return MonotonicTime.startTime + MonotonicTime.now();
    }

    /**
     * Calculate duration between two monotonic timestamps
     */
    static duration(start: number, end: number): number {
        return end - start;
    }

    /**
     * Check if a monotonic timestamp is expired
     */
    static isExpired(timestamp: number, ttlMs: number): boolean {
        return MonotonicTime.now() - timestamp > ttlMs;
    }
}

// Convenience exports
export const now = MonotonicTime.now;
export const wallClockNow = MonotonicTime.wallClockNow;
export const duration = MonotonicTime.duration;
export const isExpired = MonotonicTime.isExpired;

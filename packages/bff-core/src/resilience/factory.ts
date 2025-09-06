/**
 * Resilience Factory
 * Creates rate limiters and circuit breakers with Redis storage when available
 */

import { createRateLimiter } from './rateLimiter';
import { CircuitBreaker } from './circuitBreaker';
import { RedisKVStore, MemoryKVStore, type KVStore } from '../storage';
import { logInfo, logWarn } from '../observability/logger';

export function makeStores(): { store: KVStore } {
    const url = process.env['REDIS_URL'];

    if (url) {
        try {
            const store = new RedisKVStore({
                url,
                keyPrefix: 'bff:resilience:'
            });
            logInfo('Using Redis storage for resilience features', { url: url.replace(/\/\/.*@/, '//***@') });
            return { store };
        } catch (error: any) {
            logWarn('Redis connection failed, falling back to memory store', {
                error: error.message
            });
        }
    }

    logInfo('Using in-memory storage for resilience features (set REDIS_URL for distributed mode)');
    return { store: new MemoryKVStore() };
}

export function makeLimiter() {
    const { store } = makeStores();
    return createRateLimiter({
        capacity: Number(process.env['BFF_RATE_LIMIT_MAX'] ?? 100),
        refillRate: Number(process.env['BFF_RATE_LIMIT_REFILL_PER_SEC'] ?? 50),
        windowMs: Number(process.env['BFF_RATE_LIMIT_WINDOW_MS'] ?? 60_000)
    });
}

export function makeBreaker() {
    const { store } = makeStores();
    return new CircuitBreaker(
        store,
        'default',
        {
            failureThreshold: Number(process.env['BFF_BREAKER_FAILS'] ?? 5),
            recoveryTimeout: Number(process.env['BFF_BREAKER_HALFOPEN_MS'] ?? 10_000),
            monitoringPeriod: 60_000, // 1 minute
            minimumRequestThreshold: 3
        }
    );
}

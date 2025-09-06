import type { RedisClientType } from 'redis';
import type { IdempotencyStore } from './withIdempotencyKey';

/**
 * Production-ready Redis adapter using atomic SET NX PX.
 */
export function createRedisIdempotencyStore(
    client: RedisClientType,
    opts?: { prefix?: string }
): IdempotencyStore {
    const prefix = (opts?.prefix ?? 'idem:');
    const k = (key: string) => `${prefix}${key}`;
    return {
        async reserve(key, ttlMs) {
            const r = await client.set(k(key), '1', { NX: true, PX: Math.max(1, ttlMs | 0) });
            return r === 'OK' ? 'reserved' : 'exists';
        },
        async has(key) {
            const r = await client.exists(k(key));
            return r === 1;
        },
        async put(key, ttlMs) {
            await client.set(k(key), '1', { PX: Math.max(1, ttlMs | 0) });
        },
        async clear() {
            const keys = await client.keys(`${prefix}*`);
            if (keys.length) await client.del(keys);
        }
    };
}



/**
 * Single-flight cache implementation to prevent stampede
 * Ensures only one request fetches data for a given key at a time
 */

import type { KVStore } from '@aibos/bff-types';

const inflight = new Map<string, Promise<any>>();

export async function getOrSet<T>(
    kv: KVStore,
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T>
): Promise<{ value: T; fromCache: boolean }> {
    // Check cache first
    const cached = await kv.get(key);
    if (cached != null) {
        try {
            const parsed = JSON.parse(cached);
            return { value: parsed, fromCache: true };
        } catch {
            // Invalid cached data, proceed to fetch
        }
    }

    // Single-flight protection
    if (!inflight.has(key)) {
        inflight.set(
            key,
            (async () => {
                try {
                    const value = await fetcher();
                    await kv.set(key, JSON.stringify(value), Math.floor(ttlMs / 1000));
                    return value;
                } finally {
                    inflight.delete(key);
                }
            })()
        );
    }

    const value = await inflight.get(key)!;
    return { value, fromCache: false };
}

/**
 * Clear in-flight cache (useful for testing)
 */
export function clearInflight(): void {
    inflight.clear();
}

/**
 * Get current in-flight count (useful for monitoring)
 */
export function getInflightCount(): number {
    return inflight.size;
}

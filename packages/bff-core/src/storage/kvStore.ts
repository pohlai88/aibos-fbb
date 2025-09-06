import type { KVStore } from '@aibos/bff-types';
import { now } from '../utils/monotonicTime.js';

// Memory KV Store - fallback when Redis not available
export class MemoryKVStore implements KVStore {
    private store = new Map<string, { value: string; expires?: number }>();
    private cleanupInterval: NodeJS.Timeout;

    constructor() {
        // Clean up expired entries every 5 minutes
        this.cleanupInterval = setInterval(() => {
            this.cleanup();
        }, 5 * 60 * 1000);
    }

    async get(key: string): Promise<string | null> {
        const entry = this.store.get(key);

        if (!entry) {
            return null;
        }

        if (entry.expires && now() > entry.expires) {
            this.store.delete(key);
            return null;
        }

        return entry.value;
    }

    async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
        const entry: { value: string; expires?: number } = { value };
        if (ttlSeconds !== undefined) {
            entry.expires = now() + (ttlSeconds * 1000);
        }
        this.store.set(key, entry);
    }

    async del(key: string): Promise<void> {
        this.store.delete(key);
    }

    async increment(key: string, ttlSeconds?: number): Promise<number> {
        const current = await this.get(key);
        const newValue = (parseInt(current || '0', 10) + 1).toString();
        await this.set(key, newValue, ttlSeconds);
        return parseInt(newValue, 10);
    }

    private cleanup(): void {
        const current = now();
        for (const [key, entry] of this.store.entries()) {
            if (entry.expires && current > entry.expires) {
                this.store.delete(key);
            }
        }
    }

    destroy(): void {
        clearInterval(this.cleanupInterval);
        this.store.clear();
    }

    // Debug helper method
    keys(): string[] {
        this.cleanup();
        return Array.from(this.store.keys());
    }

    // Clear all data
    clear(): void {
        this.store.clear();
    }
}

// Note: RedisKVStore is now exported from ./redisKvStore.ts for production use

// KV Store factory - Redis with memory fallback
export async function createKVStore(config: { redis?: { url?: string } }): Promise<KVStore> {
    if (config.redis?.url) {
        try {
            const { RedisKVStore } = await import('./redisKvStore');
            return new RedisKVStore({ url: config.redis.url });
        } catch (error) {
            console.warn('⚠️ Redis connection failed, falling back to memory store:', error);
            return new MemoryKVStore();
        }
    }

    console.log('📝 Using in-memory storage (set REDIS_URL for distributed mode)');
    return new MemoryKVStore();
}

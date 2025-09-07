/**
 * Aggregation Cache System
 * Memory and Redis-ready caching for aggregated data
 */

import type { AggregationResult } from './types.js';

interface CacheEntry {
    expiresAt: number;
    value: AggregationResult;
}

export interface AggregationCache {
    get(key: string): Promise<AggregationResult | null>;
    set(key: string, value: AggregationResult, ttlSeconds: number): Promise<void>;
    invalidate(tagOrKey: string): Promise<void>; // tag-aware later
    clear?(): Promise<void>;
}

/**
 * In-memory aggregation cache implementation
 * Fast for development and single-instance deployments
 */
export class MemoryAggregationCache implements AggregationCache {
    private cache = new Map<string, CacheEntry>();
    private tags = new Map<string, Set<string>>(); // tag -> keys mapping

    async get(key: string): Promise<AggregationResult | null> {
        const entry = this.cache.get(key);
        if (!entry) {
            return null;
        }

        if (Date.now() > entry.expiresAt) {
            this.cache.delete(key);
            this.removeFromTags(key);
            return null;
        }

        return entry.value;
    }

    async set(key: string, value: AggregationResult, ttlSeconds: number): Promise<void> {
        const expiresAt = Date.now() + (ttlSeconds * 1000);
        this.cache.set(key, { value, expiresAt });

        // Extract tags from sources for invalidation
        if (value.meta?.sources) {
            for (const source of value.meta.sources) {
                const tagKey = `source:${source}`;
                if (!this.tags.has(tagKey)) {
                    this.tags.set(tagKey, new Set());
                }
                this.tags.get(tagKey)!.add(key);
            }
        }
    }

    async invalidate(tagOrKey: string): Promise<void> {
        // If it's a direct key
        if (this.cache.has(tagOrKey)) {
            this.cache.delete(tagOrKey);
            this.removeFromTags(tagOrKey);
            return;
        }

        // If it's a tag pattern
        const keysToInvalidate = this.tags.get(tagOrKey);
        if (keysToInvalidate) {
            for (const key of keysToInvalidate) {
                this.cache.delete(key);
            }
            this.tags.delete(tagOrKey);
        }

        // Handle wildcard patterns like "agg:contacts:*"
        if (tagOrKey.includes('*')) {
            const pattern = tagOrKey.replace(/\*/g, '.*');
            const regex = new RegExp(`^${pattern}$`);

            for (const key of this.cache.keys()) {
                if (regex.test(key)) {
                    this.cache.delete(key);
                    this.removeFromTags(key);
                }
            }
        }
    }

    async clear(): Promise<void> {
        this.cache.clear();
        this.tags.clear();
    }

    private removeFromTags(key: string): void {
        for (const [tag, keys] of this.tags.entries()) {
            keys.delete(key);
            if (keys.size === 0) {
                this.tags.delete(tag);
            }
        }
    }

    /**
     * Get cache statistics for monitoring
     */
    getStats(): {
        size: number;
        tags: number;
        hitRate?: number;
    } {
        return {
            size: this.cache.size,
            tags: this.tags.size,
        };
    }
}

/**
 * Redis-backed aggregation cache implementation
 * Production-ready with JSON storage and tag-based invalidation
 */
export class RedisAggregationCache implements AggregationCache {
    constructor(private redisClient: any) { }

    async get(key: string): Promise<AggregationResult | null> {
        try {
            const data = await this.redisClient.get(key);
            if (!data) {
                return null;
            }

            const parsed = JSON.parse(data);

            // Check if expired (Redis TTL should handle this, but double-check)
            if (parsed.expiresAt && Date.now() > parsed.expiresAt) {
                await this.redisClient.del(key);
                return null;
            }

            return parsed.value;
        } catch (error) {
            console.error('Redis cache get failed:', error);
            return null;
        }
    }

    async set(key: string, value: AggregationResult, ttlSeconds: number): Promise<void> {
        try {
            const cacheEntry = {
                value,
                expiresAt: Date.now() + (ttlSeconds * 1000)
            };

            const serialized = JSON.stringify(cacheEntry);
            await this.redisClient.setex(key, ttlSeconds, serialized);

            // Add to tag sets for invalidation
            if (value.meta?.sources) {
                for (const source of value.meta.sources) {
                    const tagKey = `tag:source:${source}`;
                    await this.redisClient.sadd(tagKey, key);
                    await this.redisClient.expire(tagKey, ttlSeconds + 60); // Tag expires after cache
                }
            }
        } catch (error) {
            console.error('Redis cache set failed:', error);
            throw error;
        }
    }

    async invalidate(tagOrKey: string): Promise<void> {
        try {
            // If it's a direct key
            const deleted = await this.redisClient.del(tagOrKey);
            if (deleted > 0) {
                return;
            }

            // If it's a tag pattern
            if (tagOrKey.startsWith('tag:')) {
                const keys = await this.redisClient.smembers(tagOrKey);
                if (keys.length > 0) {
                    await this.redisClient.del(...keys);
                    await this.redisClient.del(tagOrKey); // Remove the tag set itself
                }
                return;
            }

            // Handle source-based invalidation
            if (tagOrKey.startsWith('source:')) {
                const tagKey = `tag:${tagOrKey}`;
                const keys = await this.redisClient.smembers(tagKey);
                if (keys.length > 0) {
                    await this.redisClient.del(...keys);
                    await this.redisClient.del(tagKey);
                }
                return;
            }

            // Handle wildcard patterns like "agg:contacts:*"
            if (tagOrKey.includes('*')) {
                const pattern = tagOrKey.replace(/\*/g, '*');
                const keys = await this.redisClient.keys(pattern);
                if (keys.length > 0) {
                    await this.redisClient.del(...keys);
                }
            }
        } catch (error) {
            console.error('Redis cache invalidate failed:', error);
            throw error;
        }
    }

    async clear(): Promise<void> {
        try {
            await this.redisClient.flushdb();
        } catch (error) {
            console.error('Redis cache clear failed:', error);
            throw error;
        }
    }
}

/**
 * Create appropriate cache instance based on configuration
 */
export function createAggregationCache(type: 'memory' | 'redis' = 'memory', redisClient?: any): AggregationCache {
    switch (type) {
        case 'memory':
            return new MemoryAggregationCache();
        case 'redis':
            if (!redisClient) {
                throw new Error('Redis client is required for Redis cache');
            }
            return new RedisAggregationCache(redisClient);
        default:
            throw new Error(`Unknown cache type: ${type}`);
    }
}

/**
 * Create Redis aggregation cache with Redis client
 */
export async function createRedisAggregationCache(): Promise<AggregationCache> {
    try {
        const { createClient } = await import('redis');
        const redisUrl = process.env['REDIS_URL'] || process.env['REDIS_CACHE_URL'] || 'redis://localhost:6379';

        const client = createClient({
            url: redisUrl,
            socket: {
                connectTimeout: 5000
            }
        });

        client.on('error', (err) => {
            console.error('Redis aggregation cache error:', err);
        });

        await client.connect();
        console.log('Redis aggregation cache connected');

        return new RedisAggregationCache(client);
    } catch (error) {
        console.error('Failed to create Redis aggregation cache:', error);
        console.log('Falling back to memory cache');
        return new MemoryAggregationCache();
    }
}

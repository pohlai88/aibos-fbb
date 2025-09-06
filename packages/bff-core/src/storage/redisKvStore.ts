/**
 * Production Redis KV Store Implementation
 * Provides distributed storage for resilience features
 */

import type { KVStore } from '@aibos/bff-types';

export interface RedisConfig {
    url: string;
    connectTimeout?: number;
    commandTimeout?: number;
    maxRetries?: number;
    keyPrefix?: string;
}

/**
 * Redis-based KV store for production use
 */
export class RedisKVStore implements KVStore {
    private client: any = null;
    private config: RedisConfig;
    private isConnected = false;

    constructor(config: RedisConfig) {
        this.config = {
            connectTimeout: 5000,
            commandTimeout: 3000,
            maxRetries: 3,
            keyPrefix: 'bff:',
            ...config
        };
    }

    /**
     * Initialize Redis connection
     */
    async connect(): Promise<void> {
        if (this.isConnected) return;

        try {
            // Dynamic import to handle optional Redis dependency
            const { createClient } = await import('redis');

            this.client = createClient({
                url: this.config.url,
                socket: {
                    connectTimeout: this.config.connectTimeout,
                    reconnectStrategy: (retries) => {
                        if (retries > this.config.maxRetries!) {
                            return new Error('Max retries exceeded');
                        }
                        return Math.min(retries * 100, 3000);
                    }
                }
            });

            this.client.on('error', (err: Error) => {
                console.error('Redis connection error:', err);
                this.isConnected = false;
            });

            this.client.on('connect', () => {
                console.log('Redis connected successfully');
                this.isConnected = true;
            });

            await this.client.connect();
        } catch (error) {
            console.error('Failed to initialize Redis:', error);
            throw new Error(`Redis initialization failed: ${error}`);
        }
    }

    /**
     * Disconnect from Redis
     */
    async disconnect(): Promise<void> {
        if (this.client && this.isConnected) {
            await this.client.quit();
            this.isConnected = false;
        }
    }

    /**
     * Add key prefix
     */
    private prefixKey(key: string): string {
        return `${this.config.keyPrefix}${key}`;
    }

    /**
     * Get value from Redis
     */
    async get<T = string>(key: string): Promise<T | null> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            const value = await this.client.get(this.prefixKey(key));
            if (value === null) return null;

            // Try to parse as JSON, fallback to string
            try {
                return JSON.parse(value);
            } catch {
                return value as T;
            }
        } catch (error) {
            console.error('Redis GET error:', error);
            return null;
        }
    }

    /**
     * Set value in Redis with optional TTL
     */
    async set<T = string>(key: string, value: T, ttlMs?: number): Promise<void> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            const serializedValue = typeof value === 'string' ? value : JSON.stringify(value);
            const prefixedKey = this.prefixKey(key);

            if (ttlMs && ttlMs > 0) {
                await this.client.setEx(prefixedKey, Math.ceil(ttlMs / 1000), serializedValue);
            } else {
                await this.client.set(prefixedKey, serializedValue);
            }
        } catch (error) {
            console.error('Redis SET error:', error);
            throw error;
        }
    }

    /**
     * Delete key from Redis (alias for delete)
     */
    async del(key: string): Promise<void> {
        return this.delete(key);
    }

    /**
     * Delete key from Redis
     */
    async delete(key: string): Promise<void> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            await this.client.del(this.prefixKey(key));
        } catch (error) {
            console.error('Redis DELETE error:', error);
            // Don't throw on delete errors
        }
    }

    /**
     * Clear all keys with prefix (use with caution)
     */
    async clear(): Promise<void> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            const keys = await this.client.keys(`${this.config.keyPrefix}*`);
            if (keys.length > 0) {
                await this.client.del(keys);
            }
        } catch (error) {
            console.error('Redis CLEAR error:', error);
        }
    }

    /**
     * Check if key exists
     */
    async exists(key: string): Promise<boolean> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            const result = await this.client.exists(this.prefixKey(key));
            return result === 1;
        } catch (error) {
            console.error('Redis EXISTS error:', error);
            return false;
        }
    }

    /**
     * Atomic increment operation
     */
    async increment(key: string, amount = 1): Promise<number> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            return await this.client.incrBy(this.prefixKey(key), amount);
        } catch (error) {
            console.error('Redis INCREMENT error:', error);
            throw error;
        }
    }

    /**
     * Set with TTL if not exists (atomic)
     */
    async setNX(key: string, value: string, ttlMs?: number): Promise<boolean> {
        if (!this.isConnected) {
            await this.connect();
        }

        try {
            const prefixedKey = this.prefixKey(key);

            if (ttlMs && ttlMs > 0) {
                const result = await this.client.set(prefixedKey, value, {
                    NX: true,
                    EX: Math.ceil(ttlMs / 1000)
                });
                return result === 'OK';
            } else {
                const result = await this.client.setNX(prefixedKey, value);
                return result === 1;
            }
        } catch (error) {
            console.error('Redis SETNX error:', error);
            return false;
        }
    }

    /**
     * Get connection status
     */
    isHealthy(): boolean {
        return this.isConnected && this.client?.isReady;
    }

    /**
     * Get Redis info for health checks
     */
    async getInfo(): Promise<{ connected: boolean; memory?: string; keyspace?: string }> {
        if (!this.isConnected) {
            return { connected: false };
        }

        try {
            const info = await this.client.info();
            return {
                connected: true,
                memory: info.match(/used_memory_human:([^\r\n]+)/)?.[1],
                keyspace: info.match(/db0:keys=(\d+)/)?.[1]
            };
        } catch (error) {
            return { connected: false };
        }
    }
}

/**
 * Create Redis KV store from environment configuration
 */
export function createRedisKVStore(redisUrl?: string): RedisKVStore {
    if (!redisUrl) {
        throw new Error('Redis URL is required for RedisKVStore');
    }

    const config: RedisConfig = {
        url: redisUrl,
        connectTimeout: parseInt(process.env['REDIS_CONNECT_TIMEOUT'] || '5000', 10),
        commandTimeout: parseInt(process.env['REDIS_COMMAND_TIMEOUT'] || '3000', 10),
        maxRetries: parseInt(process.env['REDIS_MAX_RETRIES'] || '3', 10),
        keyPrefix: process.env['REDIS_KEY_PREFIX'] || 'bff:'
    };

    return new RedisKVStore(config);
}
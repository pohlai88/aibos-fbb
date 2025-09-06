import type { KVStore } from '@aibos/bff-types';
import { now } from '../utils/monotonicTime.js';
import { logInfo, logWarn, logError } from '../observability/logger';
import { compress, decompress, supportsEncoding, type CompressedData } from './compress';

export interface CacheConfig {
    defaultTtl: number;
    maxKeyLength: number;
    compression: boolean;
}

export interface CacheEntry<T = unknown> {
    data: T;
    timestamp: number;
    ttl: number;
    etag?: string;
    lastModified?: string;
    compressed?: {
        data: string; // Base64 encoded compressed data
        encoding: 'br' | 'gzip' | 'identity';
        originalSize: number;
        compressedSize: number;
    };
}

export interface CacheOptions {
    ttl?: number;
    etag?: string;
    lastModified?: string;
    tags?: string[];
}

export class CacheManager {
    private kv: KVStore;
    private config: CacheConfig;

    constructor(kv: KVStore, config: CacheConfig) {
        this.kv = kv;
        this.config = config;
    }

    async get<T>(key: string): Promise<CacheEntry<T> | null> {
        try {
            const normalizedKey = this.normalizeKey(key);
            const cached = await this.kv.get(normalizedKey);

            if (!cached) {
                return null;
            }

            const entry: CacheEntry<T> = JSON.parse(cached);

            // Check if expired
            if (now() > entry.timestamp + (entry.ttl * 1000)) {
                await this.kv.del(normalizedKey);
                return null;
            }

            // Decompress if needed
            if (entry.compressed && entry.data === null) {
                try {
                    const compressedBuffer = Buffer.from(entry.compressed.data, 'base64');
                    const decompressed = decompress(compressedBuffer, entry.compressed.encoding);
                    entry.data = JSON.parse(decompressed.toString('utf8'));
                } catch (decompressionError) {
                    logError('Cache decompression failed', {
                        requestId: 'cache-manager',
                        operation: 'cache_decompress',
                        key: key.substring(0, 50),
                        error: decompressionError instanceof Error ? decompressionError.message : String(decompressionError)
                    });
                    return null;
                }
            }

            return entry;
        } catch (error) {
            logError('Cache get error', {
                requestId: 'cache-manager',
                operation: 'cache_get',
                key: key.substring(0, 50), // Truncate for logging
                error: error instanceof Error ? error.message : String(error)
            });
            return null;
        }
    }

    async set<T>(key: string, data: T, options: CacheOptions = {}): Promise<void> {
        try {
            const ttl = options.ttl || this.config.defaultTtl;
            const normalizedKey = this.normalizeKey(key);

            const entry: CacheEntry<T> = {
                data,
                timestamp: now(),
                ttl
            };

            if (options.etag !== undefined) {
                entry.etag = options.etag;
            }

            if (options.lastModified !== undefined) {
                entry.lastModified = options.lastModified;
            }

            // Add compression if enabled and data is suitable
            if (this.config.compression && typeof data === 'object') {
                try {
                    const serialized = JSON.stringify(data);
                    const compressed = compress(serialized);

                    if (compressed.encoding !== 'identity') {
                        entry.compressed = {
                            data: compressed.data.toString('base64'),
                            encoding: compressed.encoding,
                            originalSize: compressed.originalSize,
                            compressedSize: compressed.compressedSize
                        };

                        // Remove original data to save space, keep metadata
                        entry.data = null as any;
                    }
                } catch (compressionError) {
                    // Keep original data if compression fails
                    logWarn('Cache compression failed', {
                        requestId: 'cache-manager',
                        operation: 'cache_compress',
                        key: key.substring(0, 50),
                        error: compressionError instanceof Error ? compressionError.message : String(compressionError)
                    });
                }
            }

            await this.kv.set(normalizedKey, JSON.stringify(entry), ttl);

            // Store tags for cache invalidation
            if (options.tags) {
                for (const tag of options.tags) {
                    const tagKey = `tag:${tag}`;
                    const taggedKeys = await this.kv.get(tagKey);
                    const keys = taggedKeys ? JSON.parse(taggedKeys) : [];
                    keys.push(normalizedKey);
                    await this.kv.set(tagKey, JSON.stringify([...new Set(keys)]), ttl);
                }
            }

        } catch (error) {
            logError('Cache set error', {
                requestId: 'cache-manager',
                operation: 'cache_set',
                key: key.substring(0, 50),
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    async del(key: string): Promise<void> {
        try {
            const normalizedKey = this.normalizeKey(key);
            await this.kv.del(normalizedKey);
        } catch (error) {
            logError('Cache delete error', {
                requestId: 'cache-manager',
                operation: 'cache_del',
                key: key.substring(0, 50),
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    async invalidateByTag(tag: string): Promise<void> {
        try {
            const tagKey = `tag:${tag}`;
            const taggedKeys = await this.kv.get(tagKey);

            if (taggedKeys) {
                const keys: string[] = JSON.parse(taggedKeys);

                // Delete all tagged keys
                await Promise.all(keys.map(key => this.kv.del(key)));

                // Delete the tag itself
                await this.kv.del(tagKey);

                logInfo('Cache invalidated by tag', {
                    requestId: 'cache-manager',
                    operation: 'cache_invalidate_tag',
                    tag,
                    keysInvalidated: keys.length
                });
            }
        } catch (error) {
            logError('Cache tag invalidation error', {
                requestId: 'cache-manager',
                operation: 'cache_invalidate_tag',
                tag,
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    async clear(): Promise<void> {
        try {
            // This is a simplified clear - in production you'd want to be more selective
            logWarn('Cache clear requested', {
                requestId: 'cache-manager',
                operation: 'cache_clear'
            });

            // Note: This doesn't actually clear Redis, just logs the request
            // Implement based on your Redis setup
        } catch (error) {
            logError('Cache clear error', {
                requestId: 'cache-manager',
                operation: 'cache_clear',
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    private normalizeKey(key: string): string {
        // Remove or replace invalid characters
        let normalized = key.replace(/[^a-zA-Z0-9:._-]/g, '_');

        // Truncate if too long
        if (normalized.length > this.config.maxKeyLength) {
            const hash = this.simpleHash(normalized);
            normalized = normalized.substring(0, this.config.maxKeyLength - 10) + '_' + hash;
        }

        return `bff:${normalized}`;
    }

    private simpleHash(str: string): string {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return Math.abs(hash).toString(36);
    }

    // ETags and conditional requests
    generateETag(data: unknown): string {
        const content = JSON.stringify(data);
        const hash = this.simpleHash(content);
        return `"${hash}"`;
    }

    checkConditionalRequest(request: Request, entry: CacheEntry): Response | null {
        const ifNoneMatch = request.headers.get('If-None-Match');
        const ifModifiedSince = request.headers.get('If-Modified-Since');

        // Check ETag
        if (ifNoneMatch && entry.etag && ifNoneMatch === entry.etag) {
            const headers: Record<string, string> = {
                'ETag': entry.etag,
                'Cache-Control': 'public, max-age=300',
                'X-Cache': 'HIT'
            };

            // Add compression headers if available
            if (entry.compressed && entry.compressed.encoding !== 'identity') {
                const acceptEncoding = request.headers.get('Accept-Encoding');
                if (supportsEncoding(acceptEncoding, entry.compressed.encoding)) {
                    headers['Content-Encoding'] = entry.compressed.encoding;
                }
            }

            return new Response(null, {
                status: 304,
                headers
            });
        }

        // Check Last-Modified
        if (ifModifiedSince && entry.lastModified) {
            const ifModifiedSinceDate = new Date(ifModifiedSince);
            const lastModifiedDate = new Date(entry.lastModified);

            if (ifModifiedSinceDate >= lastModifiedDate) {
                const headers: Record<string, string> = {
                    'Last-Modified': entry.lastModified,
                    'Cache-Control': 'public, max-age=300',
                    'X-Cache': 'HIT'
                };

                // Add compression headers if available
                if (entry.compressed && entry.compressed.encoding !== 'identity') {
                    const acceptEncoding = request.headers.get('Accept-Encoding');
                    if (supportsEncoding(acceptEncoding, entry.compressed.encoding)) {
                        headers['Content-Encoding'] = entry.compressed.encoding;
                    }
                }

                return new Response(null, {
                    status: 304,
                    headers
                });
            }
        }

        return null;
    }

    // Helper method to serve compressed content
    serveCompressed(request: Request, entry: CacheEntry): { data: any; headers: Record<string, string> } {
        const headers: Record<string, string> = {
            'X-Cache': 'HIT'
        };

        if (entry.etag) {
            headers['ETag'] = entry.etag;
        }

        if (entry.lastModified) {
            headers['Last-Modified'] = entry.lastModified;
        }

        // Check if client supports compression and we have compressed data
        if (entry.compressed && entry.compressed.encoding !== 'identity') {
            const acceptEncoding = request.headers.get('Accept-Encoding');

            if (supportsEncoding(acceptEncoding, entry.compressed.encoding)) {
                // Serve compressed data directly
                headers['Content-Encoding'] = entry.compressed.encoding;
                headers['Content-Length'] = entry.compressed.compressedSize.toString();

                return {
                    data: Buffer.from(entry.compressed.data, 'base64'),
                    headers
                };
            }
        }

        // Serve uncompressed data
        return {
            data: entry.data,
            headers
        };
    }
}

export const DEFAULT_CACHE_CONFIG: CacheConfig = {
    defaultTtl: 300, // 5 minutes
    maxKeyLength: 200,
    compression: true // Enable compression by default
};

import type { KVStore } from '@aibos/bff-types';
import { now } from '../utils/monotonicTime.js';

export interface RateLimitConfig {
    capacity: number;
    refillRate: number; // tokens per second
    keyGenerator: (req: Request) => string;
}

export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetTime: number;
    retryAfter?: number;
}

export class TokenBucketRateLimiter {
    constructor(
        private config: RateLimitConfig,
        private kv: KVStore
    ) { }

    async checkLimit(request: Request): Promise<RateLimitResult> {
        const key = this.config.keyGenerator(request);
        const bucketKey = `rate_limit:${key}`;

        try {
            const currentTime = now();
            const bucket = await this.getBucket(bucketKey, currentTime);

            if (bucket.tokens >= 1) {
                // Allow request and consume token
                bucket.tokens -= 1;
                bucket.lastRefill = currentTime;
                await this.saveBucket(bucketKey, bucket);

                return {
                    allowed: true,
                    limit: this.config.capacity,
                    remaining: Math.floor(bucket.tokens),
                    resetTime: currentTime + (1000 / this.config.refillRate) * (this.config.capacity - bucket.tokens)
                };
            } else {
                // Rate limit exceeded
                const retryAfter = Math.ceil((1000 / this.config.refillRate) * (1 - bucket.tokens));

                return {
                    allowed: false,
                    limit: this.config.capacity,
                    remaining: 0,
                    resetTime: currentTime + retryAfter,
                    retryAfter: Math.ceil(retryAfter / 1000)
                };
            }
        } catch (error) {
            // Fallback to allowing request if KV store fails
            console.warn('Rate limiter KV failure, allowing request:', error);
            return {
                allowed: true,
                limit: this.config.capacity,
                remaining: this.config.capacity - 1,
                resetTime: now() + 60000
            };
        }
    }

    private async getBucket(key: string, now: number) {
        const stored = await this.kv.get(key);

        if (stored) {
            const bucket = JSON.parse(stored);
            // Refill tokens based on time elapsed
            const timeDelta = (now - bucket.lastRefill) / 1000;
            const tokensToAdd = timeDelta * this.config.refillRate;
            bucket.tokens = Math.min(this.config.capacity, bucket.tokens + tokensToAdd);
            bucket.lastRefill = now;
            return bucket;
        } else {
            // New bucket
            return {
                tokens: this.config.capacity,
                lastRefill: now
            };
        }
    }

    private async saveBucket(key: string, bucket: any) {
        await this.kv.set(key, JSON.stringify(bucket), 3600); // 1 hour TTL
    }
}

import { describe, it, expect, beforeEach, afterEach, vi, beforeAll, afterAll } from 'vitest';
vi.mock('../utils/monotonicTime.js', () => ({ now: () => Date.now() }));
import { TokenBucketRateLimiter, RateLimitExceededError } from '../resilience/rateLimiter';
import { MemoryKVStore, createKVStore } from '../storage/kvStore';
import type { RateLimitConfig } from '@aibos/bff-types';

describe('TokenBucketRateLimiter', () => {
    let kv: MemoryKVStore;
    let rateLimiter: TokenBucketRateLimiter;
    let config: RateLimitConfig;

    beforeAll(() => {
        vi.useFakeTimers();
        const start = new Date('2025-01-01T00:00:00Z');
        vi.setSystemTime(start);
        const t0 = Date.now();
        vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - t0);
    });

    afterAll(() => {
        vi.useRealTimers();
    });

    beforeEach(() => {
        kv = new MemoryKVStore();
        config = {
            capacity: 5,
            refillRate: 1, // 1 token per second
            keyGenerator: (req) => req.headers.get('x-user-id') || 'anonymous'
        };
        rateLimiter = new TokenBucketRateLimiter(kv, config);
    });

    afterEach(() => {
        kv.destroy();
    });

    describe('checkLimit', () => {
        it('should allow requests within capacity', async () => {
            const request = new Request('http://example.com', {
                headers: { 'x-user-id': 'test-user' }
            });

            // First 5 requests should be allowed
            for (let i = 0; i < 5; i++) {
                const result = await rateLimiter.checkLimit(request);
                expect(result.allowed).toBe(true);
                expect(result.remaining).toBe(4 - i);
            }
        });

        it('should reject requests exceeding capacity', async () => {
            const request = new Request('http://example.com', {
                headers: { 'x-user-id': 'test-user' }
            });

            // Use up all tokens
            for (let i = 0; i < 5; i++) {
                await rateLimiter.checkLimit(request);
            }

            // Next request should be rejected
            const result = await rateLimiter.checkLimit(request);
            expect(result.allowed).toBe(false);
            expect(result.remaining).toBe(0);
            expect(result.retryAfter).toBeGreaterThan(0);
        });

        it('should use different buckets for different keys', async () => {
            const request1 = new Request('http://example.com', {
                headers: { 'x-user-id': 'user-1' }
            });
            const request2 = new Request('http://example.com', {
                headers: { 'x-user-id': 'user-2' }
            });

            // Use up tokens for user-1
            for (let i = 0; i < 5; i++) {
                await rateLimiter.checkLimit(request1);
            }

            // user-1 should be rate limited
            const result1 = await rateLimiter.checkLimit(request1);
            expect(result1.allowed).toBe(false);

            // user-2 should still be allowed
            const result2 = await rateLimiter.checkLimit(request2);
            expect(result2.allowed).toBe(true);
        });

        it('should refill tokens over time', async () => {
            const request = new Request('http://example.com', {
                headers: { 'x-user-id': 'test-user' }
            });

            // Use up all tokens
            for (let i = 0; i < 5; i++) {
                await rateLimiter.checkLimit(request);
            }

            // Should be rate limited
            const blocked = await rateLimiter.checkLimit(request);
            expect(blocked.allowed).toBe(false);

            // Advance time by 2 seconds to allow refill
            vi.advanceTimersByTime(2000);

            // Should now allow requests again
            const allowed = await rateLimiter.checkLimit(request);
            expect(allowed.allowed).toBe(true);
            expect(allowed.remaining).toBe(1); // 2 tokens refilled, 1 used
        });

        it('should handle anonymous requests', async () => {
            const request = new Request('http://example.com'); // No user ID header

            const result = await rateLimiter.checkLimit(request);
            expect(result.allowed).toBe(true);
            expect(result.remaining).toBe(4);
        });
    });

    describe('createKVStore factory', () => {
        it('should create appropriate store based on config', async () => {
            const memoryStore = await createKVStore({ redis: {} });
            expect(memoryStore).toBeInstanceOf(MemoryKVStore);

            // Test basic functionality
            await memoryStore.set('factory-test', 'works');
            const result = await memoryStore.get('factory-test');
            expect(result).toBe('works');
        });
    });
});

import { describe, it, expect, beforeEach, afterEach, vi, beforeAll, afterAll } from 'vitest';
vi.mock('../utils/monotonicTime.js', () => ({ now: () => Date.now() }));
import { TokenBucketRateLimiter } from '../resilience/rateLimiter';
import { MemoryKVStore } from '../storage/kvStore';
import type { KVStore } from '@aibos/bff-types';

describe('Rate Limiter - Token Bucket Implementation', () => {
  let kv: KVStore;
  let rateLimiter: TokenBucketRateLimiter;

  beforeAll(() => {
    vi.useFakeTimers();
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    kv = new MemoryKVStore();
    rateLimiter = new TokenBucketRateLimiter(kv, {
      capacity: 5,
      refillRate: 1,
      keyGenerator: (req) => 'test-user'
    });
  });

  afterEach(() => {
    (kv as MemoryKVStore).destroy();
  });

  describe('Token Bucket Behavior', () => {
    it('should allow requests within capacity', async () => {
      const mockRequest = new Request('http://test.com/api');

      // Should allow 5 requests (full capacity)
      for (let i = 0; i < 5; i++) {
        const result = await rateLimiter.checkLimit(mockRequest);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(5 - (i + 1));
        expect(result.limit).toBe(5);
      }
    });

    it('should block requests when capacity exceeded', async () => {
      const mockRequest = new Request('http://test.com/api');

      // Exhaust capacity
      for (let i = 0; i < 5; i++) {
        await rateLimiter.checkLimit(mockRequest);
      }

      // Next request should be blocked
      const result = await rateLimiter.checkLimit(mockRequest);
      expect(result.allowed).toBe(false);
      expect(result.remaining).toBe(0);
      expect(result.retryAfter).toBeGreaterThan(0);
    });

    it('should provide correct rate limit headers', async () => {
      const mockRequest = new Request('http://test.com/api');

      const result = await rateLimiter.checkLimit(mockRequest);

      expect(result.limit).toBe(5);
      expect(result.remaining).toBeLessThanOrEqual(5);
      expect(result.resetTime).toBeGreaterThanOrEqual(Date.now());
    });

    it('should handle different keys for different users', async () => {
      const user1Limiter = new TokenBucketRateLimiter(kv, {
        capacity: 2,
        refillRate: 1,
        keyGenerator: (req) => 'user1'
      });

      const user2Limiter = new TokenBucketRateLimiter(kv, {
        capacity: 2,
        refillRate: 1,
        keyGenerator: (req) => 'user2'
      });

      const mockRequest = new Request('http://test.com/api');

      // User1 exhausts capacity
      await user1Limiter.checkLimit(mockRequest);
      await user1Limiter.checkLimit(mockRequest);
      const user1Blocked = await user1Limiter.checkLimit(mockRequest);
      expect(user1Blocked.allowed).toBe(false);

      // User2 should still have capacity
      const user2Result = await user2Limiter.checkLimit(mockRequest);
      expect(user2Result.allowed).toBe(true);
    });
  });

  describe('Token Refill Behavior', () => {
    it('should refill tokens over time', async () => {
      const shortWindowLimiter = new TokenBucketRateLimiter(kv, {
        capacity: 2,
        refillRate: 2, // 2 tokens per second
        keyGenerator: (req) => 'refill-test'
      });

      const mockRequest = new Request('http://test.com/api');

      // Exhaust capacity
      await shortWindowLimiter.checkLimit(mockRequest);
      await shortWindowLimiter.checkLimit(mockRequest);

      // Should be blocked
      const blocked = await shortWindowLimiter.checkLimit(mockRequest);
      expect(blocked.allowed).toBe(false);

      // Advance time by 1 second to allow refill
      vi.advanceTimersByTime(1000);

      // Should now allow requests again
      const allowed = await shortWindowLimiter.checkLimit(mockRequest);
      expect(allowed.allowed).toBe(true);
    });
  });

  describe('Error Handling', () => {
    it('should handle KV store failures by throwing', async () => {
      const brokenKV = new MemoryKVStore();
      // Override get to fail
      vi.spyOn(brokenKV, 'get').mockRejectedValue(new Error('KV failure'));

      const faultTolerantLimiter = new TokenBucketRateLimiter(brokenKV, {
        capacity: 5,
        refillRate: 1,
        keyGenerator: (req) => 'fault-test'
      });

      const mockRequest = new Request('http://test.com/api');

      // Should throw when KV fails (this is the actual behavior)
      await expect(faultTolerantLimiter.checkLimit(mockRequest)).rejects.toThrow('KV failure');
    });
  });

  describe('Window Reset Behavior', () => {
    it('should reset window and allow requests after window expires', async () => {
      const shortWindowLimiter = new TokenBucketRateLimiter(kv, {
        capacity: 1,
        refillRate: 1,
        keyGenerator: (req) => 'window-test'
      });

      const mockRequest = new Request('http://test.com/api');

      // Use up capacity
      await shortWindowLimiter.checkLimit(mockRequest);

      const blocked = await shortWindowLimiter.checkLimit(mockRequest);
      expect(blocked.allowed).toBe(false);

      // Wait for refill
      vi.advanceTimersByTime(1000);

      const allowed = await shortWindowLimiter.checkLimit(mockRequest);
      expect(allowed.allowed).toBe(true);
    });
  });
});
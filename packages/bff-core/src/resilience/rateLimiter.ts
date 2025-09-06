// packages/bff-core/src/resilience/rateLimiter.ts
import { now } from "../utils/monotonicTime.js";
export type RequestLike = {
    headers?: Headers | Record<string, string>;
    ip?: string;
};

export type RateLimiterOpts = {
    capacity: number;           // tokens per window
    refillRate: number;         // tokens per second
    windowMs?: number;          // default 60_000
    keyGenerator?: (req: RequestLike) => string;
    now?: () => number;
    storage?: RateLimitStore;
};

export type RateLimitState = {
    tokens: number;
    updatedAt: number; // ms epoch
};

export interface RateLimitStore {
    get(key: string): Promise<RateLimitState | undefined> | RateLimitState | undefined;
    set(key: string, state: RateLimitState): Promise<void> | void;
}

class MemoryStore implements RateLimitStore {
    private map = new Map<string, RateLimitState>();
    get(key: string) { return this.map.get(key); }
    set(key: string, state: RateLimitState) { this.map.set(key, state); }
}

// Safe header accessor (works for Headers and plain objects)
function getHeader(
    headers: Headers | Record<string, string> | undefined,
    name: string
): string | undefined {
    if (!headers) return undefined;
    if (typeof (headers as any).get === 'function') {
        const v = (headers as any).get(name) as string | null;
        return v == null ? undefined : v;
    }
    const rec = headers as Record<string, string>;
    const key = Object.keys(rec).find(k => k.toLowerCase() === name.toLowerCase());
    return key ? rec[key] : undefined;
}

function getDefaultKeyGenerator() {
    return (req: RequestLike) => {
        const xfwd = getHeader(req.headers, 'x-forwarded-for');
        const ip = (xfwd ? xfwd.split(',')[0]?.trim() : '') || req.ip || 'anon';
        return `ip:${ip}`;
    };
}

export function createRateLimiter(opts: RateLimiterOpts) {
    const windowMs = opts.windowMs ?? 60_000;
    const nowFn = opts.now ?? now; // Use monotonic time by default
    const store: RateLimitStore = opts.storage ?? new MemoryStore();
    const keyGen = opts.keyGenerator ?? getDefaultKeyGenerator(); // ✅ never undefined

    const capacity = Math.max(1, opts.capacity);
    const refillPerMs = Math.max(0, opts.refillRate) / 1000;

    return {
        /**
         * Consume 1 token for the derived key. Returns ok=false with headers when limited.
         */
        async check(req: RequestLike): Promise<{
            ok: boolean;
            headers: Record<string, string>;
            retryAfterMs?: number;
        }> {
            const key = keyGen(req); // ✅ no TS2532

            const nowMs = nowFn();
            const prior = (await store.get(key)) ?? { tokens: capacity, updatedAt: nowMs };

            // Refill based on elapsed time
            const elapsed = Math.max(0, nowMs - prior.updatedAt);
            const refill = elapsed * refillPerMs;
            let tokens = Math.min(capacity, prior.tokens + refill);

            if (tokens >= 1) {
                tokens -= 1;
                await store.set(key, { tokens, updatedAt: nowMs });
                return {
                    ok: true,
                    headers: {
                        'x-ratelimit-limit': String(capacity),
                        'x-ratelimit-remaining': String(Math.floor(tokens)),
                        'x-ratelimit-reset': String(Math.ceil(windowMs / 1000)),
                    },
                };
            }

            // Limited path
            const deficit = 1 - tokens;
            const msToNext = refillPerMs > 0 ? Math.ceil(deficit / refillPerMs) : windowMs;
            await store.set(key, { tokens, updatedAt: nowMs });
            return {
                ok: false,
                retryAfterMs: msToNext,
                headers: {
                    'retry-after': String(Math.ceil(msToNext / 1000)),
                    'x-ratelimit-limit': String(capacity),
                    'x-ratelimit-remaining': '0',
                    'x-ratelimit-reset': String(Math.ceil(msToNext / 1000)),
                },
            };
        },
    };
}

// Legacy class for backward compatibility
export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetTime: number;
    retryAfter?: number;
}

export class RateLimitExceededError extends Error {
    constructor(message: string, public retryAfter: number) {
        super(message);
        this.name = 'RateLimitExceededError';
    }
}

export class TokenBucketRateLimiter {
    private limiter: ReturnType<typeof createRateLimiter>;

    constructor(
        private kv: any,
        config: any
    ) {
        // Convert legacy config to new format
        this.limiter = createRateLimiter({
            capacity: config.capacity || 100,
            refillRate: config.refillRate || 1,
            windowMs: config.windowMs || 60000,
            keyGenerator: config.keyGenerator,
            storage: {
                get: (key: string) => kv.get(key).then((v: string | null) =>
                    v ? JSON.parse(v) : undefined
                ),
                set: (key: string, state: RateLimitState) =>
                    kv.set(key, JSON.stringify(state), 3600)
            }
        });
    }

    async checkLimit(request: Request): Promise<RateLimitResult> {
        const result = await this.limiter.check(request);

        const response: RateLimitResult = {
            allowed: result.ok,
            limit: parseInt(result.headers['x-ratelimit-limit'] || '100'),
            remaining: parseInt(result.headers['x-ratelimit-remaining'] || '0'),
            resetTime: now() + (result.retryAfterMs || 0)
        };

        // Only add retryAfter if it exists (fixes exactOptionalPropertyTypes)
        if (result.retryAfterMs) {
            response.retryAfter = Math.ceil(result.retryAfterMs / 1000);
        }

        return response;
    }
}
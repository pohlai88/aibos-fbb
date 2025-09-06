import { performance } from 'node:perf_hooks';

export interface IdempotencyStore {
    /** Returns true if key is already present and not expired. */
    has(key: string): boolean | Promise<boolean>;
    /** Puts key with TTL (ms). */
    put(key: string, ttlMs: number): void | Promise<void>;
    /** Optional: clear all (useful in tests). */
    clear?(): void | Promise<void>;
    /** Optional atomic reserve (preferred when available) */
    reserve?(key: string, ttlMs: number): Promise<'reserved' | 'exists'>;
}

export function createInMemoryIdempotencyStore(): IdempotencyStore {
    const map = new Map<string, number>(); // key -> expiresAt (monotonic epoch ms)
    const nowMs = () => Math.round(performance.timeOrigin + performance.now());
    const sweep = () => {
        const n = nowMs();
        for (const [k, exp] of map) if (exp <= n) map.delete(k);
    };
    return {
        has(key) { sweep(); return map.has(key); },
        put(key, ttlMs) { sweep(); map.set(key, nowMs() + Math.max(1, ttlMs | 0)); },
        clear() { map.clear(); }
    };
}

export function withIdempotencyKey(
    store: IdempotencyStore,
    opts?: { header?: string; ttlSec?: number }
): (handler: (req: Request) => Promise<Response>) => (req: Request) => Promise<Response> {
    const headerName = (opts?.header ?? 'Idempotency-Key').toLowerCase();
    const ttlSec = opts?.ttlSec ?? 600; // 10 minutes default
    return (handler: (req: Request) => Promise<Response>) => {
        return async (req: Request) => {
            const key = req.headers.get(headerName) ?? req.headers.get('Idempotency-Key') ?? req.headers.get('idempotency-key');
            if (!key || key.trim().length < 8) {
                return new Response(JSON.stringify({ error: 'missing_idempotency_key' }), {
                    status: 400,
                    headers: { 'Content-Type': 'application/json', 'Idempotency-Key-Required': 'true' },
                });
            }
            // Prefer atomic reserve if available (e.g., Redis)
            if ('reserve' in store && typeof (store as any).reserve === 'function') {
                const outcome = await (store as Required<IdempotencyStore>).reserve!(key, ttlSec * 1000);
                if (outcome === 'exists') {
                    return new Response(JSON.stringify({ error: 'idempotent_retry' }), {
                        status: 409,
                        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
                    });
                }
            } else {
                if (await store.has(key)) {
                    return new Response(JSON.stringify({ error: 'idempotent_retry' }), {
                        status: 409,
                        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
                    });
                }
                await store.put(key, ttlSec * 1000);
            }
            const res = await handler(req);
            // Echo the key to aid client caching/retry handling
            const headers = new Headers(res.headers);
            headers.set('Idempotency-Key', key);
            return new Response(res.body, { status: res.status, headers });
        };
    };
}



// Define IdempotencyStore interface locally to avoid dependency issues
interface IdempotencyStore {
    has(key: string): boolean | Promise<boolean>;
    put(key: string, ttlMs: number): void | Promise<void>;
    clear?(): void | Promise<void>;
    reserve?(key: string, ttlMs: number): Promise<'reserved' | 'exists'>;
}

/**
 * Test helper for managing idempotency stores in tests
 * Provides clean separation from API route implementations
 */
export class TestIdempotencyHelper {
    private static stores = new Map<string, IdempotencyStore>();

    /**
     * Register an idempotency store for testing
     */
    static registerStore(name: string, store: IdempotencyStore): void {
        this.stores.set(name, store);
    }

    /**
     * Reset a specific store by name
     */
    static async resetStore(name: string): Promise<void> {
        const store = this.stores.get(name);
        if (store?.clear) {
            await store.clear();
        }
    }

    /**
     * Reset all registered stores
     */
    static async resetAllStores(): Promise<void> {
        for (const [name, store] of this.stores) {
            if (store?.clear) {
                await store.clear();
            }
        }
    }

    /**
     * Create a mock store for testing
     */
    static createMockStore(): IdempotencyStore {
        const storage = new Map<string, number>();
        const now = () => Date.now();

        return {
            async has(key: string): Promise<boolean> {
                const expiry = storage.get(key);
                if (!expiry) return false;
                if (expiry <= now()) {
                    storage.delete(key);
                    return false;
                }
                return true;
            },
            async put(key: string, ttlMs: number): Promise<void> {
                storage.set(key, now() + ttlMs);
            },
            async clear(): Promise<void> {
                storage.clear();
            },
            async reserve(key: string, ttlMs: number): Promise<'reserved' | 'exists'> {
                if (await this.has(key)) {
                    return 'exists';
                }
                await this.put(key, ttlMs);
                return 'reserved';
            }
        };
    }

    /**
     * Get store statistics for testing
     */
    static getStoreStats(name: string): { registered: boolean; hasStore: boolean } {
        return {
            registered: this.stores.has(name),
            hasStore: this.stores.get(name) !== undefined
        };
    }
}

/**
 * Test utility for creating consistent test requests with idempotency keys
 */
export class TestRequestBuilder {
    private headers: Record<string, string> = {};
    private body: any = {};
    private method = 'POST';
    private baseUrl: string;
    private path = '/api/test';

    constructor(baseUrl: string = 'http://localhost') {
        this.baseUrl = baseUrl;
    }

    post(path: string): this {
        this.method = 'POST';
        this.path = path;
        return this;
    }

    get(path: string): this {
        this.method = 'GET';
        this.path = path;
        return this;
    }

    json(body: any): this {
        this.body = body;
        this.headers['Content-Type'] = 'application/json';
        return this;
    }

    withIdempotency(key?: string): this {
        const idempotencyKey = key || `test-key-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        this.headers['Idempotency-Key'] = idempotencyKey;
        return this;
    }

    withIdempotencyKey(key: string): this {
        this.headers['Idempotency-Key'] = key;
        return this;
    }

    withMethod(method: string): this {
        this.method = method;
        return this;
    }

    withUrl(url: string): this {
        this.path = url;
        return this;
    }

    withBody(body: any): this {
        this.body = body;
        return this;
    }

    withHeaders(headers: Record<string, string>): this {
        this.headers = { ...this.headers, ...headers };
        return this;
    }

    build(): Request {
        const url = this.path.startsWith('http') ? this.path : `${this.baseUrl}${this.path}`;
        return new Request(url, {
            method: this.method,
            headers: this.headers,
            body: this.method !== 'GET' && this.body ? JSON.stringify(this.body) : undefined
        });
    }

    reset(): this {
        this.headers = {};
        this.body = {};
        this.method = 'POST';
        this.path = '/api/test';
        return this;
    }

    /**
     * Build multiple requests with sequential idempotency keys
     */
    buildSequential(count: number, baseKey = 'test-key'): Request[] {
        return Array.from({ length: count }, (_, i) =>
            this.withIdempotencyKey(`${baseKey}-${i}`).build()
        );
    }
}

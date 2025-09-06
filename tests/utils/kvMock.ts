/**
 * Minimal KV compat mock. Extend if tests need TTL, etc.
 */
export function createKVMock() {
    const map = new Map<string, string>();
    return {
        async get(key: string) { return map.has(key) ? map.get(key)! : null; },
        async put(key: string, val: string) { map.set(key, val); },
        async delete(key: string) { map.delete(key); },
        clear() { map.clear(); }
    };
}
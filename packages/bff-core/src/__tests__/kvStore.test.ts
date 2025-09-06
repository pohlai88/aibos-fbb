import { describe, it, expect, beforeEach, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { MemoryKVStore, createKVStore } from '../storage/kvStore';

describe('KV Store', () => {
    beforeAll(() => {
        vi.useFakeTimers();
    });

    afterAll(() => {
        vi.useRealTimers();
    });

    describe('MemoryKVStore', () => {
        let store: MemoryKVStore;

        beforeEach(() => {
            store = new MemoryKVStore();
        });

        afterEach(() => {
            store.destroy();
        });

        it('should store and retrieve values', async () => {
            await store.set('key1', 'value1');
            const value = await store.get('key1');
            expect(value).toBe('value1');
        });

        it('should handle non-existent keys', async () => {
            const value = await store.get('nonexistent');
            expect(value).toBeNull();
        });

        it('should delete keys', async () => {
            await store.set('key1', 'value1');
            await store.del('key1');
            const value = await store.get('key1');
            expect(value).toBeNull();
        });

        it('should handle TTL expiration', async () => {
            await store.set('expiring', 'value', 1); // 1 second TTL

            // Should exist immediately
            expect(await store.get('expiring')).toBe('value');

            // Advance time by 1.1 seconds
            vi.advanceTimersByTime(1100);

            // Should be expired
            expect(await store.get('expiring')).toBeNull();
        });

        it('should increment numeric values', async () => {
            await store.set('counter', '5');
            const result = await store.increment('counter'); // increment by 1
            expect(result).toBe(6);
            expect(await store.get('counter')).toBe('6');
        });

        it('should increment non-existent keys from 0', async () => {
            const result = await store.increment('new_counter');
            expect(result).toBe(1);
            expect(await store.get('new_counter')).toBe('1');
        });

        it('should handle complex objects', async () => {
            const obj = { name: 'test', count: 42, nested: { value: true } };
            await store.set('object', JSON.stringify(obj));
            const retrieved = await store.get('object');
            expect(JSON.parse(retrieved as string)).toEqual(obj);
        });
    });

    describe('createKVStore factory', () => {
        it('should create memory store when Redis config is empty', async () => {
            const store = await createKVStore({ redis: {} });
            expect(store).toBeInstanceOf(MemoryKVStore);
        });

        it('should create memory store when no Redis URL provided', async () => {
            const store = await createKVStore({ redis: { url: '' } });
            expect(store).toBeInstanceOf(MemoryKVStore);
        });
    });
});
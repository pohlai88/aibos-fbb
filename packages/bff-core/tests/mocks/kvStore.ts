import { vi } from 'vitest';
import type { KVStore } from '@aibos/bff-types';

export const createMockKVStore = (): KVStore => ({
  get: vi.fn().mockResolvedValue(undefined),
  set: vi.fn().mockResolvedValue(undefined),
  del: vi.fn().mockResolvedValue(undefined),
  increment: vi.fn().mockResolvedValue(1),
});

// For tests that need specific return values
export const createMockKVStoreWithData = (data: Record<string, any> = {}): KVStore => ({
  get: vi.fn().mockImplementation((key: string) => Promise.resolve(data[key])),
  set: vi.fn().mockImplementation((key: string, value: any) => {
    data[key] = value;
    return Promise.resolve(undefined);
  }),
  del: vi.fn().mockImplementation((key: string) => {
    delete data[key];
    return Promise.resolve(undefined);
  }),
  increment: vi.fn().mockImplementation((key: string) => {
    const current = data[key] || 0;
    data[key] = current + 1;
    return Promise.resolve(data[key]);
  }),
});

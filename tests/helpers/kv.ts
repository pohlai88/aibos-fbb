// tests/helpers/kv.ts
import { MemoryKVStore } from '../../packages/bff-core/src/storage/kvStore';

// Factory so each test gets an isolated store
export const createKV = () => new MemoryKVStore();

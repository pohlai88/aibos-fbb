/**
 * Storage Module Barrel Export
 * Single source of truth for all storage implementations
 */

// Export types from bff-types
export type { KVStore } from '@aibos/bff-types';

// Export the memory fallback store
export { MemoryKVStore } from './kvStore';

// Export the production Redis store with config
export { RedisKVStore, type RedisConfig } from './redisKvStore';

// Export the factory function for backward compatibility
export { createKVStore } from './kvStore';

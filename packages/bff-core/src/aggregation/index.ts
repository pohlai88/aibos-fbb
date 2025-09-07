/**
 * Data Aggregation Module Exports
 * Main entry point for the data aggregation system
 */

// Core types
export type {
    SourceKey,
    AggregationOptions,
    AggregationResult,
    AggregationMeta,
    BusinessSummary,
    AggregationMetadata
} from './types.js';

// Cache system
export type { AggregationCache } from './cache.js';
export {
    MemoryAggregationCache,
    RedisAggregationCache,
    createAggregationCache
} from './cache.js';

// Registry and adapter management
export {
    getAdapters,
    getAvailableAdapterKeys,
    isAdapterAvailable,
    getAdapterConfig,
    validateAdapterKeys
} from './registry.js';

// Transformation utilities
export {
    pickFields,
    sanitizeRow,
    toFormat,
    normalizeFieldNames,
    deduplicateRows,
    normalizePhoneNumber,
    normalizeEmail,
    addComputedFields,
    cleanAndTransform
} from './transform.js';

// Business rules engine
export {
    applyRules,
    getAvailableRules,
    registerRule,
    hasRule,
    validateRules,
    RulePipeline,
    CommonPipelines
} from './rules.js';

// Main service
export {
    DataAggregationService,
    getDataAggregationService
} from './DataAggregationService.js';

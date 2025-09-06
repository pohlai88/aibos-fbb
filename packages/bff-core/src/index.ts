// Main exports for bff-core package
export * from './contracts/envelope';
export * from './security/allowlists';
export * from './storage'; // Single source of truth for storage
export * from './integrations/erpClient';
export * from './utils/requestId';
export * from './utils/http';
export * from './utils/etag';

// Export observability modules
export * from './observability/logger';
export * from './observability/metrics';
export * from './health/registry';

// Export resilience modules (avoiding duplicates)
export * from './resilience/circuitBreaker';
export * from './resilience/rateLimiter';
export * from './resilience/factory';

// Export new modules
export * from './modules/rate-limit-middleware';

// Export handlers with renamed types to avoid conflicts
export { ResourceHandler } from './handlers/resourceHandler';
export { HealthHandler } from './handlers/healthHandler';
export { MethodHandler } from './handlers/methodHandler';
export { UploadHandler } from './handlers/uploadHandler';
export type { ResourceRequestContext } from './handlers/resourceHandler';
export type { HealthRequestContext } from './handlers/healthHandler';
export type { MethodRequestContext } from './handlers/methodHandler';
export type { UploadRequestContext } from './handlers/uploadHandler';

// Export OpenAPI functionality
export { createOpenAPIHandler } from './openapi/handler';
export { createOpenAPISpec } from './openapi/spec';

// Export advanced observability
export * from './observability/advancedMetrics';
// Prometheus/OpenMetrics canonical registry and metrics
export { registry, startProbes, stopProbes, httpRequests, httpDuration, outboundDuration, eventLoopLag, gcPause, rateLimitDrops, uploadValidationFailures } from './lib/metrics.js';

// Export caching functionality
export * from './caching/cacheManager';

// Export multi-tenancy
export * from './multitenancy/tenantManager';

// Export performance monitoring
export * from './performance/monitor';
export { withPerfAlerts, performanceMonitor } from './performance/hook';

// Export HTTP metrics integration
export * from './observability/httpMetrics';
// Export contract helper
export { withContract } from './contracts/withContract.js';
// Idempotency
export { withIdempotencyKey, createInMemoryIdempotencyStore } from './idempotency/withIdempotencyKey.js';
export { createRedisIdempotencyStore } from './idempotency/redisIdempotencyStore.js';
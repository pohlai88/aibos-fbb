// Main exports for bff-core package
export * from './contracts/envelope';
export * from './contracts/requestContext';
export * from './security/allowlists';
export * from './storage'; // Single source of truth for storage
export * from './integrations/erpClient';
export * from './utils/requestId';
export * from './utils/http';
export * from './utils/etag';
export * from './utils/result';

// Export observability modules
export * from './observability/logger';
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
export { AuditQueryHandler } from './handlers/auditQueryHandler';
export { CustomerHandler } from './handlers/customerHandler';

// Export OpenAPI functionality
export { createOpenAPIHandler } from './openapi/handler';
export { createOpenAPISpec } from './openapi/spec';

// Export production metrics (single source of truth)
export { getProductionMetrics, createProductionMetrics } from './observability/productionMetrics';
// Export basic metrics utilities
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

// Export database service
export { DatabaseService } from './services/database.service';
export { AuditService } from './services/audit.service';
export { CustomerService } from './services/customer.service';

// Export presenters
export * from './presenters/index';
export * from './presenters/customerPresenter';

// Export service adapter system
export * from './adapters';
export { withRealtime } from './adapters/withRealtime.js';

// Export data aggregation system
export * from './aggregation';

// Realtime / WebSocket
export * from './realtime/index.js';
export * from './realtime/distributor.js';
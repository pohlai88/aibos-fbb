import type {
    ResourceListRequest,
    ResourceListResponse,
    BFFConfig,
    KVStore
} from '@aibos/bff-types';
import {
    createSuccessEnvelope,
    createErrorEnvelope,
} from '../contracts/envelope.js';
import { createJSONResponse } from '../utils/http.js';
import { SecurityValidator } from '../security/allowlists.js';
import { ERPClient, ERPClientError } from '../integrations/erpClient.js';
import { CircuitBreaker } from '../resilience/circuitBreaker.js';
import { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
import { ResourceListRequestSchema } from '@aibos/bff-types';
import * as metrics from '../observability/metrics.js';
import { logInfo, logWarn, logError } from '../observability/logger.js';
import { makeLimiter, makeBreaker } from '../resilience/factory.js';
import { getOrSet } from '../caching/singleFlight.js';
import { generateETag, shouldReturnNotModified } from '../utils/etag.js';
import { applySecurityHeaders } from '../security/headers.js';
import { sanitizeUnicode } from '../security/unicode.js';
import { createHash } from 'node:crypto';
import { now } from '../utils/monotonicTime.js';
import { AuditService } from '../services/audit.service.js';
import { getProductionMetrics } from '../observability/productionMetrics.js';

export interface ResourceRequestContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

export class ResourceHandler {
    private security: SecurityValidator;
    private erpClient: ERPClient;
    private circuitBreaker: CircuitBreaker;
    private rateLimiter: TokenBucketRateLimiter;
    private kv: KVStore;

    constructor(config: BFFConfig, kv: KVStore) {
        this.security = new SecurityValidator({
            allowedResources: config.security.allowedResources,
            allowedMethods: config.security.allowedMethods,
            maxQueryParams: config.security.maxQueryParams,
            maxPayloadSize: config.security.maxPayloadSize
        });
        this.erpClient = new ERPClient(config.integrations.erp, kv);

        // Use factory for resilience components with Redis when available
        try {
            const limiter = makeLimiter();
            const breaker = makeBreaker();

            // Create wrapper to maintain compatibility with existing interface
            this.rateLimiter = {
                checkLimit: async (req: Request) => {
                    const result = await limiter.check(req);
                    return {
                        allowed: result.ok,
                        remaining: 100, // Default value
                        retryAfter: result.retryAfterMs ? Math.ceil(result.retryAfterMs / 1000) : undefined
                    };
                }
            } as any;

            this.circuitBreaker = breaker;
            logInfo('Initialized resilience components with factory');
        } catch (error: any) {
            // Fallback to config-based initialization
            const cbConfig = config.resilience.circuitBreaker['erp'];
            const rlConfig = config.resilience.rateLimit['api/erp/resource'];

            if (!cbConfig) {
                throw new Error('Circuit breaker config for ERP not found');
            }
            if (!rlConfig) {
                throw new Error('Rate limit config for api/erp/resource not found');
            }

            this.circuitBreaker = new CircuitBreaker(kv, 'erp', cbConfig);
            this.rateLimiter = new TokenBucketRateLimiter(kv, rlConfig);
            logWarn('Fallback to config-based resilience initialization', { error: error.message });
        }

        this.kv = kv;
    }

    getERPClient(): ERPClient {
        return this.erpClient;
    }

    async handle(request: Request, context: ResourceRequestContext): Promise<Response> {
        const { requestId, userId, clientIp } = context;
        const labels = { route: 'GET /api/erp/resource', method: 'GET' };
        const startTime = performance.now();
        let upstreamMs = 0;
        let status = 200;

        logInfo('Processing resource request', {
            requestId,
            ...(userId && { userId }),
            ...(clientIp && { clientIp }),
            ...(context.userAgent && { userAgent: context.userAgent })
        });

        try {
            // Parse request
            const resourceRequest = await this.parseRequest(request);

            // Security validation
            if (!this.security.validateResource(resourceRequest.resource)) {
                status = 403;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Resource access forbidden', {
                    requestId,
                    resource: resourceRequest.resource
                });
                // Security event: forbidden resource access
                try {
                    void AuditService.logSecurityEvent({
                        tenantId: context.tenantId,
                        userId,
                        requestId,
                        event: 'forbidden',
                        severity: 'medium',
                        ipAddress: clientIp,
                        userAgent: context.userAgent,
                        details: { resource: resourceRequest.resource },
                        success: false
                    });
                } catch { }
                const envelope = createErrorEnvelope(
                    requestId,
                    'FORBIDDEN',
                    `Resource '${resourceRequest.resource}' is not allowed`
                );
                const response = createJSONResponse(envelope, 403);
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            // Rate limiting
            const rateLimitResult = await this.rateLimiter.checkLimit(request);
            if (!rateLimitResult.allowed) {
                status = 429;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Rate limit exceeded', {
                    requestId,
                    remaining: rateLimitResult.remaining,
                    retryAfter: rateLimitResult.retryAfter
                });
                // Security event: rate limited
                try {
                    void AuditService.logSecurityEvent({
                        tenantId: context.tenantId,
                        userId,
                        requestId,
                        event: 'rate_limited',
                        severity: 'low',
                        ipAddress: clientIp,
                        userAgent: context.userAgent,
                        details: { route: labels.route, retryAfter: rateLimitResult.retryAfter },
                        success: false
                    });
                } catch { }
                const envelope = createErrorEnvelope(
                    requestId,
                    'RATE_LIMITED',
                    'Rate limit exceeded',
                    { retryAfter: rateLimitResult.retryAfter },
                    rateLimitResult.retryAfter
                );

                const response = createJSONResponse(envelope, 429, {
                    'Retry-After': rateLimitResult.retryAfter?.toString() || '60',
                    'X-RateLimit-Remaining': rateLimitResult.remaining.toString()
                });
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            // Use single-flight caching with ETag support
            const cacheKey = this.generateCacheKey(resourceRequest, context.tenantId);
            const ttlMs = 5 * 60 * 1000; // 5 minutes

            const { value: cachedResponse, fromCache } = await getOrSet(
                this.kv,
                cacheKey,
                ttlMs,
                async () => {
                    // Execute with circuit breaker
                    const upstreamStart = performance.now();
                    const erpResponse = await this.circuitBreaker.execute(async () => {
                        const erpParams: {
                            doctype: string;
                            fields?: string[];
                            filters?: Record<string, unknown>;
                            limit?: number;
                            orderBy?: string;
                            offset?: string;
                        } = {
                            doctype: resourceRequest.resource,
                        };

                        if (resourceRequest.fields !== undefined) erpParams.fields = resourceRequest.fields;
                        if (resourceRequest.filters !== undefined) erpParams.filters = resourceRequest.filters;
                        if (resourceRequest.limit !== undefined) erpParams.limit = resourceRequest.limit;
                        if (resourceRequest.orderBy !== undefined) erpParams.orderBy = resourceRequest.orderBy;
                        if (resourceRequest.offset !== undefined) erpParams.offset = resourceRequest.offset;

                        return await this.erpClient.getResourceList(erpParams);
                    });
                    const upstreamMs = performance.now() - upstreamStart;

                    // Transform ERP response to our format
                    const responseData: ResourceListResponse = {
                        items: erpResponse.data || [],
                        total: erpResponse.total,
                        hasMore: erpResponse.has_next_page,
                        nextOffset: erpResponse.next_cursor
                    };

                    return {
                        data: responseData,
                        upstreamMs
                    };
                }
            );

            // Generate ETag for response
            const responseBody = JSON.stringify(cachedResponse.data);
            const etag = generateETag(responseBody);

            // Check for conditional request (304 Not Modified)
            if (shouldReturnNotModified(request, etag)) {
                const headers = applySecurityHeaders(new Headers({
                    'ETag': etag,
                    'X-Cache': fromCache ? 'HIT' : 'MISS',
                    'X-RateLimit-Remaining': rateLimitResult.remaining.toString()
                }));

                return new Response(null, { status: 304, headers });
            }

            metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
            logInfo(`${fromCache ? 'Cache hit' : 'Cache miss'} for resource request`, {
                requestId,
                resource: resourceRequest.resource
            });

            const envelope = createSuccessEnvelope(requestId, cachedResponse.data, {
                cache: fromCache ? 'HIT' : 'MISS',
                performance: {
                    duration: performance.now() - startTime,
                    upstream: cachedResponse.upstreamMs || 0
                }
            });

            const responseHeaders = applySecurityHeaders(new Headers({
                'ETag': etag,
                'X-Cache': fromCache ? 'HIT' : 'MISS',
                'X-RateLimit-Remaining': rateLimitResult.remaining.toString()
            }));

            return createJSONResponse(envelope, 200, Object.fromEntries(responseHeaders.entries()));

        } catch (error: any) {
            if (error instanceof ERPClientError) {
                status = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 502;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logError('ERP client error', {
                    requestId,
                    error: error.message,
                    statusCode: error.statusCode,
                    erpError: error.erpError
                });

                const envelope = createErrorEnvelope(
                    requestId,
                    'UPSTREAM_ERROR',
                    error.message,
                    {
                        statusCode: error.statusCode,
                        erpError: error.erpError,
                        details: error.details
                    },
                    undefined,
                    {
                        performance: {
                            duration: performance.now() - startTime,
                            upstream: upstreamMs
                        }
                    }
                );
                const response = createJSONResponse(envelope, status);
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            status = 500;
            metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
            logError('Internal server error in resource handler', {
                requestId,
                error: error.message,
                stack: error.stack
            });

            const envelope = createErrorEnvelope(
                requestId,
                'INTERNAL_ERROR',
                'Internal server error',
                undefined,
                undefined,
                {
                    performance: {
                        duration: performance.now() - startTime,
                        upstream: upstreamMs
                    }
                }
            );
            const response = createJSONResponse(envelope, 500);
            return new Response(response.body, {
                status: response.status,
                headers: applySecurityHeaders(response.headers)
            });
        } finally {
            const duration = performance.now() - startTime;
            metrics.bffMetrics.requestDuration.observe(duration / 1000, labels);

            // Prometheus http metrics (Phase 2.1)
            try {
                const pm = getProductionMetrics();
                const reqSize = Number.parseInt(request.headers.get('content-length') || '0', 10);
                pm.recordHttpRequest('GET', '/api/erp/resource/:doctype', status, duration, isNaN(reqSize) ? undefined : reqSize, undefined);
            } catch { }

            // Fire-and-forget audit log (fail-safe inside service)
            try {
                const url = new URL(request.url);
                void AuditService.logApiAccess({
                    tenantId: context.tenantId,
                    userId,
                    requestId,
                    endpoint: url.pathname,
                    method: 'GET',
                    statusCode: status,
                    responseTimeMs: Math.round(duration),
                    ipAddress: clientIp,
                    userAgent: context.userAgent,
                    details: { route: labels.route }
                });
            } catch { }
        }
    }

    private async parseRequest(request: Request): Promise<{
        resource: string;
        fields?: string[];
        filters?: Record<string, unknown>;
        limit?: number;
        orderBy?: string;
        offset?: string;
    }> {
        const url = new URL(request.url);
        const pathParts = url.pathname.split('/').filter(Boolean);

        // Extract resource from path: /api/erp/resource/{resource}
        if (pathParts.length < 4 || pathParts[2] !== 'resource') {
            throw new Error('Invalid resource path');
        }

        const resourcePath = pathParts[3];
        if (!resourcePath) {
            throw new Error('Resource not specified in path');
        }
        const resource = decodeURIComponent(resourcePath);
        const queryParams = Object.fromEntries(url.searchParams);

        // Validate query parameters using Zod
        // Handle JSON strings in query parameters
        const processedParams: any = { ...queryParams };
        if (processedParams['fields'] && typeof processedParams['fields'] === 'string') {
            try {
                processedParams['fields'] = JSON.parse(processedParams['fields']);
            } catch {
                // If not valid JSON, treat as single field
                processedParams['fields'] = [processedParams['fields']];
            }
        }
        if (processedParams['filters'] && typeof processedParams['filters'] === 'string') {
            try {
                processedParams['filters'] = JSON.parse(processedParams['filters']);
            } catch {
                // If not valid JSON, skip filters
                delete processedParams['filters'];
            }
        }

        const validatedParams = ResourceListRequestSchema.parse(processedParams);

        const result: {
            resource: string;
            fields?: string[];
            filters?: Record<string, unknown>;
            limit?: number;
            orderBy?: string;
            offset?: string;
        } = { resource };

        if (validatedParams.fields !== undefined) result.fields = validatedParams.fields;
        if (validatedParams.filters !== undefined) result.filters = validatedParams.filters;
        if (validatedParams.limit !== undefined) result.limit = validatedParams.limit;
        if (validatedParams.orderBy !== undefined) result.orderBy = validatedParams.orderBy;
        if (validatedParams.offset !== undefined) result.offset = validatedParams.offset;

        return result;
    }

    private generateCacheKey(request: {
        resource: string;
        fields?: string[];
        filters?: Record<string, unknown>;
        limit?: number;
        orderBy?: string;
        offset?: string;
    }, tenantId?: string): string {
        // CRITICAL FIX: Deterministic serialization
        const normalizedFilters = request.filters ?
            this.serializeDeterministic(request.filters) : '';

        // Include tenant in cache key for isolation
        const keyParts = [
            'resource',
            tenantId || 'default', // Tenant isolation
            request.resource,
            request.fields ? JSON.stringify(request.fields.sort()) : '',
            normalizedFilters, // Now deterministic
            request.limit?.toString() || '',
            request.orderBy || '',
            request.offset || ''
        ];

        // Use hash for consistent length and security
        return createHash('sha256')
            .update(keyParts.join(':'))
            .digest('hex')
            .slice(0, 16);
    }

    private serializeDeterministic(obj: Record<string, unknown>): string {
        const sortedObj = this.sortObjectRecursively(obj);
        return JSON.stringify(sortedObj);
    }

    private sortObjectRecursively(obj: Record<string, unknown>): Record<string, unknown> {
        const sortedKeys = Object.keys(obj).sort();
        const sortedObj: Record<string, unknown> = {};

        for (const key of sortedKeys) {
            const value = obj[key];
            if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
                sortedObj[key] = this.sortObjectRecursively(value as Record<string, unknown>);
            } else if (Array.isArray(value)) {
                const cloned = value.slice();
                const allObjects = cloned.every(v => typeof v === 'object' && v !== null);
                if (allObjects) {
                    sortedObj[key] = (cloned as unknown[])
                        .map(v => JSON.stringify(this.sortObjectRecursively(v as Record<string, unknown>)))
                        .sort();
                } else {
                    sortedObj[key] = cloned.map(v => typeof v === 'string' ? v : JSON.stringify(v)).sort();
                }
            } else {
                sortedObj[key] = value;
            }
        }

        return sortedObj;
    }
}

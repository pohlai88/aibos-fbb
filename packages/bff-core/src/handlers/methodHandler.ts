import type { BFFConfig, KVStore } from '@aibos/bff-types';
import { MethodCallSchema } from '@aibos/bff-types';
import {
    createSuccessEnvelope,
    createErrorEnvelope,
} from '../contracts/envelope.js';
import { createJSONResponse } from '../utils/http.js';
import { SecurityValidator } from '../security/allowlists.js';
import { ERPClient, ERPClientError } from '../integrations/erpClient.js';
import { CircuitBreaker } from '../resilience/circuitBreaker.js';
import { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
import * as metrics from '../observability/metrics.js';
import { logInfo, logWarn, logError } from '../observability/logger.js';
import { makeLimiter, makeBreaker } from '../resilience/factory.js';
import { createHash } from 'node:crypto';
import { isSafeUpstream } from '../security/urlGuard.js';
import { getERPBaseUrl } from '../utils/runtimeConfig.js';
import { applySecurityHeaders } from '../security/headers.js';
import { now } from '../utils/monotonicTime.js';
import { AuditService } from '../services/audit.service.js';
import { getProductionMetrics } from '../observability/productionMetrics.js';

export interface MethodRequestContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

export class MethodHandler {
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
                        remaining: (result as any).remaining as number | undefined,
                        retryAfter: result.retryAfterMs ? Math.ceil(result.retryAfterMs / 1000) : undefined
                    };
                }
            } as any;

            this.circuitBreaker = breaker;
            logInfo('Initialized method handler with factory-based resilience');
        } catch (error: any) {
            // Fallback to config-based initialization
            const cbConfig = config.resilience.circuitBreaker['erp'];
            const rlConfig = {
                capacity: 50, // Lower limit for method calls
                refillRate: 5,
                keyGenerator: (req: Request) => req.headers.get('x-user-id') || req.headers.get('x-forwarded-for') || 'anonymous'
            };

            this.circuitBreaker = new CircuitBreaker(kv, 'erp', cbConfig || {
                failureThreshold: 5,
                recoveryTimeout: 30000,
                monitoringPeriod: 60000,
                minimumRequestThreshold: 10
            });
            this.rateLimiter = new TokenBucketRateLimiter(kv, rlConfig);
            logWarn('Fallback to config-based method handler resilience initialization', { error: error.message });
        }

        this.kv = kv;
    }

    async handle(request: Request, context: MethodRequestContext): Promise<Response> {
        const { requestId, userId, clientIp } = context;
        const startTime = now();
        let status = 200;
        let methodName = 'unknown';
        const httpMethod = 'POST';

        try {
            // Parse request body with JSON safety
            let body: unknown = null;
            if (request.headers.get('content-length') === '0') {
                body = null;
            } else {
                try {
                    body = await request.json();
                } catch {
                    status = 400;
                    const envelope = createErrorEnvelope(
                        requestId,
                        'BAD_REQUEST',
                        'Request body contains invalid JSON'
                    );
                    const response = createJSONResponse(envelope, 400);
                    return new Response(response.body, {
                        status: response.status,
                        headers: applySecurityHeaders(response.headers)
                    });
                }
            }

            const parseResult = MethodCallSchema.safeParse(body);

            if (!parseResult.success) {
                status = 400;
                const envelope = createErrorEnvelope(
                    requestId,
                    'BAD_REQUEST',
                    'Invalid method call format',
                    { errors: parseResult.error.errors }
                );
                const response = createJSONResponse(envelope, 400);
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            const { name, payload } = parseResult.data;
            methodName = name;

            // Upstream safety guard
            try {
                const baseUrl = getERPBaseUrl?.();
                if (baseUrl && !isSafeUpstream(baseUrl)) {
                    throw new Error('Unsafe upstream base URL');
                }
            } catch (e) {
                logError('Upstream base URL failed safety check', { requestId, err: (e as Error)?.message });
            }

            const labels = {
                route: 'POST /erp/method',
                method: name,
                operation: 'method_call'
            };

            logInfo('Processing method call request', {
                requestId,
                method: name,
                ...(userId && { userId }),
                ...(clientIp && { clientIp })
            });

            // Security validation
            if (!this.security.validateMethod(name)) {
                status = 403;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Method call forbidden', {
                    requestId,
                    method: name
                });
                // Security event: forbidden method
                try {
                    void AuditService.logSecurityEvent({
                        tenantId: context.tenantId,
                        userId,
                        requestId,
                        event: 'forbidden',
                        severity: 'medium',
                        ipAddress: clientIp,
                        userAgent: context.userAgent,
                        details: { method: name },
                        success: false
                    });
                } catch { }
                const envelope = createErrorEnvelope(
                    requestId,
                    'FORBIDDEN',
                    `Method '${name}' is not allowed`
                );
                const response = createJSONResponse(envelope, 403);
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            // Check idempotency for write operations
            const idempotencyKey = request.headers.get('Idempotency-Key');
            const tenantId = context.tenantId ?? 'default';
            let storedResult: any = null;

            if (idempotencyKey && this.isWriteOperation(name)) {
                const payloadHash = this.generatePayloadHash(payload);
                const idemKey = `idempotency:${tenantId}:${idempotencyKey}`;

                storedResult = await this.kv.get(idemKey);
                if (storedResult) {
                    const stored = JSON.parse(storedResult);
                    if (stored.payloadHash !== payloadHash) {
                        status = 409;
                        const envelope = createErrorEnvelope(
                            requestId,
                            'IDEMPOTENCY_KEY_REUSE',
                            'Idempotency key reused with different payload'
                        );
                        const response = createJSONResponse(envelope, 409);
                        return new Response(response.body, {
                            status: response.status,
                            headers: applySecurityHeaders(response.headers)
                        });
                    }

                    // Return stored response (with security headers applied)
                    logInfo('Idempotent request - returning cached response', {
                        requestId,
                        method: name,
                        idempotencyKey
                    });
                    const cached = createJSONResponse(stored.body, stored.status, {
                        'X-Idempotency': 'HIT'
                    });
                    return new Response(cached.body, {
                        status: cached.status,
                        headers: applySecurityHeaders(cached.headers)
                    });
                }
            }

            // Rate limiting
            const rateLimitResult = await this.rateLimiter.checkLimit(request);
            if (!rateLimitResult.allowed) {
                status = 429;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Method call rate limited', {
                    requestId,
                    method: name,
                    remaining: rateLimitResult.remaining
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
                        details: { route: labels.route, method: name, retryAfter: rateLimitResult.retryAfter },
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

                const rlHeaders: Record<string, string> = {
                    'Retry-After': (rateLimitResult.retryAfter ?? 60).toString()
                };
                if (typeof rateLimitResult.remaining === 'number') {
                    rlHeaders['X-RateLimit-Remaining'] = rateLimitResult.remaining.toString();
                }
                const response = createJSONResponse(envelope, 429, rlHeaders);
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            // Execute with circuit breaker
            const upstreamStart = now();
            const erpResponse = await this.circuitBreaker.execute(async () => {
                return await this.erpClient.callMethod({
                    method: name,
                    args: payload
                });
            });
            const upstreamMs = now() - upstreamStart;
            const duration = now() - startTime;

            logInfo('Method call completed successfully', {
                requestId,
                method: name,
                duration
            });

            metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });

            const envelope = createSuccessEnvelope(requestId, erpResponse, {
                performance: { duration, upstream: upstreamMs }
            });

            // Store idempotency result for write operations
            if (idempotencyKey && this.isWriteOperation(methodName)) {
                const payloadHash = this.generatePayloadHash(payload);
                const idemKey = `idempotency:${tenantId}:${idempotencyKey}`;
                await this.kv.set(idemKey, JSON.stringify({
                    payloadHash,
                    status: 200,
                    body: envelope
                }), 24 * 60 * 60); // 24 hours
            }

            const successHeaders: Record<string, string> = {
                ...(idempotencyKey && { 'X-Idempotency': 'MISS' })
            };
            if (typeof rateLimitResult.remaining === 'number') {
                successHeaders['X-RateLimit-Remaining'] = rateLimitResult.remaining.toString();
            }
            const response = createJSONResponse(envelope, 200, successHeaders);
            return new Response(response.body, {
                status: response.status,
                headers: applySecurityHeaders(response.headers)
            });

        } catch (error: unknown) {
            const duration = now() - startTime;
            status = 502;

            logError('Method handler error', {
                requestId,
                method: methodName,
                duration,
                error: error instanceof Error ? error.message : String(error),
                ...(error instanceof Error && error.stack && { stack: error.stack })
            });

            metrics.bffMetrics.requestsTotal.inc({
                route: 'POST /erp/method',
                method: methodName,
                status: status.toString()
            });

            if (error instanceof ERPClientError) {
                const envelope = createErrorEnvelope(
                    requestId,
                    'UPSTREAM_ERROR',
                    error.message,
                    {
                        statusCode: error.statusCode,
                        erpError: error.erpError,
                        details: error.details
                    }
                );
                const response = createJSONResponse(envelope, error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 502);
                return new Response(response.body, {
                    status: response.status,
                    headers: applySecurityHeaders(response.headers)
                });
            }

            const envelope = createErrorEnvelope(
                requestId,
                'INTERNAL_ERROR',
                'Method call failed'
            );
            const response = createJSONResponse(envelope, 500);
            return new Response(response.body, {
                status: response.status,
                headers: applySecurityHeaders(response.headers)
            });
        }
        finally {
            const end = now();
            const url = new URL(request.url);
            // Prometheus http metrics (Phase 2.1)
            try {
                const pm = getProductionMetrics();
                const reqSize = Number.parseInt(request.headers.get('content-length') || '0', 10);
                pm.recordHttpRequest(httpMethod, '/api/erp/method', status, end - startTime, isNaN(reqSize) ? undefined : reqSize, undefined);
            } catch { }
            try {
                void AuditService.logApiAccess({
                    tenantId: context.tenantId,
                    userId: context.userId,
                    requestId: context.requestId,
                    endpoint: url.pathname,
                    method: httpMethod,
                    statusCode: status,
                    responseTimeMs: Math.round(end - startTime),
                    ipAddress: context.clientIp,
                    userAgent: context.userAgent,
                    details: { method: methodName }
                });
            } catch { }
        }
    }

    private isWriteOperation(method: string): boolean {
        const readOnlyMethods = new Set([
            'frappe.client.get_value',
            'frappe.client.get_list',
            'frappe.client.search_link',
            'frappe.client.get_doc'
        ]);

        return !readOnlyMethods.has(method);
    }

    private generatePayloadHash(payload: any): string {
        return createHash('sha256').update(JSON.stringify(payload ?? null)).digest('hex');
    }
}

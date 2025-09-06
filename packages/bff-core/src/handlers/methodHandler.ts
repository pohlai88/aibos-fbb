import type { BFFConfig, KVStore, MethodCall } from '@aibos/bff-types';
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
                        remaining: 50, // Default for method calls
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
        const startTime = performance.now();
        let status = 200;
        let methodName = 'unknown';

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

                    // Return stored response
                    logInfo('Idempotent request - returning cached response', {
                        requestId,
                        method: name,
                        idempotencyKey
                    });
                    return createJSONResponse(stored.body, stored.status, {
                        'X-Idempotency': 'HIT'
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

            // Execute with circuit breaker
            const erpResponse = await this.circuitBreaker.execute(async () => {
                return await this.erpClient.callMethod({
                    method: name,
                    args: payload
                });
            });

            const duration = performance.now() - startTime;

            logInfo('Method call completed successfully', {
                requestId,
                method: name,
                duration
            });

            metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });

            const envelope = createSuccessEnvelope(requestId, erpResponse, {
                performance: { duration, upstream: duration - 20 }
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

            const response = createJSONResponse(envelope, 200, {
                'X-RateLimit-Remaining': rateLimitResult.remaining.toString(),
                ...(idempotencyKey && { 'X-Idempotency': 'MISS' })
            });
            return new Response(response.body, {
                status: response.status,
                headers: applySecurityHeaders(response.headers)
            });

        } catch (error: unknown) {
            const duration = performance.now() - startTime;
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

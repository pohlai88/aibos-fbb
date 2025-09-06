import { NextRequest, NextResponse } from 'next/server';
import {
    extractRequestId,
    ResourceHandler,
    HealthHandler,
    MethodHandler,
    UploadHandler,
    createKVStore,
    createErrorEnvelope,
    createJSONResponse,
    ERPClient,
    createOpenAPIHandler,
    type ResourceRequestContext,
    type HealthRequestContext,
    type MethodRequestContext,
    type UploadRequestContext
} from '@aibos/bff-core';
import type { BFFConfig, KVStore } from '@aibos/bff-types';

export interface NextRouteContext {
    params: Record<string, string | string[]>;
}

export interface RequestHandler {
    (request: NextRequest, context: NextRouteContext): Promise<NextResponse>;
}

export class NextBFFAdapter {
    private resourceHandler?: ResourceHandler;
    private healthHandler?: HealthHandler;
    private methodHandler?: MethodHandler;
    private uploadHandler?: UploadHandler;
    private kvStore?: KVStore;
    private erpClient?: ERPClient;
    private initPromise?: Promise<void>;

    constructor(private config: BFFConfig) {
        // Initialize handlers asynchronously
        this.initPromise = this.initializeHandlers();
    }

    private async initializeHandlers(): Promise<void> {
        this.kvStore = await createKVStore(this.config.integrations);
        this.resourceHandler = new ResourceHandler(this.config, this.kvStore);
        this.healthHandler = new HealthHandler(this.config, this.kvStore);
        this.methodHandler = new MethodHandler(this.config, this.kvStore);
        this.uploadHandler = new UploadHandler(this.config, this.kvStore);

        // Create ERP client directly for breaker state access
        this.erpClient = new ERPClient(this.config.integrations.erp, this.kvStore);
    }

    getKVStore() {
        return this.kvStore;
    }

    getERPClient() {
        return this.erpClient;
    }

    createResourceHandler(): RequestHandler {
        return async (request: NextRequest, context: NextRouteContext) => {
            const rid = extractRequestId(request.headers);

            try {
                // Ensure handlers are initialized
                await this.initPromise;

                if (!this.resourceHandler) {
                    throw new Error('Resource handler not initialized');
                }

                const resourceContext: ResourceRequestContext = {
                    requestId: rid,
                };

                const userId = request.headers.get('x-user-id');
                if (userId) resourceContext.userId = userId;

                const tenantId = request.headers.get('x-tenant-id');
                if (tenantId) resourceContext.tenantId = tenantId;

                const userAgent = request.headers.get('user-agent');
                if (userAgent) resourceContext.userAgent = userAgent;

                const clientIp = request.headers.get('x-forwarded-for');
                if (clientIp) resourceContext.clientIp = clientIp;

                const response = await this.resourceHandler.handle(request, resourceContext);

                return this.convertToNextResponse(response, rid);

            } catch (error) {
                console.error('Resource handler error:', error);

                const envelope = createErrorEnvelope(
                    rid,
                    'INTERNAL_ERROR',
                    'Internal server error'
                );
                const response = createJSONResponse(envelope, 500);
                return this.convertToNextResponse(response, rid);
            }
        };
    }

    createMethodHandler(): RequestHandler {
        return async (request: NextRequest, context: NextRouteContext) => {
            const rid = extractRequestId(request.headers);

            try {
                // Ensure handlers are initialized
                await this.initPromise;

                if (!this.methodHandler) {
                    throw new Error('Method handler not initialized');
                }

                const methodContext: MethodRequestContext = {
                    requestId: rid,
                };

                const userId = request.headers.get('X-User-ID');
                if (userId) methodContext.userId = userId;

                const tenantId = request.headers.get('X-Tenant-ID');
                if (tenantId) methodContext.tenantId = tenantId;

                const userAgent = request.headers.get('User-Agent');
                if (userAgent) methodContext.userAgent = userAgent;

                const clientIp = request.headers.get('X-Forwarded-For') || request.headers.get('X-Real-IP');
                if (clientIp) methodContext.clientIp = clientIp;

                const response = await this.methodHandler.handle(request, methodContext);

                return this.convertToNextResponse(response, rid);

            } catch (error) {
                console.error('Method handler error:', error);
                const envelope = createErrorEnvelope(
                    rid,
                    'INTERNAL_ERROR',
                    'Method call failed'
                );
                const response = createJSONResponse(envelope, 500);
                return this.convertToNextResponse(response, rid);
            }
        };
    }

    createUploadHandler(): RequestHandler {
        return async (request: NextRequest, context: NextRouteContext) => {
            const rid = extractRequestId(request.headers);

            try {
                // Ensure handlers are initialized
                await this.initPromise;

                if (!this.uploadHandler) {
                    throw new Error('Upload handler not initialized');
                }

                const uploadContext: UploadRequestContext = {
                    requestId: rid,
                };

                const userId = request.headers.get('X-User-ID');
                if (userId) uploadContext.userId = userId;

                const tenantId = request.headers.get('X-Tenant-ID');
                if (tenantId) uploadContext.tenantId = tenantId;

                const userAgent = request.headers.get('User-Agent');
                if (userAgent) uploadContext.userAgent = userAgent;

                const clientIp = request.headers.get('X-Forwarded-For') || request.headers.get('X-Real-IP');
                if (clientIp) uploadContext.clientIp = clientIp;

                const response = await this.uploadHandler.handle(request, uploadContext);

                return this.convertToNextResponse(response, rid);

            } catch (error) {
                console.error('Upload handler error:', error);
                const envelope = createErrorEnvelope(
                    rid,
                    'INTERNAL_ERROR',
                    'Upload failed'
                );
                const response = createJSONResponse(envelope, 500);
                return this.convertToNextResponse(response, rid);
            }
        };
    }

    createHealthHandler(): RequestHandler {
        return async (request: NextRequest) => {
            const rid = extractRequestId(request.headers);
            const url = new URL(request.url);
            const deep = url.searchParams.get('deep') === 'true';

            try {
                // Ensure handlers are initialized
                await this.initPromise;

                if (!this.healthHandler) {
                    throw new Error('Health handler not initialized');
                }

                const healthContext: HealthRequestContext = {
                    requestId: rid,
                };

                if (deep !== undefined) {
                    healthContext.deep = deep;
                }

                const response = await this.healthHandler.handle(request, healthContext);

                return this.convertToNextResponse(response, rid);

            } catch (error) {
                console.error('Health handler error:', error);

                const envelope = createErrorEnvelope(
                    rid,
                    'INTERNAL_ERROR',
                    'Health check failed'
                );
                const response = createJSONResponse(envelope, 500);
                return this.convertToNextResponse(response, rid);
            }
        };
    }

    createOpenAPIHandler(): RequestHandler {
        return async (request: NextRequest) => {
            const rid = extractRequestId(request.headers);

            try {
                const response = await createOpenAPIHandler(rid);
                return this.convertToNextResponse(response, rid);

            } catch (error) {
                console.error('OpenAPI handler error:', error);

                const envelope = createErrorEnvelope(
                    rid,
                    'INTERNAL_ERROR',
                    'Failed to generate API documentation'
                );
                const response = createJSONResponse(envelope, 500);
                return this.convertToNextResponse(response, rid);
            }
        };
    }

    private convertToNextResponse(response: Response, requestId: string): NextResponse {
        const headers = new Headers(response.headers);

        // Ensure security headers are set
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Referrer-Policy', 'no-referrer');
        headers.set('X-Frame-Options', 'DENY');
        headers.set('X-Request-ID', requestId);
        headers.set('X-Powered-By', 'AI-BOS-BFF');

        return new NextResponse(response.body, {
            status: response.status,
            headers
        });
    }
}

export function loadNextBFFConfig(): BFFConfig {
    return {
        server: {
            port: parseInt(process.env['PORT'] || '3000', 10),
            host: process.env['HOST'] || '0.0.0.0',
            cors: {
                origins: process.env['CORS_ORIGINS']?.split(',') || ['*'],
                credentials: process.env['CORS_CREDENTIALS'] === 'true',
            },
            compression: process.env['COMPRESSION'] !== 'false',
            requestTimeout: parseInt(process.env['REQUEST_TIMEOUT'] || '30000', 10),
        },
        security: {
            allowedResources: new Set(
                process.env['ALLOWED_RESOURCES']?.split(',') || [
                    'Customer',
                    'Item',
                    'Address',
                    'Contact',
                    'Sales Order'
                ]
            ),
            allowedMethods: new Set(
                process.env['ALLOWED_METHODS']?.split(',') || [
                    'frappe.client.get_value',
                    'frappe.client.get_list',
                    'frappe.client.search_link',
                    'frappe.client.get_doc',
                ]
            ),
            maxQueryParams: parseInt(process.env['MAX_QUERY_PARAMS'] || '20', 10),
            maxPayloadSize: parseInt(process.env['MAX_PAYLOAD_SIZE'] || '10485760', 10), // 10MB
            trustedOrigins: process.env['TRUSTED_ORIGINS']?.split(',') || [],
        },
        resilience: {
            circuitBreaker: {
                erp: {
                    failureThreshold: parseInt(process.env['CB_ERP_FAILURE_THRESHOLD'] || '5', 10),
                    recoveryTimeout: parseInt(process.env['CB_ERP_RECOVERY_TIMEOUT'] || '30000', 10),
                    monitoringPeriod: parseInt(process.env['CB_ERP_MONITORING_PERIOD'] || '60000', 10),
                    minimumRequestThreshold: parseInt(process.env['CB_ERP_MIN_REQUESTS'] || '10', 10),
                },
            },
            rateLimit: {
                'api/erp/resource': {
                    capacity: parseInt(process.env['RL_RESOURCE_CAPACITY'] || '100', 10),
                    refillRate: parseInt(process.env['RL_RESOURCE_REFILL'] || '10', 10),
                    keyGenerator: (req) =>
                        req.headers.get('x-user-id') ||
                        req.headers.get('x-forwarded-for') ||
                        'anonymous',
                },
            },
            bulkhead: {
                erp: {
                    maxConcurrent: parseInt(process.env['BH_ERP_MAX_CONCURRENT'] || '50', 10),
                    maxQueue: parseInt(process.env['BH_ERP_MAX_QUEUE'] || '100', 10),
                    timeout: parseInt(process.env['BH_ERP_TIMEOUT'] || '10000', 10),
                },
            },
            retry: {
                maxAttempts: parseInt(process.env['RETRY_MAX_ATTEMPTS'] || '3', 10),
                baseDelay: parseInt(process.env['RETRY_BASE_DELAY'] || '1000', 10),
                maxDelay: parseInt(process.env['RETRY_MAX_DELAY'] || '10000', 10),
                jitter: process.env['RETRY_JITTER'] !== 'false',
            },
        },
        observability: {
            logging: {
                level: process.env['LOG_LEVEL'] || 'info',
                format: (process.env['LOG_FORMAT'] as 'json' | 'pretty') || 'json',
            },
            metrics: {
                enabled: process.env['METRICS_ENABLED'] !== 'false',
                path: process.env['METRICS_PATH'] || '/metrics',
                defaultLabels: {
                    service: process.env['SERVICE_NAME'] || 'bff-next',
                    version: process.env['SERVICE_VERSION'] || '1.0.0',
                    environment: process.env['NODE_ENV'] || 'development',
                },
            },
            tracing: {
                enabled: process.env['TRACING_ENABLED'] === 'true',
                serviceName: process.env['TRACING_SERVICE_NAME'] || 'bff-next',
                ...(process.env['TRACING_ENDPOINT'] && { endpoint: process.env['TRACING_ENDPOINT'] }),
            },
        },
        integrations: {
            erp: {
                baseUrl: process.env['ERP_BASE_URL'] || 'http://localhost:8000',
                apiKey: process.env['ERP_API_KEY'] || '',
                apiSecret: process.env['ERP_API_SECRET'] || '',
                timeout: parseInt(process.env['ERP_TIMEOUT_MS'] || '10000', 10),
            },
            redis: {
                ...(process.env['REDIS_URL'] && { url: process.env['REDIS_URL'] }),
            },
        },
    };
}

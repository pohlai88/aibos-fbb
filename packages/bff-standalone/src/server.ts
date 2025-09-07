import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { compress } from 'hono/compress';
import { setupGracefulShutdown } from './gracefulShutdown.js';
import { timeout } from 'hono/timeout';
import {
    ResourceHandler,
    MethodHandler,
    UploadHandler,
    HealthHandler,
    DataAggregationService,
    AuditService,
    makeLimiter,
    createOpenAPIHandler,
    createKVStore,
    extractRequestId,
    buildContext,
    toLegacyResourceContext,
    toLegacyMethodContext,
    toLegacyUploadContext,
    toLegacyHealthContext
} from '@aibos/bff-core';
import { getProductionMetrics } from '@aibos/bff-core';
import { register } from 'prom-client';
import type { BFFConfig } from '@aibos/bff-types';

export interface ServerContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    startTime: number;
}

export class BFFStandaloneServer {
    private app: Hono;
    private config: BFFConfig;
    private resourceHandler?: ResourceHandler;
    private methodHandler?: MethodHandler;
    private uploadHandler?: UploadHandler;
    private healthHandler?: HealthHandler;
    private auditQueryHandler?: any;
    private aggregationService?: DataAggregationService;
    private aggregationLimiter?: any;
    private initPromise?: Promise<void>;

    constructor(config: BFFConfig) {
        this.config = config;
        this.app = new Hono();
        this.aggregationLimiter = makeLimiter();

        // Initialize handlers asynchronously
        this.initPromise = this.initializeHandlers();

        this.setupMiddleware();
        this.setupRoutes();
        this.setupErrorHandling();
    }

    private async initializeHandlers(): Promise<void> {
        const kv = await createKVStore(this.config.integrations);

        this.resourceHandler = new ResourceHandler(this.config, kv);
        this.methodHandler = new MethodHandler(this.config, kv);
        this.uploadHandler = new UploadHandler(this.config, kv);
        this.healthHandler = new HealthHandler(this.config, kv);
        try {
            const core: any = await import('@aibos/bff-core');
            this.auditQueryHandler = new core.AuditQueryHandler();
        } catch {
            this.auditQueryHandler = undefined;
        }
        this.aggregationService = new DataAggregationService();
    }

    private setupMiddleware(): void {
        // Request logging
        this.app.use('*', logger((message, ...args) => {
            console.log(message, ...args);
        }));

        // CORS
        this.app.use('*', cors({
            origin: this.config.server.cors.origins,
            credentials: this.config.server.cors.credentials,
            allowMethods: ['GET', 'POST', 'OPTIONS'],
            allowHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'X-User-ID', 'X-Tenant-ID', 'Idempotency-Key'],
            exposeHeaders: ['X-Request-ID', 'X-Cache', 'X-RateLimit-Remaining', 'Retry-After', 'X-Idempotency']
        }));

        // Compression
        if (this.config.server.compression) {
            this.app.use('*', compress());
        }

        // Request timeout
        this.app.use('*', timeout(this.config.server.requestTimeout));

        // Request context middleware
        this.app.use('*', async (c, next) => {
            const rid = extractRequestId(c.req.raw.headers);
            const startTime = Date.now();

            // Store context in variables to avoid Hono typing issues
            const userId = c.req.header('X-User-ID');
            const tenantId = c.req.header('X-Tenant-ID');

            // Security headers
            c.res.headers.set('X-Content-Type-Options', 'nosniff');
            c.res.headers.set('Referrer-Policy', 'no-referrer');
            c.res.headers.set('X-Frame-Options', 'DENY');
            c.res.headers.set('X-Request-ID', rid);
            c.res.headers.set('X-Powered-By', 'AI-BOS-BFF-Standalone');

            console.log(`[${rid}] ${c.req.method} ${c.req.path} - Started`);

            // Build standardized context
            const standardContext = buildContext(c.req.raw);

            // Store context for route handlers (legacy format for now)
            (c as any).requestContext = { rid, userId, tenantId, startTime };
            (c as any).standardContext = standardContext;

            await next();

            const duration = Date.now() - startTime;
            console.log(`[${rid}] ${c.req.method} ${c.req.path} - ${c.res.status} (${duration}ms)`);
        });
    }

    private setupRoutes(): void {
        // Resource routes
        this.app.get('/api/erp/resource/:doctype', async (c) => {
            await this.initPromise;

            if (!this.resourceHandler) {
                throw new Error('Resource handler not initialized');
            }

            const ctx = (c as any).requestContext;
            const resourceContext: any = {
                requestId: ctx.rid,
            };

            if (ctx.userId) resourceContext.userId = ctx.userId;
            if (ctx.tenantId) resourceContext.tenantId = ctx.tenantId;

            const userAgent = c.req.header('User-Agent');
            if (userAgent) resourceContext.userAgent = userAgent;

            const clientIp = c.req.header('X-Forwarded-For') || c.req.header('X-Real-IP');
            if (clientIp) resourceContext.clientIp = clientIp;

            const response = await this.resourceHandler.handle(c.req.raw, resourceContext);

            return this.convertHonoResponse(c, response);
        });

        // Method routes
        this.app.post('/api/erp/method', async (c) => {
            await this.initPromise;

            if (!this.methodHandler) {
                throw new Error('Method handler not initialized');
            }

            const ctx = (c as any).requestContext;
            const methodContext: any = {
                requestId: ctx.rid,
            };

            if (ctx.userId) methodContext.userId = ctx.userId;
            if (ctx.tenantId) methodContext.tenantId = ctx.tenantId;

            const userAgent = c.req.header('User-Agent');
            if (userAgent) methodContext.userAgent = userAgent;

            const clientIp = c.req.header('X-Forwarded-For') || c.req.header('X-Real-IP');
            if (clientIp) methodContext.clientIp = clientIp;

            const response = await this.methodHandler.handle(c.req.raw, methodContext);

            return this.convertHonoResponse(c, response);
        });

        // Upload route
        this.app.post('/api/erp/upload', async (c) => {
            await this.initPromise;

            if (!this.uploadHandler) {
                throw new Error('Upload handler not initialized');
            }

            const ctx = (c as any).requestContext;
            const uploadContext: any = {
                requestId: ctx.rid,
            };

            if (ctx.userId) uploadContext.userId = ctx.userId;
            if (ctx.tenantId) uploadContext.tenantId = ctx.tenantId;

            const clientIp = c.req.header('X-Forwarded-For') || c.req.header('X-Real-IP');
            if (clientIp) uploadContext.clientIp = clientIp;

            const response = await this.uploadHandler.handle(c.req.raw, uploadContext);

            return this.convertHonoResponse(c, response);
        });

        // Health routes
        this.app.get('/api/health', async (c) => {
            await this.initPromise;

            if (!this.healthHandler) {
                throw new Error('Health handler not initialized');
            }

            const ctx = (c as any).requestContext;
            const deep = c.req.query('deep') === 'true';

            const response = await this.healthHandler.handle(c.req.raw, {
                requestId: ctx.rid,
                deep
            });

            return this.convertHonoResponse(c, response);
        });

        // Data Aggregation - GET
        this.app.get('/api/data/aggregated', async (c) => {
            await this.initPromise;

            // Rate limit
            try {
                const rl = await this.aggregationLimiter.check(c.req.raw);
                if (!rl.ok) {
                    const retryAfter = rl.retryAfterMs ? Math.ceil(rl.retryAfterMs / 1000) : undefined;
                    const headers: Record<string, string> = {};
                    if (retryAfter) headers['Retry-After'] = String(retryAfter);
                    return c.json({
                        success: false,
                        error: { code: 'RATE_LIMITED', message: 'Too many requests', retryAfter }
                    }, 429, headers);
                }
            } catch { }

            if (!this.aggregationService) {
                throw new Error('Aggregation service not initialized');
            }

            const url = new URL(c.req.url);
            const searchParams = url.searchParams;

            const sources = (searchParams.get('sources') ?? '').split(',').filter(Boolean);
            const resources = (searchParams.get('resources') ?? '').split(',').filter(Boolean);
            const fields = (searchParams.get('fields') ?? '').split(',').filter(Boolean);
            const rules = (searchParams.get('rules') ?? '').split(',').filter(Boolean);
            const format = (searchParams.get('format') as any) || 'table';
            const ttlSeconds = Number.parseInt(searchParams.get('ttl') ?? '60', 10);
            const forceRefresh = searchParams.get('force_refresh') === 'true';

            if (sources.length === 0) {
                return c.json({ success: false, error: { code: 'MISSING_SOURCES', message: 'At least one source must be specified' } }, 400);
            }
            if (resources.length === 0) {
                return c.json({ success: false, error: { code: 'MISSING_RESOURCES', message: 'At least one resource must be specified' } }, 400);
            }

            const validFormats = ['table', 'nested', 'flat', 'groupBySource'];
            if (!validFormats.includes(format)) {
                return c.json({ success: false, error: { code: 'INVALID_FORMAT', message: `Invalid format. Must be one of: ${validFormats.join(', ')}` } }, 400);
            }

            const filters: Record<string, unknown> = {};
            for (const [key, value] of searchParams.entries()) {
                if (key.startsWith('f.')) filters[key.substring(2)] = value;
            }

            const options: any = {
                sources,
                resources,
                format,
                ttlSeconds: Math.max(1, Math.min(3600, ttlSeconds))
            };
            if (Object.keys(filters).length) options.filters = filters;
            if (fields.length) options.fields = fields;
            if (rules.length) options.rules = rules;

            const start = Date.now();
            try {
                const result = forceRefresh
                    ? await this.aggregationService.refreshData(options)
                    : await this.aggregationService.aggregate(options);

                const processingTime = Date.now() - start;
                await AuditService.logEvent({
                    action: 'api.data_aggregation',
                    resource: 'aggregation_api',
                    details: {
                        sources,
                        resources,
                        totalRecords: Array.isArray(result.data) ? result.data.length : 1,
                        partial: result.meta.partial,
                        cacheHit: result.meta.cache.hit,
                        processingTime,
                        method: 'GET',
                        forceRefresh
                    },
                    success: true
                });

                return c.json({ success: true, data: result.data, meta: { ...result.meta, requestTime: processingTime, timestamp: new Date().toISOString() } });
            } catch (error: any) {
                const processingTime = Date.now() - start;
                const errorMessage = error?.message || 'Unknown error';
                try {
                    await AuditService.logEvent({
                        action: 'api.data_aggregation',
                        resource: 'aggregation_api',
                        details: { error: errorMessage, processingTime, method: 'GET' },
                        success: false,
                        errorMessage
                    });
                } catch { }
                let statusCode = 500;
                let errorCode = 'AGGREGATION_ERROR';
                if (/not configured|not available/.test(errorMessage)) { statusCode = 400; errorCode = 'INVALID_SOURCE'; }
                else if (/not enabled/.test(errorMessage)) { statusCode = 403; errorCode = 'SOURCE_DISABLED'; }
                else if (/timeout/i.test(errorMessage)) { statusCode = 504; errorCode = 'TIMEOUT'; }
                return c.json({ success: false, error: { message: 'Data aggregation failed', code: errorCode, details: { error: errorMessage, processingTime, timestamp: new Date().toISOString() } } }, statusCode as any);
            }
        });

        // Data Aggregation - POST
        this.app.post('/api/data/aggregated', async (c) => {
            await this.initPromise;

            // Rate limit
            try {
                const rl = await this.aggregationLimiter.check(c.req.raw);
                if (!rl.ok) {
                    const retryAfter = rl.retryAfterMs ? Math.ceil(rl.retryAfterMs / 1000) : undefined;
                    const headers: Record<string, string> = {};
                    if (retryAfter) headers['Retry-After'] = String(retryAfter);
                    return c.json({
                        success: false,
                        error: { code: 'RATE_LIMITED', message: 'Too many requests', retryAfter }
                    }, 429, headers);
                }
            } catch { }

            if (!this.aggregationService) {
                throw new Error('Aggregation service not initialized');
            }

            const body = await c.req.json().catch(() => ({}));
            if (!body.sources || !Array.isArray(body.sources) || body.sources.length === 0) {
                return c.json({ success: false, error: { code: 'MISSING_SOURCES', message: 'Sources array is required' } }, 400);
            }
            if (!body.resources || !Array.isArray(body.resources) || body.resources.length === 0) {
                return c.json({ success: false, error: { code: 'MISSING_RESOURCES', message: 'Resources array is required' } }, 400);
            }

            const options: any = {
                sources: body.sources,
                resources: body.resources,
                filters: body.filters,
                fields: body.fields,
                rules: body.rules,
                format: body.format || 'table',
                ttlSeconds: body.ttlSeconds ? Math.max(1, Math.min(3600, body.ttlSeconds)) : 60
            };

            const start = Date.now();
            try {
                const result = body.forceRefresh
                    ? await this.aggregationService.refreshData(options)
                    : await this.aggregationService.aggregate(options);

                const processingTime = Date.now() - start;
                await AuditService.logEvent({
                    action: 'api.data_aggregation_post',
                    resource: 'aggregation_api',
                    details: { sources: options.sources, resources: options.resources, totalRecords: Array.isArray(result.data) ? result.data.length : 1, partial: result.meta.partial, cacheHit: result.meta.cache.hit, processingTime, method: 'POST' },
                    success: true
                });
                return c.json({ success: true, data: result.data, meta: { ...result.meta, requestTime: processingTime, timestamp: new Date().toISOString() } });
            } catch (error: any) {
                const processingTime = Date.now() - start;
                const errorMessage = error?.message || 'Unknown error';
                try {
                    await AuditService.logEvent({ action: 'api.data_aggregation_post', resource: 'aggregation_api', details: { error: errorMessage, processingTime, method: 'POST' }, success: false, errorMessage });
                } catch { }
                return c.json({ success: false, error: { message: 'Data aggregation failed', code: 'AGGREGATION_ERROR', details: { error: errorMessage, processingTime, timestamp: new Date().toISOString() } } }, 500);
            }
        });

        // Internal audit query (admin/internal only via header)
        this.app.get('/api/internal/audit', async (c) => {
            await this.initPromise;

            if (!this.auditQueryHandler) {
                throw new Error('Audit query handler not initialized');
            }

            const ctx = (c as any).requestContext;
            const response = await this.auditQueryHandler.handle(c.req.raw, {
                requestId: ctx.rid,
                userId: ctx.userId,
                tenantId: ctx.tenantId
            });

            return this.convertHonoResponse(c, response);
        });

        // OpenAPI route
        this.app.get('/api/openapi', async (c) => {
            const ctx = (c as any).requestContext;
            const response = await createOpenAPIHandler(ctx.rid);
            return this.convertHonoResponse(c, response);
        });

        // Metrics route (if enabled) - standardized to /api/metrics using prom-client
        if (this.config.observability.metrics.enabled) {
            this.app.get('/api/metrics', async (c) => {
                // Ensure production metrics are initialized
                getProductionMetrics();
                const body = await register.metrics();
                return c.text(body, 200, {
                    'content-type': 'text/plain; version=0.0.4; charset=utf-8',
                    'cache-control': 'no-cache, no-store, must-revalidate'
                });
            });

            // Backward-compatibility: redirect old/custom path to /api/metrics
            const customPath = this.config.observability.metrics.path;
            if (customPath && customPath !== '/api/metrics') {
                this.app.get(customPath, (c) => c.redirect('/api/metrics', 308));
            }
        }

        // Root route
        this.app.get('/', (c) => {
            return c.json({
                service: 'AI-BOS BFF Standalone',
                version: '1.0.0',
                status: 'running',
                endpoints: {
                    health: '/api/health',
                    openapi: '/api/openapi',
                    resources: '/api/erp/resource/{doctype}',
                    methods: '/api/erp/method',
                    upload: '/api/erp/upload',
                    metrics: '/api/metrics'
                }
            });
        });
    }

    private setupErrorHandling(): void {
        this.app.onError((err, c) => {
            const ctx = (c as any).requestContext;
            const rid = ctx?.rid || 'unknown';

            console.error(`[${rid}] Unhandled error:`, err);

            return c.json({
                rid,
                status: 'error',
                error: {
                    code: 'INTERNAL_ERROR',
                    message: 'Internal server error'
                }
            }, 500);
        });

        this.app.notFound((c) => {
            const ctx = (c as any).requestContext;
            const rid = ctx?.rid || 'unknown';

            return c.json({
                rid,
                status: 'error',
                error: {
                    code: 'NOT_FOUND',
                    message: `Endpoint ${c.req.path} not found`
                }
            }, 404);
        });
    }

    private convertHonoResponse(c: any, response: Response): Response {
        // Copy headers from core response
        for (const [key, value] of response.headers.entries()) {
            c.res.headers.set(key, value);
        }

        return new Response(response.body, {
            status: response.status,
            headers: c.res.headers
        });
    }

    getApp(): Hono {
        return this.app;
    }

    async start(port: number = 3001): Promise<void> {
        const { serve } = await import('@hono/node-server');

        console.log(`🚀 AI-BOS BFF Standalone Server starting on port ${port}`);
        console.log(`📚 OpenAPI documentation: http://localhost:${port}/openapi`);
        console.log(`🏥 Health check: http://localhost:${port}/health`);

        const server = serve({
            fetch: this.app.fetch,
            port
        });

        // Setup graceful shutdown (cast to compatible type)
        setupGracefulShutdown(server as any, [
            async () => {
                console.log('🔄 Closing BFF application gracefully');
                // Add any cleanup logic here
            }
        ]);

        console.log(`✅ Graceful shutdown handlers registered`);

        // Initialize WebSocket server (Phase 3)
        if ((process.env['WEBSOCKET_ENABLED'] || 'true') !== 'false') {
            const { WebSocketServer } = await import('ws');
            const wss = new WebSocketServer({ server } as any);
            const core: any = await import('@aibos/bff-core');
            const wsService = new core.WebSocketService(wss, {
                authenticate: core.defaultWebSocketAuthenticator,
                maxConnections: Number.parseInt(process.env['WEBSOCKET_MAX_CONNECTIONS'] || '1000', 10),
                heartbeatIntervalMs: Number.parseInt(process.env['WEBSOCKET_HEARTBEAT_INTERVAL'] || '30000', 10)
            });
            console.log('📡 WebSocket server initialized at /ws (shared upgrade)');
            (this as any).wsService = wsService;
            try { core.registerGlobalWebSocketService(wsService); } catch { }
        }

        // Schedule simple audit retention once server is up (optional)
        try {
            const maxDays = parseInt(process.env['AUDIT_RETENTION_DAYS'] || '30', 10);
            const run = async () => {
                try {
                    const deleted = await (await import('@aibos/bff-core')).AuditService.enforceRetention(maxDays);
                    console.log(`🧹 Audit retention deleted ${deleted} rows (> ${maxDays} days)`);
                } catch (e: any) {
                    console.warn('Audit retention failed:', e?.message || e);
                }
            };

            setTimeout(run, 15000);
            const dayMs = 24 * 60 * 60 * 1000;
            const jitter = Math.floor(Math.random() * 60) * 60 * 1000;
            setInterval(run, dayMs + jitter);
        } catch { }
    }
}

// Export default for easy imports
export default BFFStandaloneServer;

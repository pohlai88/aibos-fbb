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
    createOpenAPIHandler,
    createKVStore,
    extractRequestId
} from '@aibos/bff-core';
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
    private initPromise?: Promise<void>;

    constructor(config: BFFConfig) {
        this.config = config;
        this.app = new Hono();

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

            // Store context for route handlers
            (c as any).requestContext = { rid, userId, tenantId, startTime };

            await next();

            const duration = Date.now() - startTime;
            console.log(`[${rid}] ${c.req.method} ${c.req.path} - ${c.res.status} (${duration}ms)`);
        });
    }

    private setupRoutes(): void {
        // Resource routes
        this.app.get('/erp/resource/:doctype', async (c) => {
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
        this.app.post('/erp/method', async (c) => {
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
        this.app.post('/erp/upload', async (c) => {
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
        this.app.get('/health', async (c) => {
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

        // OpenAPI route
        this.app.get('/openapi', async (c) => {
            const ctx = (c as any).requestContext;
            const response = await createOpenAPIHandler(ctx.rid);
            return this.convertHonoResponse(c, response);
        });

        // Metrics route (if enabled)
        if (this.config.observability.metrics.enabled) {
            this.app.get(this.config.observability.metrics.path, async (c) => {
                const { getMetricsRegistry } = await import('@aibos/bff-core');
                const registry = getMetricsRegistry();
                const prometheusFormat = registry.getPrometheusFormat();

                return c.text(prometheusFormat, 200, {
                    'content-type': 'text/plain; version=0.0.4; charset=utf-8',
                    'cache-control': 'no-cache, no-store, must-revalidate'
                });
            });
        }

        // Root route
        this.app.get('/', (c) => {
            return c.json({
                service: 'AI-BOS BFF Standalone',
                version: '1.0.0',
                status: 'running',
                endpoints: {
                    health: '/health',
                    openapi: '/openapi',
                    resources: '/erp/resource/{doctype}',
                    methods: '/erp/method',
                    upload: '/erp/upload',
                    metrics: this.config.observability.metrics.path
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
    }
}

// Export default for easy imports
export default BFFStandaloneServer;

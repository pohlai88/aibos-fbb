/**
 * Production Metrics Configuration
 * Comprehensive observability for production deployment
 */

import { register, collectDefaultMetrics, Counter, Histogram, Gauge } from 'prom-client';

export interface ProductionMetricsConfig {
    enabled: boolean;
    prefix: string;
    defaultLabels: Record<string, string>;
    collectInterval?: number;
    gcMetrics?: boolean;
    eventLoopMetrics?: boolean;
}

/**
 * Production metrics collector
 */
export class ProductionMetrics {
    private config: ProductionMetricsConfig;
    private metricsInitialized = false;

    // HTTP Metrics
    public readonly httpRequestsTotal: Counter<string>;
    public readonly httpRequestDuration: Histogram<string>;
    public readonly httpRequestSize: Histogram<string>;
    public readonly httpResponseSize: Histogram<string>;

    // BFF-specific Metrics
    public readonly rateLimitDrops: Counter<string>;
    public readonly circuitBreakerState: Gauge<string>;
    public readonly idempotencyHits: Counter<string>;
    public readonly erpRequestsTotal: Counter<string>;
    public readonly erpRequestDuration: Histogram<string>;
    public readonly cacheHits: Counter<string>;
    public readonly cacheMisses: Counter<string>;

    // System Metrics
    public readonly eventLoopLag: Gauge<string>;
    public readonly heapUsed: Gauge<string>;
    public readonly heapTotal: Gauge<string>;
    public readonly activeHandles: Gauge<string>;

    // Upload Metrics
    public readonly uploadValidationFailures: Counter<string>;
    public readonly uploadSize: Histogram<string>;
    public readonly uploadDuration: Histogram<string>;

    constructor(config: ProductionMetricsConfig) {
        this.config = config;

        // Set default labels
        register.setDefaultLabels(config.defaultLabels);

        // Initialize HTTP metrics
        this.httpRequestsTotal = new Counter({
            name: `${config.prefix}http_requests_total`,
            help: 'Total number of HTTP requests',
            labelNames: ['method', 'route_template', 'status_class']
        });

        this.httpRequestDuration = new Histogram({
            name: `${config.prefix}http_request_duration_seconds`,
            help: 'HTTP request duration in seconds',
            labelNames: ['method', 'route_template', 'status_class'],
            buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]
        });

        this.httpRequestSize = new Histogram({
            name: `${config.prefix}http_request_size_bytes`,
            help: 'HTTP request size in bytes',
            labelNames: ['method', 'route_template'],
            buckets: [100, 1000, 10000, 100000, 1000000, 10000000]
        });

        this.httpResponseSize = new Histogram({
            name: `${config.prefix}http_response_size_bytes`,
            help: 'HTTP response size in bytes',
            labelNames: ['method', 'route_template', 'status_class'],
            buckets: [100, 1000, 10000, 100000, 1000000, 10000000]
        });

        // Initialize BFF-specific metrics
        this.rateLimitDrops = new Counter({
            name: `${config.prefix}rate_limit_drops_total`,
            help: 'Total number of requests dropped by rate limiter',
            labelNames: ['route_template', 'key_type']
        });

        this.circuitBreakerState = new Gauge({
            name: `${config.prefix}circuit_breaker_state`,
            help: 'Circuit breaker state (0=closed, 1=half-open, 2=open)',
            labelNames: ['service']
        });

        this.idempotencyHits = new Counter({
            name: `${config.prefix}idempotency_hits_total`,
            help: 'Total number of idempotency key hits',
            labelNames: ['route_template']
        });

        this.erpRequestsTotal = new Counter({
            name: `${config.prefix}erp_requests_total`,
            help: 'Total number of ERP requests',
            labelNames: ['method', 'status_class']
        });

        this.erpRequestDuration = new Histogram({
            name: `${config.prefix}erp_request_duration_seconds`,
            help: 'ERP request duration in seconds',
            labelNames: ['method', 'status_class'],
            buckets: [0.1, 0.5, 1, 2.5, 5, 10, 30]
        });

        this.cacheHits = new Counter({
            name: `${config.prefix}cache_hits_total`,
            help: 'Total number of cache hits',
            labelNames: ['cache_type']
        });

        this.cacheMisses = new Counter({
            name: `${config.prefix}cache_misses_total`,
            help: 'Total number of cache misses',
            labelNames: ['cache_type']
        });

        // Initialize system metrics
        this.eventLoopLag = new Gauge({
            name: `${config.prefix}event_loop_lag_seconds`,
            help: 'Event loop lag in seconds'
        });

        this.heapUsed = new Gauge({
            name: `${config.prefix}nodejs_heap_size_used_bytes`,
            help: 'Used heap size in bytes'
        });

        this.heapTotal = new Gauge({
            name: `${config.prefix}nodejs_heap_size_total_bytes`,
            help: 'Total heap size in bytes'
        });

        this.activeHandles = new Gauge({
            name: `${config.prefix}nodejs_active_handles`,
            help: 'Number of active handles'
        });

        // Initialize upload metrics
        this.uploadValidationFailures = new Counter({
            name: `${config.prefix}upload_validation_failures_total`,
            help: 'Total number of upload validation failures',
            labelNames: ['reason']
        });

        this.uploadSize = new Histogram({
            name: `${config.prefix}upload_size_bytes`,
            help: 'Upload file size in bytes',
            buckets: [1000, 10000, 100000, 1000000, 10000000, 50000000]
        });

        this.uploadDuration = new Histogram({
            name: `${config.prefix}upload_duration_seconds`,
            help: 'Upload processing duration in seconds',
            buckets: [0.1, 0.5, 1, 5, 10, 30, 60]
        });
    }

    /**
     * Initialize default metrics collection
     */
    initializeDefaultMetrics(): void {
        if (this.metricsInitialized) return;

        // Collect default Node.js metrics
        collectDefaultMetrics({
            register,
            prefix: this.config.prefix,
            gcDurationBuckets: [0.001, 0.01, 0.1, 1, 2, 5],
            eventLoopMonitoringPrecision: this.config.collectInterval || 10
        });

        // Start custom metrics collection
        this.startEventLoopMonitoring();
        this.startMemoryMonitoring();
        this.startHandleMonitoring();

        this.metricsInitialized = true;
    }

    /**
     * Start event loop lag monitoring
     */
    private startEventLoopMonitoring(): void {
        if (!this.config.eventLoopMetrics) return;

        const start = process.hrtime.bigint();

        const measureLag = () => {
            const delta = process.hrtime.bigint() - start;
            const lagMs = Number(delta) / 1000000; // Convert to milliseconds
            this.eventLoopLag.set(lagMs / 1000); // Convert to seconds

            setImmediate(() => {
                setTimeout(measureLag, this.config.collectInterval || 5000);
            });
        };

        measureLag();
    }

    /**
     * Start memory monitoring
     */
    private startMemoryMonitoring(): void {
        const updateMemoryMetrics = () => {
            const memUsage = process.memoryUsage();
            this.heapUsed.set(memUsage.heapUsed);
            this.heapTotal.set(memUsage.heapTotal);
        };

        updateMemoryMetrics();
        setInterval(updateMemoryMetrics, this.config.collectInterval || 10000);
    }

    /**
     * Start handle monitoring
     */
    private startHandleMonitoring(): void {
        const updateHandleMetrics = () => {
            // @ts-ignore - process._getActiveHandles is internal but useful for monitoring
            const handles = process._getActiveHandles?.()?.length || 0;
            this.activeHandles.set(handles);
        };

        updateHandleMetrics();
        setInterval(updateHandleMetrics, this.config.collectInterval || 15000);
    }

    /**
     * Record HTTP request
     */
    recordHttpRequest(method: string, routeTemplate: string, statusCode: number, durationMs: number, requestSize?: number, responseSize?: number): void {
        const statusClass = `${Math.floor(statusCode / 100)}xx`;

        this.httpRequestsTotal.inc({ method, route_template: routeTemplate, status_class: statusClass });
        this.httpRequestDuration.observe({ method, route_template: routeTemplate, status_class: statusClass }, durationMs / 1000);

        if (requestSize !== undefined) {
            this.httpRequestSize.observe({ method, route_template: routeTemplate }, requestSize);
        }

        if (responseSize !== undefined) {
            this.httpResponseSize.observe({ method, route_template: routeTemplate, status_class: statusClass }, responseSize);
        }
    }

    /**
     * Record ERP request
     */
    recordErpRequest(method: string, statusCode: number, durationMs: number): void {
        const statusClass = `${Math.floor(statusCode / 100)}xx`;

        this.erpRequestsTotal.inc({ method, status_class: statusClass });
        this.erpRequestDuration.observe({ method, status_class: statusClass }, durationMs / 1000);
    }

    /**
     * Record rate limit drop
     */
    recordRateLimitDrop(routeTemplate: string, keyType: string): void {
        this.rateLimitDrops.inc({ route_template: routeTemplate, key_type: keyType });
    }

    /**
     * Record circuit breaker state
     */
    recordCircuitBreakerState(service: string, state: 'CLOSED' | 'HALF_OPEN' | 'OPEN'): void {
        const stateValue = state === 'CLOSED' ? 0 : state === 'HALF_OPEN' ? 1 : 2;
        this.circuitBreakerState.set({ service }, stateValue);
    }

    /**
     * Record cache operation
     */
    recordCacheOperation(type: 'hit' | 'miss', cacheType: string): void {
        if (type === 'hit') {
            this.cacheHits.inc({ cache_type: cacheType });
        } else {
            this.cacheMisses.inc({ cache_type: cacheType });
        }
    }

    /**
     * Record upload metrics
     */
    recordUpload(sizeBytes: number, durationMs: number, validationFailure?: string): void {
        this.uploadSize.observe(sizeBytes);
        this.uploadDuration.observe(durationMs / 1000);

        if (validationFailure) {
            this.uploadValidationFailures.inc({ reason: validationFailure });
        }
    }

    /**
     * Get metrics in Prometheus format
     */
    async getMetrics(): Promise<string> {
        return await register.metrics();
    }

    /**
     * Clear all metrics (use with caution)
     */
    clearMetrics(): void {
        register.clear();
    }
}

/**
 * Create production metrics instance
 */
export function createProductionMetrics(config?: Partial<ProductionMetricsConfig>): ProductionMetrics {
    const fullConfig: ProductionMetricsConfig = {
        enabled: true,
        prefix: 'bff_',
        defaultLabels: {
            service: 'bff-core',
            environment: process.env['NODE_ENV'] || 'production',
            version: process.env['npm_package_version'] || '1.0.0'
        },
        collectInterval: 10000,
        gcMetrics: true,
        eventLoopMetrics: true,
        ...config
    };

    const metrics = new ProductionMetrics(fullConfig);

    if (fullConfig.enabled) {
        metrics.initializeDefaultMetrics();
    }

    return metrics;
}

/**
 * Singleton metrics instance for production use
 */
let productionMetricsInstance: ProductionMetrics | null = null;

export function getProductionMetrics(): ProductionMetrics {
    if (!productionMetricsInstance) {
        productionMetricsInstance = createProductionMetrics({
            enabled: process.env['METRICS_ENABLED'] !== 'false',
            prefix: process.env['METRICS_PREFIX'] || 'bff_',
            defaultLabels: {
                service: 'bff-core',
                environment: process.env['NODE_ENV'] || 'production',
                version: process.env['npm_package_version'] || '1.0.0'
            }
        });
    }

    return productionMetricsInstance;
}

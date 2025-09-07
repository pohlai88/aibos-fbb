import client from 'prom-client';
import type { ObservabilityConfig } from '@aibos/bff-types';

export interface MetricsConfig {
    enabled: boolean;
    path: string;
    defaultLabels: Record<string, string>;
    serviceName: string;
    environment: string;
    version: string;
}

export class MetricsCollector {
    private registry: client.Registry;
    private config: MetricsConfig;

    // Core HTTP metrics
    private httpRequestsTotal!: client.Counter<string>;
    private httpRequestDuration!: client.Histogram<string>;

    // BFF specific metrics
    private circuitBreakerState!: client.Gauge<string>;
    private circuitBreakerTrips!: client.Counter<string>;
    private rateLimitHits!: client.Counter<string>;
    private cacheOperations!: client.Counter<string>;
    private bulkheadQueue!: client.Gauge<string>;
    private bulkheadActive!: client.Gauge<string>;

    // Upstream metrics
    private upstreamRequests!: client.Counter<string>;
    private upstreamDuration!: client.Histogram<string>;
    private upstreamErrors!: client.Counter<string>;

    // System metrics
    private memoryUsage!: client.Gauge<string>;
    private eventLoopLag!: client.Histogram<string>;

    constructor(config: MetricsConfig) {
        this.config = config;
        this.registry = new client.Registry();

        // Use centralized metrics coordinator to prevent conflicts
        import('./metrics-coordinator.js').then(({ initializeDefaultMetricsOnce }) => {
            initializeDefaultMetricsOnce('nodejs_');
        }).catch(() => {
            console.debug('Metrics coordinator failed in AdvancedMetrics');
        });

        this.setupMetrics();
        this.startSystemMetricsCollection();
    }

    private setupMetrics(): void {
        const commonLabels = ['service', 'environment', 'version'];
        const labelValues = {
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version
        };

        // HTTP Request metrics
        this.httpRequestsTotal = new client.Counter({
            name: 'bff_http_requests_total',
            help: 'Total number of HTTP requests',
            labelNames: [...commonLabels, 'method', 'route', 'status'],
            registers: [this.registry]
        });

        this.httpRequestDuration = new client.Histogram({
            name: 'bff_http_request_duration_seconds',
            help: 'HTTP request duration in seconds',
            labelNames: [...commonLabels, 'method', 'route'],
            buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
            registers: [this.registry]
        });

        // Circuit breaker metrics
        this.circuitBreakerState = new client.Gauge({
            name: 'bff_circuit_breaker_state',
            help: 'Circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN)',
            labelNames: [...commonLabels, 'downstream'],
            registers: [this.registry]
        });

        this.circuitBreakerTrips = new client.Counter({
            name: 'bff_circuit_breaker_trips_total',
            help: 'Total number of circuit breaker trips',
            labelNames: [...commonLabels, 'downstream'],
            registers: [this.registry]
        });

        // Rate limiting metrics
        this.rateLimitHits = new client.Counter({
            name: 'bff_rate_limit_hits_total',
            help: 'Total number of rate limit hits',
            labelNames: [...commonLabels, 'endpoint', 'key_type'],
            registers: [this.registry]
        });

        // Cache metrics
        this.cacheOperations = new client.Counter({
            name: 'bff_cache_operations_total',
            help: 'Total number of cache operations',
            labelNames: [...commonLabels, 'operation', 'result'],
            registers: [this.registry]
        });

        // Bulkhead metrics
        this.bulkheadQueue = new client.Gauge({
            name: 'bff_bulkhead_queue_size',
            help: 'Current bulkhead queue size',
            labelNames: [...commonLabels, 'downstream'],
            registers: [this.registry]
        });

        this.bulkheadActive = new client.Gauge({
            name: 'bff_bulkhead_active_requests',
            help: 'Current number of active requests in bulkhead',
            labelNames: [...commonLabels, 'downstream'],
            registers: [this.registry]
        });

        // Upstream metrics
        this.upstreamRequests = new client.Counter({
            name: 'bff_upstream_requests_total',
            help: 'Total number of upstream requests',
            labelNames: [...commonLabels, 'upstream', 'operation', 'status'],
            registers: [this.registry]
        });

        this.upstreamDuration = new client.Histogram({
            name: 'bff_upstream_request_duration_seconds',
            help: 'Upstream request duration in seconds',
            labelNames: [...commonLabels, 'upstream', 'operation'],
            buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
            registers: [this.registry]
        });

        this.upstreamErrors = new client.Counter({
            name: 'bff_upstream_errors_total',
            help: 'Total number of upstream errors',
            labelNames: [...commonLabels, 'upstream', 'operation', 'error_type'],
            registers: [this.registry]
        });

        // System metrics
        this.memoryUsage = new client.Gauge({
            name: 'bff_memory_usage_bytes',
            help: 'Memory usage in bytes',
            labelNames: [...commonLabels, 'type'],
            registers: [this.registry]
        });

        this.eventLoopLag = new client.Histogram({
            name: 'bff_event_loop_lag_seconds',
            help: 'Event loop lag in seconds',
            labelNames: commonLabels,
            buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1],
            registers: [this.registry]
        });
    }

    private startSystemMetricsCollection(): void {
        // Collect memory metrics every 30 seconds
        setInterval(() => {
            const usage = process.memoryUsage();
            const labels = {
                service: this.config.serviceName,
                environment: this.config.environment,
                version: this.config.version
            };

            this.memoryUsage.set({ ...labels, type: 'rss' }, usage.rss);
            this.memoryUsage.set({ ...labels, type: 'heap_used' }, usage.heapUsed);
            this.memoryUsage.set({ ...labels, type: 'heap_total' }, usage.heapTotal);
            this.memoryUsage.set({ ...labels, type: 'external' }, usage.external);
        }, 30000);

        // Collect event loop lag every 10 seconds
        setInterval(() => {
            const start = process.hrtime.bigint();
            setImmediate(() => {
                const lag = Number(process.hrtime.bigint() - start) / 1e9;
                this.eventLoopLag.observe({
                    service: this.config.serviceName,
                    environment: this.config.environment,
                    version: this.config.version
                }, lag);
            });
        }, 10000);
    }

    // Public methods for recording metrics
    startTimer(route: string, method: string): () => void {
        return this.httpRequestDuration.startTimer({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            method,
            route
        });
    }

    recordRequest(method: string, route: string, status: number): void {
        this.httpRequestsTotal.inc({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            method,
            route,
            status: status.toString()
        });
    }

    recordCircuitBreakerState(downstream: string, state: 'CLOSED' | 'HALF_OPEN' | 'OPEN'): void {
        const stateValue = state === 'CLOSED' ? 0 : state === 'HALF_OPEN' ? 1 : 2;
        this.circuitBreakerState.set({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            downstream
        }, stateValue);
    }

    recordCircuitBreakerTrip(downstream: string): void {
        this.circuitBreakerTrips.inc({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            downstream
        });
    }

    recordRateLimitHit(endpoint: string, keyType: string): void {
        this.rateLimitHits.inc({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            endpoint,
            key_type: keyType
        });
    }

    recordCacheOperation(operation: 'get' | 'set' | 'del', result: 'hit' | 'miss' | 'error'): void {
        this.cacheOperations.inc({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            operation,
            result
        });
    }

    recordUpstreamRequest(upstream: string, operation: string, status: number, duration: number): void {
        this.upstreamRequests.inc({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            upstream,
            operation,
            status: status.toString()
        });

        this.upstreamDuration.observe({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            upstream,
            operation
        }, duration / 1000); // Convert to seconds
    }

    recordUpstreamError(upstream: string, operation: string, errorType: string): void {
        this.upstreamErrors.inc({
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            upstream,
            operation,
            error_type: errorType
        });
    }

    updateBulkheadMetrics(downstream: string, queueSize: number, activeRequests: number): void {
        const labels = {
            service: this.config.serviceName,
            environment: this.config.environment,
            version: this.config.version,
            downstream
        };

        this.bulkheadQueue.set(labels, queueSize);
        this.bulkheadActive.set(labels, activeRequests);
    }

    async getMetrics(): Promise<string> {
        return await this.registry.metrics();
    }

    getRegistry(): client.Registry {
        return this.registry;
    }
}

export function createMetricsHandler(collector: MetricsCollector) {
    return async (request: Request, context: { requestId: string }): Promise<Response> => {
        try {
            const metrics = await collector.getMetrics();

            return new Response(metrics, {
                status: 200,
                headers: {
                    'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
                    'X-Request-ID': context.requestId
                }
            });
        } catch (error) {
            return new Response('# Metrics collection failed\n', {
                status: 500,
                headers: {
                    'Content-Type': 'text/plain',
                    'X-Request-ID': context.requestId
                }
            });
        }
    };
}

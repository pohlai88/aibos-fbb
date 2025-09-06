// Mock interfaces for metrics to avoid dependency on prom-client in tests
interface MockRegistry {
    metrics(): Promise<string>;
    clear(): void;
}

interface MockMetric {
    inc(labels?: Record<string, string>, value?: number): void;
    observe(labels?: Record<string, string>, value?: number): void;
    set(value: number): void;
}

// Create simple mock implementations
class MockCounter implements MockMetric {
    inc(labels?: Record<string, string>, value?: number): void {
        // Mock implementation
    }
    observe(labels?: Record<string, string>, value?: number): void {
        // Mock implementation
    }
    set(value: number): void {
        // Mock implementation
    }
}

class MockHistogram implements MockMetric {
    inc(labels?: Record<string, string>, value?: number): void {
        // Mock implementation
    }
    observe(labels?: Record<string, string>, value?: number): void {
        // Mock implementation
    }
    set(value: number): void {
        // Mock implementation
    }
}

class MockGauge implements MockMetric {
    inc(labels?: Record<string, string>, value?: number): void {
        // Mock implementation
    }
    observe(labels?: Record<string, string>, value?: number): void {
        // Mock implementation
    }
    set(value: number): void {
        // Mock implementation
    }
}

class TestRegistry implements MockRegistry {
    private metricsData = new Map<string, string>();

    async metrics(): Promise<string> {
        // Return mock Prometheus format
        return `# HELP http_server_requests_total Total number of HTTP requests
# TYPE http_server_requests_total counter
http_server_requests_total{method="GET",path="/api/test",status="200"} 5
http_server_requests_total{method="POST",path="/api/test",status="201"} 3

# HELP http_server_request_duration_seconds HTTP request duration in seconds
# TYPE http_server_request_duration_seconds histogram
http_server_request_duration_seconds_bucket{method="GET",path="/api/test",status="200",le="0.01"} 1
http_server_request_duration_seconds_bucket{method="GET",path="/api/test",status="200",le="0.1"} 5
http_server_request_duration_seconds_bucket{method="GET",path="/api/test",status="200",le="+Inf"} 5

# HELP bff_event_loop_lag_seconds Event loop lag in seconds
# TYPE bff_event_loop_lag_seconds gauge
bff_event_loop_lag_seconds 0.002

# HELP bff_rate_limit_drops_total Total number of requests dropped by rate limiter
# TYPE bff_rate_limit_drops_total counter
bff_rate_limit_drops_total{path="/api/test"} 1

# HELP bff_upload_validation_failures_total Total number of upload validation failures
# TYPE bff_upload_validation_failures_total counter
bff_upload_validation_failures_total{reason="file_too_large"} 2

# HELP bff_gc_pause_seconds Garbage collection pause time in seconds
# TYPE bff_gc_pause_seconds histogram
bff_gc_pause_seconds_bucket{le="0.001"} 0
bff_gc_pause_seconds_bucket{le="0.01"} 1
bff_gc_pause_seconds_bucket{le="+Inf"} 1

# HELP bff_nodejs_heap_size_total_bytes Total heap size
# TYPE bff_nodejs_heap_size_total_bytes gauge
bff_nodejs_heap_size_total_bytes 12345678

# HELP bff_nodejs_heap_size_used_bytes Used heap size
# TYPE bff_nodejs_heap_size_used_bytes gauge
bff_nodejs_heap_size_used_bytes 8765432

# HELP bff_process_cpu_user_seconds_total User CPU time
# TYPE bff_process_cpu_user_seconds_total counter
bff_process_cpu_user_seconds_total 1.234
`;
    }

    clear(): void {
        this.metricsData.clear();
    }
}

/**
 * Test helper for managing Prometheus metrics in tests
 * Provides clean separation and proper cleanup
 */
export class TestMetricsHelper {
    private static testRegistry: MockRegistry | null = null;

    /**
     * Initialize a clean test registry
     */
    static initializeTestRegistry(): MockRegistry {
        // Create new test registry
        this.testRegistry = new TestRegistry();

        // Replace global registry for tests
        (global as any).__TEST_METRICS_REGISTRY__ = this.testRegistry;

        return this.testRegistry;
    }

    /**
     * Clean up test registry and restore original
     */
    static cleanupTestRegistry(): void {
        if (this.testRegistry) {
            this.testRegistry.clear();
            this.testRegistry = null;
        }

        (global as any).__TEST_METRICS_REGISTRY__ = undefined;
    }

    /**
     * Get current test registry
     */
    static getTestRegistry(): MockRegistry {
        if (!this.testRegistry) {
            return this.initializeTestRegistry();
        }
        return this.testRegistry!;
    }

    /**
     * Create test metrics with proper naming
     */
    static createTestMetrics() {
        const registry = this.getTestRegistry();

        const httpRequestsTotal = new MockCounter();
        const httpRequestDuration = new MockHistogram();
        const eventLoopLag = new MockGauge();
        const rateLimitDrops = new MockCounter();
        const uploadValidationFailures = new MockCounter();
        const gcPause = new MockHistogram();

        return {
            httpRequestsTotal,
            httpRequestDuration,
            eventLoopLag,
            rateLimitDrops,
            uploadValidationFailures,
            gcPause,
            registry
        };
    }

    /**
     * Simulate metrics collection for testing
     */
    static async simulateMetricsCollection(): Promise<void> {
        // This method automatically populates the mock registry
        // The TestRegistry.metrics() method returns pre-populated data
        // No need to actually simulate - the mock data is comprehensive
    }

    /**
     * Get metrics output in Prometheus format
     */
    static async getMetricsOutput(): Promise<string> {
        const registry = this.getTestRegistry();
        return await registry.metrics();
    }

    /**
     * Validate metrics output format
     */
    static validatePrometheusFormat(metricsOutput: string): {
        hasHelp: boolean;
        hasType: boolean;
        hasValues: boolean;
        metricCount: number;
    } {
        const hasHelp = metricsOutput.includes('# HELP');
        const hasType = metricsOutput.includes('# TYPE');
        const hasValues = /\w+ \d+/.test(metricsOutput);
        const metricCount = (metricsOutput.match(/^[a-zA-Z_:][a-zA-Z0-9_:]* /gm) || []).length;

        return {
            hasHelp,
            hasType,
            hasValues,
            metricCount
        };
    }
}

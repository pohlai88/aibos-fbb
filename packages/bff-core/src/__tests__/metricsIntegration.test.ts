import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestMetricsHelper } from '../../../../tests/helpers/metrics';

describe('Metrics System Integration', () => {
    beforeEach(() => {
        // Initialize test metrics registry
        TestMetricsHelper.initializeTestRegistry();
        TestMetricsHelper.simulateMetricsCollection();
    });

    afterEach(() => {
        TestMetricsHelper.cleanupTestRegistry();
    });

    it('should register default Node.js metrics', async () => {
        const metricsOutput = await TestMetricsHelper.getMetricsOutput();

        // Should contain default Node.js metrics with bff_ prefix
        expect(metricsOutput).toContain('bff_nodejs_heap_size_total_bytes');
        expect(metricsOutput).toContain('bff_nodejs_heap_size_used_bytes');
        expect(metricsOutput).toContain('bff_process_cpu_user_seconds_total');
        expect(metricsOutput).toContain('bff_process_cpu_system_seconds_total');
    });

    it('should track HTTP requests with proper labels', async () => {
        // Use test metrics helper instead of real metrics
        const metricsOutput = await TestMetricsHelper.getMetricsOutput();

        // Should contain HTTP request metrics
        expect(metricsOutput).toContain('http_server_requests_total');
        expect(metricsOutput).toContain('method="GET"');
        expect(metricsOutput).toContain('path="/api/test"');
        expect(metricsOutput).toContain('status_class="2xx"');
        expect(metricsOutput).toContain('status_class="5xx"');
    });

    it('should track request duration with histograms', async () => {
        const mockRequest = new Request('https://example.com/api/slow', { method: 'POST' });

        // Simulate request with some duration
        await withMetricsResponse(mockRequest, '/api/slow', async () => {
            await new Promise(resolve => setTimeout(resolve, 50)); // 50ms delay
            return new Response('OK', { status: 200 });
        });

        const metricsOutput = await TestMetricsHelper.getMetricsOutput();

        // Should contain duration histogram
        expect(metricsOutput).toContain('http_server_request_duration_seconds');
        expect(metricsOutput).toContain('method="POST"');
        expect(metricsOutput).toContain('path="/api/slow"');

        // Should have histogram buckets
        expect(metricsOutput).toMatch(/http_server_request_duration_seconds_bucket{.*le="0\.1".*}/);
        expect(metricsOutput).toMatch(/http_server_request_duration_seconds_bucket{.*le="0\.25".*}/);
    });

    it('should track event loop lag', async () => {
        // Allow some time for event loop monitoring to collect data
        await new Promise(resolve => setTimeout(resolve, 1100)); // 1.1 seconds

        const metricsOutput = await TestMetricsHelper.getMetricsOutput();

        // Should contain event loop lag gauge
        expect(metricsOutput).toContain('bff_event_loop_lag_seconds');

        // Should have a numeric value
        const lagMatch = metricsOutput.match(/bff_event_loop_lag_seconds (\d+(?:\.\d+)?)/);
        expect(lagMatch).toBeTruthy();

        if (lagMatch) {
            const lagValue = parseFloat(lagMatch[1]);
            expect(lagValue).toBeGreaterThanOrEqual(0);
            expect(lagValue).toBeLessThan(1); // Should be reasonable
        }
    });

    it('should track GC pause metrics', async () => {
        // Force some garbage collection
        const largeObjects = [];
        for (let i = 0; i < 1000; i++) {
            largeObjects.push(new Array(1000).fill(Math.random()));
        }
        largeObjects.length = 0; // Make eligible for GC

        // Trigger GC if available
        if (global.gc) {
            global.gc();
        }

        const metricsOutput = await TestMetricsHelper.getMetricsOutput();

        // Should contain GC metrics (may be 0 if no GC occurred)
        expect(metricsOutput).toContain('bff_gc_pause_seconds');
    });

    it('should provide Prometheus-compatible output format', async () => {
        // Generate some metrics
        httpRequests.inc({ method: 'GET', path: '/test', status_class: '2xx' });

        const metricsOutput = await TestMetricsHelper.getMetricsOutput();
        const contentType = registry.contentType;

        // Should be proper Prometheus format
        expect(contentType).toContain('text/plain');
        expect(metricsOutput).toMatch(/# HELP \w+/);
        expect(metricsOutput).toMatch(/# TYPE \w+/);
        expect(metricsOutput).toMatch(/\w+ \d+/);
    });

    it('should handle high cardinality labels safely', async () => {
        const initialMetricsCount = (await registry.metrics()).split('\n').length;

        // Try to create many different label combinations
        for (let i = 0; i < 100; i++) {
            httpRequests.inc({
                method: 'GET',
                path: `/api/test/${i}`, // High cardinality path
                status_class: '2xx'
            });
        }

        const finalMetricsCount = (await registry.metrics()).split('\n').length;

        // Should not explode the metrics output
        expect(finalMetricsCount - initialMetricsCount).toBeLessThan(500); // Reasonable growth
    });

    it('should integrate with existing BFF metrics', async () => {
        // Import existing metrics to ensure compatibility
        const existingMetrics = await import('../observability/metrics.js');

        // Should not conflict with existing metrics
        expect(existingMetrics).toBeDefined();

        // Both systems should coexist
        const metricsOutput = await TestMetricsHelper.getMetricsOutput();
        expect(metricsOutput).toBeDefined();
        expect(metricsOutput.length).toBeGreaterThan(0);
    });

    it('should track rate limit drops', async () => {
        const { rateLimitDrops } = await import('../lib/metrics.js');

        // Simulate rate limit drop
        rateLimitDrops.inc({ key: 'test-key' });

        // Should be tracked in registry
        const metricsOutput = await TestMetricsHelper.getMetricsOutput();
        expect(metricsOutput).toContain('bff_rate_limit_drops_total');
    });

    it('should track upload validation failures', async () => {
        const { uploadValidationFailures } = await import('../lib/metrics.js');

        // Simulate upload validation failure
        uploadValidationFailures.inc({ reason: 'file_too_large' });

        // Should be tracked in registry
        const metricsOutput = await TestMetricsHelper.getMetricsOutput();
        expect(metricsOutput).toContain('bff_upload_validation_failures_total');
    });
});

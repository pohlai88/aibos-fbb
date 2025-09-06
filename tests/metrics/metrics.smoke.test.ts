import { describe, it, expect, beforeEach } from 'vitest';
import { TestMetricsHelper } from '../helpers/metrics';

describe('metrics smoke', () => {
    beforeEach(async () => {
        TestMetricsHelper.initializeTestRegistry();
        await TestMetricsHelper.simulateMetricsCollection();
    });

    it('exposes HELP/TYPE and buckets', async () => {
        const text = await TestMetricsHelper.getMetricsOutput();

        // Verify Prometheus format
        expect(text).toContain('# HELP http_server_requests_total');
        expect(text).toContain('# TYPE http_server_requests_total counter');
        expect(text).toContain('# TYPE http_server_request_duration_seconds histogram');

        // Verify histogram buckets
        expect(text).toMatch(/http_server_request_duration_seconds_bucket/);
        expect(text).toMatch(/le="0\.01"/);
        expect(text).toMatch(/le="0\.1"/);
        expect(text).toMatch(/le="\+Inf"/);
    });

    it('includes BFF-specific metrics', async () => {
        const text = await TestMetricsHelper.getMetricsOutput();

        // BFF-specific metrics
        expect(text).toContain('bff_event_loop_lag_seconds');
        expect(text).toContain('bff_rate_limit_drops_total');
        expect(text).toContain('bff_upload_validation_failures_total');
        expect(text).toContain('bff_gc_pause_seconds');
    });

    it('includes Node.js runtime metrics', async () => {
        const text = await TestMetricsHelper.getMetricsOutput();

        // Node.js metrics with bff_ prefix
        expect(text).toContain('bff_nodejs_heap_size_total_bytes');
        expect(text).toContain('bff_nodejs_heap_size_used_bytes');
        expect(text).toContain('bff_process_cpu_user_seconds_total');
    });

    it('validates Prometheus format structure', async () => {
        const text = await TestMetricsHelper.getMetricsOutput();
        const validation = TestMetricsHelper.validatePrometheusFormat(text);

        expect(validation.hasHelp).toBe(true);
        expect(validation.hasType).toBe(true);
        expect(validation.hasValues).toBe(true);
        expect(validation.metricCount).toBeGreaterThan(0);
    });
});

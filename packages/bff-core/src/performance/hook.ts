import { DEFAULT_PERFORMANCE_THRESHOLDS, PerformanceMonitor } from './monitor';
import { httpMetricsAdapter } from '../observability/httpMetrics';
import { MetricsCollector } from '../observability/advancedMetrics';

// Create global performance monitor instance
const metricsConfig = {
    enabled: true,
    path: '/metrics',
    defaultLabels: {},
    serviceName: 'bff-core',
    environment: process.env['NODE_ENV'] || 'development',
    version: '1.0.0'
};

const metricsCollector = new MetricsCollector(metricsConfig);
const performanceMonitor = new PerformanceMonitor(metricsCollector, DEFAULT_PERFORMANCE_THRESHOLDS);

export interface RequestContext {
    requestId: string;
    tenantId?: string;
}

export const withPerfAlerts = <A extends RequestContext>(
    route: string,
    fn: (args: A) => Promise<{ status: number;[key: string]: any }>
) => async (args: A): Promise<{ status: number;[key: string]: any }> => {
    const t0 = performance.now();
    const res = await fn(args);
    const duration = performance.now() - t0;

    performanceMonitor.recordRequestLatency(route, duration, args.requestId);

    return res;
};

// Export the monitor for external use
export { performanceMonitor };

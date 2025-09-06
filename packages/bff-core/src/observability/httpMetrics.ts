export interface HttpMetrics {
    incRequest(labels: Record<string, string>): void;
    observeDuration(labels: Record<string, string>, ms: number): void;
    incError(labels: Record<string, string>): void;
}

export interface RequestContext {
    tenantId?: string;
    requestId: string;
}

export function withHttpMetrics<TArgs extends RequestContext>(
    metrics: HttpMetrics,
    route: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH",
    fn: (args: TArgs) => Promise<{ status: number;[key: string]: any }>
) {
    return async (args: TArgs): Promise<{ status: number;[key: string]: any }> => {
        const start = performance.now();
        const labels = {
            route,
            method,
            tenant: args.tenantId ?? "default"
        };

        metrics.incRequest(labels);

        try {
            const res = await fn(args);
            const duration = performance.now() - start;

            metrics.observeDuration({
                ...labels,
                status: String(res.status)
            }, duration);

            return res;
        } catch (e) {
            const duration = performance.now() - start;

            metrics.incError(labels);
            metrics.observeDuration({
                ...labels,
                status: "500"
            }, duration);

            throw e;
        }
    };
}

// Adapter to make existing bffMetrics compatible with HttpMetrics interface
import { bffMetrics } from './metrics';

export const httpMetricsAdapter: HttpMetrics = {
    incRequest(labels: Record<string, string>): void {
        bffMetrics.requestsTotal.inc(labels);
    },

    observeDuration(labels: Record<string, string>, ms: number): void {
        bffMetrics.requestDuration.observe(ms / 1000, labels); // Convert to seconds, labels second
    },

    incError(labels: Record<string, string>): void {
        bffMetrics.erpErrorsTotal.inc(labels);
    }
};

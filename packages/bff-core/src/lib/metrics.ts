import prom, { Counter, Histogram, Gauge, Registry } from 'prom-client';
import { initializeDefaultMetricsOnce } from '../observability/metrics-coordinator.js';

export const registry = new Registry();

// Use coordinator to prevent duplicate registrations
initializeDefaultMetricsOnce('bff_');

export const httpRequests = new Counter({
    name: 'http_server_requests_total',
    help: 'Count of HTTP requests',
    labelNames: ['method', 'path', 'status_class'] as const,
    registers: [registry],
});

export const httpDuration = new Histogram({
    name: 'http_server_request_duration_seconds',
    help: 'Duration of HTTP requests in seconds',
    labelNames: ['method', 'path'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [registry],
});

export const outboundDuration = new Histogram({
    name: 'http_client_outbound_duration_seconds',
    help: 'Duration of outbound calls',
    labelNames: ['target'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [registry],
});

export const eventLoopLag = new Gauge({
    name: 'bff_event_loop_lag_seconds',
    help: 'Mean event loop lag',
    registers: [registry],
});

export const gcPause = new Histogram({
    name: 'bff_gc_pause_seconds',
    help: 'GC pause duration',
    buckets: [0.001, 0.005, 0.01, 0.02, 0.05, 0.1],
    registers: [registry],
});

export const rateLimitDrops = new Counter({
    name: 'bff_rate_limit_drops_total',
    help: 'Requests dropped by rate limiter',
    labelNames: ['key'] as const,
    registers: [registry],
});

export const uploadValidationFailures = new Counter({
    name: 'bff_upload_validation_failures_total',
    help: 'Upload rejections by reason',
    labelNames: ['reason'] as const,
    registers: [registry],
});

// simple event loop lag poller
let interval: NodeJS.Timeout | undefined;
export function startProbes() {
    if (interval) return;
    const { monitorEventLoopDelay } = require('perf_hooks');
    const h = monitorEventLoopDelay();
    h.enable();
    interval = setInterval(() => eventLoopLag.set(h.mean / 1e9), 1000);
}

export function stopProbes() {
    if (interval) clearInterval(interval);
    interval = undefined;
}

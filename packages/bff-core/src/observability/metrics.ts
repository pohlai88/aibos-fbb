/**
 * Enhanced Metrics Collection with Cardinality Protection
 * Production-ready metrics with Prometheus-compatible format
 */

import { now } from '../utils/monotonicTime.js';

export interface MetricValue {
    value: number;
    timestamp: number;
    labels?: Record<string, string>;
}

export interface Counter {
    inc(labels?: Record<string, string>): void;
    get(): MetricValue[];
}

export interface Histogram {
    observe(value: number, labels?: Record<string, string>): void;
    get(): MetricValue[];
}

export interface Gauge {
    set(value: number, labels?: Record<string, string>): void;
    inc(labels?: Record<string, string>): void;
    dec(labels?: Record<string, string>): void;
    get(): MetricValue[];
}

/**
 * Sanitize label values to prevent cardinality explosion
 */
function sanitizeLabel(value: string, maxLength = 64): string {
    // Replace non-alphanumeric characters with underscores
    const trimmed = value.replace(/[^a-zA-Z0-9:_\-./]/g, '_');

    // Truncate if too long
    return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

/**
 * Template path to collapse dynamic segments
 */
function templatePath(path: string): string {
    return path
        // Collapse UUIDs and long hex strings
        .replace(/\/[0-9a-fA-F-]{8,}/g, '/:id')
        // Collapse numeric IDs
        .replace(/\/\d+/g, '/:id')
        // Collapse query strings
        .replace(/\?.*$/, '');
}

/**
 * Validate and sanitize metric labels
 */
function sanitizeLabels(labels?: Record<string, string>): Record<string, string> {
    if (!labels) return {};

    const sanitized: Record<string, string> = {};

    for (const [key, value] of Object.entries(labels)) {
        const sanitizedKey = sanitizeLabel(key, 32);
        let sanitizedValue = sanitizeLabel(value, 64);

        // Special handling for common label types
        if (key === 'path') {
            sanitizedValue = sanitizeLabel(templatePath(value), 128);
        } else if (key === 'tenant' || key === 'user') {
            sanitizedValue = sanitizedValue || 'unknown';
        } else if (key === 'status') {
            // Ensure status codes are valid
            sanitizedValue = /^\d{3}$/.test(value) ? value : 'unknown';
        }

        sanitized[sanitizedKey] = sanitizedValue;
    }

    return sanitized;
}

class SimpleCounter implements Counter {
    private values: MetricValue[] = [];
    private readonly maxEntries = 10000; // Prevent memory leaks

    inc(labels?: Record<string, string>): void {
        const metric: MetricValue = {
            value: 1,
            timestamp: now(),
            labels: sanitizeLabels(labels)
        };

        this.values.push(metric);

        // Trim old entries to prevent memory leaks
        if (this.values.length > this.maxEntries) {
            this.values = this.values.slice(-this.maxEntries * 0.8); // Keep 80%
        }
    }

    get(): MetricValue[] {
        return [...this.values];
    }
}

class SimpleHistogram implements Histogram {
    private values: MetricValue[] = [];
    private readonly maxEntries = 10000;

    observe(value: number, labels?: Record<string, string>): void {
        const metric: MetricValue = {
            value,
            timestamp: now(),
            labels: sanitizeLabels(labels)
        };

        this.values.push(metric);

        // Trim old entries
        if (this.values.length > this.maxEntries) {
            this.values = this.values.slice(-this.maxEntries * 0.8);
        }
    }

    get(): MetricValue[] {
        return [...this.values];
    }
}

class SimpleGauge implements Gauge {
    private currentValue: number = 0;
    private values: MetricValue[] = [];
    private readonly maxEntries = 1000; // Gauges need fewer entries

    set(value: number, labels?: Record<string, string>): void {
        this.currentValue = value;

        const metric: MetricValue = {
            value,
            timestamp: now(),
            labels: sanitizeLabels(labels)
        };

        this.values.push(metric);

        // Trim old entries
        if (this.values.length > this.maxEntries) {
            this.values = this.values.slice(-this.maxEntries * 0.8);
        }
    }

    inc(labels?: Record<string, string>): void {
        this.set(this.currentValue + 1, labels);
    }

    dec(labels?: Record<string, string>): void {
        this.set(this.currentValue - 1, labels);
    }

    get(): MetricValue[] {
        return [...this.values];
    }
}

export class MetricsRegistry {
    private counters = new Map<string, Counter>();
    private histograms = new Map<string, Histogram>();
    private gauges = new Map<string, Gauge>();
    private readonly maxMetrics = 1000; // Prevent metric explosion

    createCounter(name: string): Counter {
        if (this.counters.size >= this.maxMetrics && !this.counters.has(name)) {
            console.warn(`Metrics registry full, ignoring counter: ${name}`);
            return new SimpleCounter(); // Return dummy counter
        }

        if (!this.counters.has(name)) {
            this.counters.set(name, new SimpleCounter());
        }
        return this.counters.get(name)!;
    }

    createHistogram(name: string): Histogram {
        if (this.histograms.size >= this.maxMetrics && !this.histograms.has(name)) {
            console.warn(`Metrics registry full, ignoring histogram: ${name}`);
            return new SimpleHistogram();
        }

        if (!this.histograms.has(name)) {
            this.histograms.set(name, new SimpleHistogram());
        }
        return this.histograms.get(name)!;
    }

    createGauge(name: string): Gauge {
        if (this.gauges.size >= this.maxMetrics && !this.gauges.has(name)) {
            console.warn(`Metrics registry full, ignoring gauge: ${name}`);
            return new SimpleGauge();
        }

        if (!this.gauges.has(name)) {
            this.gauges.set(name, new SimpleGauge());
        }
        return this.gauges.get(name)!;
    }

    getAllMetrics(): Record<string, MetricValue[]> {
        const metrics: Record<string, MetricValue[]> = {};

        for (const [name, counter] of this.counters) {
            metrics[`${name}_total`] = counter.get();
        }

        for (const [name, histogram] of this.histograms) {
            metrics[`${name}_duration`] = histogram.get();
        }

        for (const [name, gauge] of this.gauges) {
            metrics[`${name}_value`] = gauge.get();
        }

        return metrics;
    }

    getPrometheusFormat(): string {
        const lines: string[] = [];
        const metrics = this.getAllMetrics();

        for (const [metricName, values] of Object.entries(metrics)) {
            if (values.length === 0) continue;

            // Add help comment
            lines.push(`# HELP ${metricName} BFF metric`);
            lines.push(`# TYPE ${metricName} counter`);

            // Group by labels and aggregate
            const aggregated = new Map<string, { value: number; timestamp: number }>();

            for (const value of values) {
                const labelsStr = value.labels
                    ? Object.entries(value.labels)
                        .sort(([a], [b]) => a.localeCompare(b)) // Sort for consistency
                        .map(([k, v]) => `${k}="${v}"`)
                        .join(',')
                    : '';

                const key = labelsStr;
                const existing = aggregated.get(key);

                if (existing) {
                    existing.value += value.value;
                    existing.timestamp = Math.max(existing.timestamp, value.timestamp);
                } else {
                    aggregated.set(key, { value: value.value, timestamp: value.timestamp });
                }
            }

            // Output aggregated metrics
            for (const [labelsStr, { value, timestamp }] of aggregated) {
                const metricLine = labelsStr
                    ? `${metricName}{${labelsStr}} ${value} ${timestamp}`
                    : `${metricName} ${value} ${timestamp}`;

                lines.push(metricLine);
            }

            lines.push(''); // Empty line between metrics
        }

        return lines.join('\n');
    }

    /**
     * Get registry statistics
     */
    getStats(): {
        counters: number;
        histograms: number;
        gauges: number;
        totalMetrics: number;
    } {
        return {
            counters: this.counters.size,
            histograms: this.histograms.size,
            gauges: this.gauges.size,
            totalMetrics: this.counters.size + this.histograms.size + this.gauges.size
        };
    }
}

// Global metrics registry
const globalRegistry = new MetricsRegistry();

// BFF-specific metrics with cardinality protection
export const bffMetrics = {
    // Request metrics
    requestsTotal: globalRegistry.createCounter('bff_requests_total'),
    requestDuration: globalRegistry.createHistogram('bff_request_duration_seconds'),

    // ERP metrics
    erpRequestsTotal: globalRegistry.createCounter('bff_erp_requests_total'),
    erpRequestDuration: globalRegistry.createHistogram('bff_erp_request_duration_seconds'),
    erpErrorsTotal: globalRegistry.createCounter('bff_erp_errors_total'),

    // Rate limiting metrics
    rateLimitHits: globalRegistry.createCounter('bff_rate_limit_hits_total'),
    rateLimitMisses: globalRegistry.createCounter('bff_rate_limit_misses_total'),

    // Circuit breaker metrics
    circuitBreakerState: globalRegistry.createGauge('bff_circuit_breaker_state'),
    circuitBreakerTrips: globalRegistry.createCounter('bff_circuit_breaker_trips_total'),

    // Cache metrics
    cacheHits: globalRegistry.createCounter('bff_cache_hits_total'),
    cacheMisses: globalRegistry.createCounter('bff_cache_misses_total'),
    cacheStampede: globalRegistry.createCounter('bff_cache_stampede_prevented_total'),

    // Health metrics
    healthCheckDuration: globalRegistry.createHistogram('bff_health_check_duration_seconds'),
    healthCheckFailures: globalRegistry.createCounter('bff_health_check_failures_total'),

    // Security metrics
    ssrfBlocked: globalRegistry.createCounter('bff_ssrf_blocked_total'),
    headerInjectionBlocked: globalRegistry.createCounter('bff_header_injection_blocked_total'),
    unicodeAttackBlocked: globalRegistry.createCounter('bff_unicode_attack_blocked_total'),

    // Idempotency metrics
    idempotencyHits: globalRegistry.createCounter('bff_idempotency_hits_total'),
    idempotencyConflicts: globalRegistry.createCounter('bff_idempotency_conflicts_total')
};

export function getMetricsRegistry(): MetricsRegistry {
    return globalRegistry;
}

/**
 * Enhanced request metrics recording with cardinality protection
 */
export function recordRequestMetrics(
    method: string,
    path: string,
    statusCode: number,
    duration: number,
    additionalLabels?: Record<string, string>
) {
    const labels = {
        method: sanitizeLabel(method),
        path: sanitizeLabel(templatePath(path), 128),
        status: statusCode.toString(),
        ...sanitizeLabels(additionalLabels)
    };

    bffMetrics.requestsTotal.inc(labels);
    bffMetrics.requestDuration.observe(duration / 1000, labels);
}

/**
 * Enhanced ERP request metrics
 */
export function recordERPMetrics(
    operation: string,
    success: boolean,
    duration: number,
    statusCode?: number,
    additionalLabels?: Record<string, string>
) {
    const labels = {
        operation: sanitizeLabel(operation),
        success: success.toString(),
        ...sanitizeLabels(additionalLabels)
    };

    bffMetrics.erpRequestsTotal.inc(labels);
    bffMetrics.erpRequestDuration.observe(duration / 1000, labels);

    if (!success) {
        bffMetrics.erpErrorsTotal.inc({
            ...labels,
            status: statusCode?.toString() || 'unknown'
        });
    }
}

/**
 * Cache metrics with stampede tracking
 */
export function recordCacheMetrics(
    hit: boolean,
    operation: string,
    stampedePrevent = false,
    additionalLabels?: Record<string, string>
) {
    const labels = {
        operation: sanitizeLabel(operation),
        ...sanitizeLabels(additionalLabels)
    };

    if (hit) {
        bffMetrics.cacheHits.inc(labels);
    } else {
        bffMetrics.cacheMisses.inc(labels);
    }

    if (stampedePrevent) {
        bffMetrics.cacheStampede.inc(labels);
    }
}

/**
 * Security metrics recording
 */
export const SecurityMetrics = {
    recordSSRFBlocked: (url: string, reason: string) =>
        bffMetrics.ssrfBlocked.inc({ reason: sanitizeLabel(reason) }),

    recordHeaderInjection: (header: string) =>
        bffMetrics.headerInjectionBlocked.inc({ header: sanitizeLabel(header, 32) }),

    recordUnicodeAttack: (type: string) =>
        bffMetrics.unicodeAttackBlocked.inc({ type: sanitizeLabel(type) })
};
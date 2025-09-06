import { logInfo, logWarn, logError } from '../observability/logger';
import { now } from '../utils/monotonicTime.js';
import { MetricsCollector } from '../observability/advancedMetrics';

export interface PerformanceThresholds {
    warningLatency: number;    // ms
    criticalLatency: number;   // ms
    maxMemoryUsage: number;    // bytes
    maxEventLoopLag: number;   // ms
}

export interface PerformanceAlert {
    type: 'latency' | 'memory' | 'event_loop';
    severity: 'warning' | 'critical';
    message: string;
    value: number;
    threshold: number;
    timestamp: number;
}

export class PerformanceMonitor {
    private metrics: MetricsCollector;
    private thresholds: PerformanceThresholds;
    private alerts: PerformanceAlert[] = [];
    private maxAlerts = 100;

    constructor(
        metrics: MetricsCollector,
        thresholds: PerformanceThresholds
    ) {
        this.metrics = metrics;
        this.thresholds = thresholds;

        this.startMonitoring();
    }

    private startMonitoring(): void {
        // Monitor memory usage every 30 seconds
        setInterval(() => {
            this.checkMemoryUsage();
        }, 30000);

        // Monitor event loop lag every 10 seconds
        setInterval(() => {
            this.checkEventLoopLag();
        }, 10000);
    }

    recordRequestLatency(operation: string, latency: number, requestId: string): void {
        if (latency > this.thresholds.criticalLatency) {
            this.createAlert({
                type: 'latency',
                severity: 'critical',
                message: `Critical latency detected for ${operation}`,
                value: latency,
                threshold: this.thresholds.criticalLatency,
                timestamp: now()
            });

            logError('Critical latency detected', {
                requestId,
                operation: 'performance_monitor',
                latency,
                threshold: this.thresholds.criticalLatency,
                operationType: operation,
                error: 'Performance threshold exceeded'
            });
        } else if (latency > this.thresholds.warningLatency) {
            this.createAlert({
                type: 'latency',
                severity: 'warning',
                message: `High latency detected for ${operation}`,
                value: latency,
                threshold: this.thresholds.warningLatency,
                timestamp: now()
            });

            logWarn('High latency detected', {
                requestId,
                operation: 'performance_monitor',
                latency,
                threshold: this.thresholds.warningLatency,
                operationType: operation
            });
        }
    }

    private checkMemoryUsage(): void {
        const usage = process.memoryUsage();

        if (usage.rss > this.thresholds.maxMemoryUsage) {
            this.createAlert({
                type: 'memory',
                severity: usage.rss > this.thresholds.maxMemoryUsage * 1.5 ? 'critical' : 'warning',
                message: 'High memory usage detected',
                value: usage.rss,
                threshold: this.thresholds.maxMemoryUsage,
                timestamp: now()
            });

            logWarn('High memory usage detected', {
                requestId: 'performance-monitor',
                operation: 'memory_check',
                rss: usage.rss,
                heapUsed: usage.heapUsed,
                heapTotal: usage.heapTotal,
                threshold: this.thresholds.maxMemoryUsage
            });
        }
    }

    private checkEventLoopLag(): void {
        const start = process.hrtime.bigint();

        setImmediate(() => {
            const lag = Number(process.hrtime.bigint() - start) / 1e6; // Convert to ms

            if (lag > this.thresholds.maxEventLoopLag) {
                this.createAlert({
                    type: 'event_loop',
                    severity: lag > this.thresholds.maxEventLoopLag * 2 ? 'critical' : 'warning',
                    message: 'High event loop lag detected',
                    value: lag,
                    threshold: this.thresholds.maxEventLoopLag,
                    timestamp: now()
                });

                logWarn('High event loop lag detected', {
                    requestId: 'performance-monitor',
                    operation: 'event_loop_check',
                    lag,
                    threshold: this.thresholds.maxEventLoopLag
                });
            }
        });
    }

    private createAlert(alert: PerformanceAlert): void {
        this.alerts.push(alert);

        // Keep only the most recent alerts
        if (this.alerts.length > this.maxAlerts) {
            this.alerts = this.alerts.slice(-this.maxAlerts);
        }
    }

    getRecentAlerts(since?: number): PerformanceAlert[] {
        const cutoff = since || (now() - 3600000); // Default: last hour
        return this.alerts.filter(alert => alert.timestamp > cutoff);
    }

    getPerformanceReport(): {
        memory: NodeJS.MemoryUsage;
        uptime: number;
        recentAlerts: PerformanceAlert[];
        thresholds: PerformanceThresholds;
    } {
        return {
            memory: process.memoryUsage(),
            uptime: process.uptime(),
            recentAlerts: this.getRecentAlerts(),
            thresholds: this.thresholds
        };
    }
}

export const DEFAULT_PERFORMANCE_THRESHOLDS: PerformanceThresholds = {
    warningLatency: 1000,     // 1 second
    criticalLatency: 5000,    // 5 seconds
    maxMemoryUsage: 512 * 1024 * 1024, // 512MB
    maxEventLoopLag: 100      // 100ms
};

/**
 * Health Check Registry
 * Ensures health checks always return concrete objects, never undefined
 * Integrated with metrics collection for observability
 */

import { bffMetrics } from '../observability/metrics';
import { now } from '../utils/monotonicTime.js';

export type HealthResult = {
    ok: boolean;
    details?: any;
    duration?: number;
};

export type HealthCheck = {
    name: string;
    run: () => Promise<HealthResult> | HealthResult;
};

export class HealthRegistry {
    private checks = new Map<string, HealthCheck>();

    register(name: string, run: HealthCheck['run']) {
        this.checks.set(name, { name, run }); // ✅ never undefined
    }

    async runAll() {
        const results: Array<{
            name: string;
            status: 'UP' | 'DOWN';
            duration?: number;
            details?: any;
            error?: string;
        }> = [];

        for (const check of this.checks.values()) {
            const startTime = now();
            try {
                const result = await check.run();
                const duration = now() - startTime;

                // Record health check metrics
                bffMetrics.healthCheckDuration.observe(duration / 1000, {
                    check: check.name
                });

                if (!result.ok) {
                    bffMetrics.healthCheckFailures.inc({
                        check: check.name
                    });
                }

                results.push({
                    name: check.name,
                    status: result.ok ? 'UP' : 'DOWN',
                    duration,
                    details: result.details
                });
            } catch (error: any) {
                const duration = now() - startTime;

                // Record failed health check
                bffMetrics.healthCheckFailures.inc({
                    check: check.name
                });

                results.push({
                    name: check.name,
                    status: 'DOWN',
                    duration,
                    error: String(error?.message || error)
                });
            }
        }

        const allUp = results.every(r => r.status === 'UP');
        const overallStatus = allUp ? 'UP' : results.some(r => r.status === 'UP') ? 'DEGRADED' : 'DOWN';

        return {
            status: overallStatus,
            checks: results,
            timestamp: new Date().toISOString(),
            checkCount: results.length
        };
    }

    getRegisteredChecks(): string[] {
        return Array.from(this.checks.keys());
    }
}

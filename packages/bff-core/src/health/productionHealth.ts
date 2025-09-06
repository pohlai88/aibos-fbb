/**
 * Production Health Check System
 * Comprehensive health monitoring for production deployment
 */

import type { KVStore } from '@aibos/bff-types';

export interface HealthCheckResult {
    status: 'healthy' | 'unhealthy' | 'degraded';
    timestamp: string;
    duration: number;
    details?: any;
    error?: string;
}

export interface SystemHealthReport {
    status: 'healthy' | 'unhealthy' | 'degraded';
    timestamp: string;
    version: string;
    uptime: number;
    checks: Record<string, HealthCheckResult>;
    summary: {
        total: number;
        healthy: number;
        unhealthy: number;
        degraded: number;
    };
}

/**
 * Production health check registry
 */
export class ProductionHealthRegistry {
    private checks = new Map<string, () => Promise<HealthCheckResult>>();
    private config: {
        timeout: number;
        checkERP: boolean;
        checkRedis: boolean;
        checkMemory: boolean;
        checkDisk: boolean;
    };

    constructor(config: Partial<typeof ProductionHealthRegistry.prototype.config> = {}) {
        this.config = {
            timeout: 5000,
            checkERP: true,
            checkRedis: true,
            checkMemory: true,
            checkDisk: false,
            ...config
        };

        this.registerDefaultChecks();
    }

    /**
     * Register a health check
     */
    registerCheck(name: string, checkFn: () => Promise<HealthCheckResult>): void {
        this.checks.set(name, checkFn);
    }

    /**
     * Register default system health checks
     */
    private registerDefaultChecks(): void {
        // Memory health check
        if (this.config.checkMemory) {
            this.registerCheck('memory', async () => {
                const start = Date.now();
                try {
                    const memUsage = process.memoryUsage();
                    const heapUsedMB = memUsage.heapUsed / 1024 / 1024;
                    const heapTotalMB = memUsage.heapTotal / 1024 / 1024;
                    const utilization = heapUsedMB / heapTotalMB;

                    const status = utilization > 0.9 ? 'unhealthy' : utilization > 0.7 ? 'degraded' : 'healthy';

                    return {
                        status,
                        timestamp: new Date().toISOString(),
                        duration: Date.now() - start,
                        details: {
                            heapUsedMB: Math.round(heapUsedMB),
                            heapTotalMB: Math.round(heapTotalMB),
                            utilization: Math.round(utilization * 100) / 100,
                            rss: Math.round(memUsage.rss / 1024 / 1024),
                            external: Math.round(memUsage.external / 1024 / 1024)
                        }
                    };
                } catch (error) {
                    return {
                        status: 'unhealthy',
                        timestamp: new Date().toISOString(),
                        duration: Date.now() - start,
                        error: error instanceof Error ? error.message : 'Memory check failed'
                    };
                }
            });
        }

        // Event loop health check
        this.registerCheck('eventloop', async () => {
            const start = Date.now();
            const hrStart = process.hrtime.bigint();

            return new Promise<HealthCheckResult>((resolve) => {
                setImmediate(() => {
                    const lag = Number(process.hrtime.bigint() - hrStart) / 1000000; // Convert to milliseconds
                    const status = lag > 100 ? 'unhealthy' : lag > 50 ? 'degraded' : 'healthy';

                    resolve({
                        status,
                        timestamp: new Date().toISOString(),
                        duration: Date.now() - start,
                        details: {
                            lagMs: Math.round(lag * 100) / 100,
                            threshold: { degraded: 50, unhealthy: 100 }
                        }
                    });
                });
            });
        });
    }

    /**
     * Register ERP health check
     */
    registerERPCheck(erpBaseUrl: string, apiKey: string): void {
        if (!this.config.checkERP) return;

        this.registerCheck('erp', async () => {
            const start = Date.now();
            try {
                const response = await fetch(`${erpBaseUrl}/api/method/ping`, {
                    method: 'GET',
                    headers: {
                        'Authorization': `token ${apiKey}`,
                        'Content-Type': 'application/json'
                    },
                    signal: AbortSignal.timeout(this.config.timeout)
                });

                const duration = Date.now() - start;
                const status = response.ok ? 'healthy' : 'unhealthy';

                return {
                    status,
                    timestamp: new Date().toISOString(),
                    duration,
                    details: {
                        statusCode: response.status,
                        responseTime: duration,
                        endpoint: `${erpBaseUrl}/api/method/ping`
                    }
                };
            } catch (error) {
                return {
                    status: 'unhealthy',
                    timestamp: new Date().toISOString(),
                    duration: Date.now() - start,
                    error: error instanceof Error ? error.message : 'ERP connection failed'
                };
            }
        });
    }

    /**
     * Register Redis health check
     */
    registerRedisCheck(kvStore: KVStore): void {
        if (!this.config.checkRedis) return;

        this.registerCheck('redis', async () => {
            const start = Date.now();
            try {
                // Try to set and get a test key
                const testKey = `health:check:${Date.now()}`;
                const testValue = 'ok';

                await kvStore.set(testKey, testValue, 5000); // 5 second TTL
                const retrieved = await kvStore.get(testKey);
                await kvStore.del(testKey);

                const duration = Date.now() - start;
                const status = retrieved === testValue ? 'healthy' : 'degraded';

                return {
                    status,
                    timestamp: new Date().toISOString(),
                    duration,
                    details: {
                        responseTime: duration,
                        testKey,
                        testPassed: retrieved === testValue
                    }
                };
            } catch (error) {
                return {
                    status: 'unhealthy',
                    timestamp: new Date().toISOString(),
                    duration: Date.now() - start,
                    error: error instanceof Error ? error.message : 'Redis connection failed'
                };
            }
        });
    }

    /**
     * Run all health checks
     */
    async runHealthChecks(): Promise<SystemHealthReport> {
        const startTime = Date.now();
        const results: Record<string, HealthCheckResult> = {};

        // Run all checks in parallel with timeout
        const checkPromises = Array.from(this.checks.entries()).map(async ([name, checkFn]) => {
            try {
                const result = await Promise.race([
                    checkFn(),
                    new Promise<HealthCheckResult>((_, reject) =>
                        setTimeout(() => reject(new Error('Health check timeout')), this.config.timeout)
                    )
                ]);
                results[name] = result;
            } catch (error) {
                results[name] = {
                    status: 'unhealthy',
                    timestamp: new Date().toISOString(),
                    duration: this.config.timeout,
                    error: error instanceof Error ? error.message : 'Health check failed'
                };
            }
        });

        await Promise.allSettled(checkPromises);

        // Calculate summary
        const checkValues = Object.values(results);
        const summary = {
            total: checkValues.length,
            healthy: checkValues.filter(c => c.status === 'healthy').length,
            unhealthy: checkValues.filter(c => c.status === 'unhealthy').length,
            degraded: checkValues.filter(c => c.status === 'degraded').length
        };

        // Determine overall status
        let overallStatus: 'healthy' | 'unhealthy' | 'degraded';
        if (summary.unhealthy > 0) {
            overallStatus = 'unhealthy';
        } else if (summary.degraded > 0) {
            overallStatus = 'degraded';
        } else {
            overallStatus = 'healthy';
        }

        return {
            status: overallStatus,
            timestamp: new Date().toISOString(),
            version: process.env['npm_package_version'] || '1.0.0',
            uptime: process.uptime(),
            checks: results,
            summary
        };
    }

    /**
     * Run shallow health check (fast, basic checks only)
     */
    async runShallowHealthCheck(): Promise<{ status: string; timestamp: string; uptime: number }> {
        return {
            status: 'healthy',
            timestamp: new Date().toISOString(),
            uptime: process.uptime()
        };
    }
}

/**
 * Create production health registry with environment configuration
 */
export function createProductionHealthRegistry(kvStore?: KVStore): ProductionHealthRegistry {
    const registry = new ProductionHealthRegistry({
        timeout: parseInt(process.env['HEALTH_CHECK_TIMEOUT'] || '5000', 10),
        checkERP: process.env['HEALTH_CHECK_ERP_ENABLED'] !== 'false',
        checkRedis: process.env['HEALTH_CHECK_REDIS_ENABLED'] !== 'false' && Boolean(kvStore),
        checkMemory: true,
        checkDisk: false
    });

    // Register ERP check if configured
    if (process.env['ERP_BASE_URL'] && process.env['ERP_API_KEY']) {
        registry.registerERPCheck(process.env['ERP_BASE_URL'], process.env['ERP_API_KEY']);
    }

    // Register Redis check if KV store provided
    if (kvStore) {
        registry.registerRedisCheck(kvStore);
    }

    return registry;
}

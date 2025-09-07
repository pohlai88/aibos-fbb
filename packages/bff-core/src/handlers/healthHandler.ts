import type { HealthCheckResponse, BFFConfig, KVStore } from '@aibos/bff-types';
import {
    createSuccessEnvelope,
    createErrorEnvelope,
} from '../contracts/envelope.js';
import { createJSONResponse } from '../utils/http.js';
import { ERPClient } from '../integrations/erpClient.js';
import { HealthRegistry } from '../health/registry.js';
import * as metrics from '../observability/metrics.js';
import { logInfo, logWarn, logError } from '../observability/logger.js';
import { makeStores } from '../resilience/factory.js';
import { applySecurityHeaders } from '../security/headers.js';
import { now } from '../utils/monotonicTime.js';
import { DatabaseService } from '../services/database.service.js';

export interface HealthCheck {
    name: string;
    execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }>;
}

export interface HealthRequestContext {
    requestId: string;
    deep?: boolean;
}

export class HealthHandler {
    private registry: HealthRegistry;
    private checks: Map<string, HealthCheck> = new Map();
    private version: string;

    constructor(config: BFFConfig, kv: KVStore) {
        this.version = process.env['npm_package_version'] || '1.0.0';
        this.registry = new HealthRegistry();

        // Register health checks with both registry and legacy system
        const { store } = makeStores();

        // Basic checks
        this.registry.register('basic', () => ({ ok: true, message: 'Service is running' }));
        this.registry.register('memory', async () => {
            const usage = process.memoryUsage();
            const totalMB = Math.round(usage.rss / 1024 / 1024);
            return {
                ok: totalMB < 512,
                rss_mb: totalMB,
                heap_used_mb: Math.round(usage.heapUsed / 1024 / 1024)
            };
        });

        // KV Store health check
        this.registry.register('kv', async () => {
            try {
                const testKey = `health:${now()}`;
                const start = now();
                await store.set(testKey, 'ping', 10);
                const result = await store.get(testKey);
                await store.del(testKey);
                const duration = now() - start;

                return {
                    ok: result === 'ping' && duration < 100,
                    response_time_ms: duration
                };
            } catch (error: any) {
                return { ok: false, error: error.message };
            }
        });

        // Database health check (PostgreSQL / Supabase)
        this.registry.register('db', async () => {
            try {
                const start = now();
                await DatabaseService.query('select 1');
                const duration = now() - start;
                return {
                    ok: duration < 1000,
                    response_time_ms: duration
                };
            } catch (error: any) {
                return { ok: false, error: error.message };
            }
        });

        // ERP health check
        this.registry.register('erp', async () => {
            try {
                const erpClient = new ERPClient(config.integrations.erp, kv);
                const start = now();
                const healthy = await erpClient.ping();
                const duration = now() - start;

                return {
                    ok: healthy && duration < 5000,
                    response_time_ms: duration,
                    reachable: healthy
                };
            } catch (error: any) {
                return { ok: false, error: error.message };
            }
        });

        // Legacy checks for backward compatibility
        this.registerCheck('memory', new MemoryHealthCheck());
        this.registerCheck('kv_store', new KVHealthCheck(kv));
        this.registerCheck('erp', new ERPHealthCheck(new ERPClient(config.integrations.erp, kv)));
    }

    registerCheck(name: string, check: HealthCheck): void {
        this.checks.set(name, check);
    }

    async handle(request: Request, context: HealthRequestContext): Promise<Response> {
        const { requestId, deep = false } = context;
        const start = now();

        logInfo('Health check requested', { requestId, deep });

        try {
            let registryResults: any = {};

            if (deep) {
                // Use registry for comprehensive health checks
                registryResults = await this.registry.runAll();
                metrics.bffMetrics.healthCheckDuration.observe((now() - start) / 1000);
            } else {
                // Basic health check using registry
                const basicCheck = this.registry.getRegisteredChecks().includes('basic');
                if (basicCheck) {
                    // Basic check is already registered, runAll with just basic
                    registryResults = { status: 'UP', checks: [{ name: 'basic', status: 'UP', duration: 1 }] };
                }
                metrics.bffMetrics.healthCheckDuration.observe((now() - start) / 1000);
            }

            // Convert registry results to legacy format for compatibility
            const results: HealthCheckResponse['checks'] = [];

            if (deep) {
                // Use registry results directly
                for (const check of registryResults.checks || []) {
                    results.push({
                        name: check.name,
                        status: check.status,
                        duration: check.duration || 1,
                        details: check.details || {}
                    });
                }
            } else {
                results.push({
                    name: 'basic',
                    status: 'UP',
                    duration: 1,
                    details: { message: 'Service is running' }
                });
            }

            const overallStatus = this.determineOverallStatus(results);

            const healthData: HealthCheckResponse = {
                status: overallStatus,
                timestamp: new Date().toISOString(),
                version: this.version,
                checks: results,
                metadata: {
                    uptime: process.uptime(),
                    memory: process.memoryUsage() as unknown as Record<string, number>,
                    environment: process.env['NODE_ENV'] || 'development'
                }
            };

            const envelope = createSuccessEnvelope(requestId, healthData);
            const statusCode = overallStatus === 'UP' ? 200 : overallStatus === 'DEGRADED' ? 200 : 503;

            const headers = applySecurityHeaders(new Headers({
                'Cache-Control': 'no-cache, no-store, must-revalidate'
            }));

            return createJSONResponse(envelope, statusCode, Object.fromEntries(headers.entries()));

        } catch (error: any) {
            logError('Health check failed', {
                requestId,
                error: error.message,
                stack: error.stack
            });

            const envelope = createErrorEnvelope(
                requestId,
                'INTERNAL_ERROR',
                'Health check failed'
            );

            const headers = applySecurityHeaders(new Headers());
            return createJSONResponse(envelope, 500, Object.fromEntries(headers.entries()));
        }
    }

    private determineOverallStatus(checks: HealthCheckResponse['checks']): 'UP' | 'DOWN' | 'DEGRADED' {
        if (checks.length === 0) return 'UP';

        const statuses = checks.map(c => c.status);

        if (statuses.every(s => s === 'UP')) return 'UP';
        if (statuses.some(s => s === 'DOWN')) {
            // If critical services are down, mark as DOWN
            const criticalServices = ['erp', 'kv_store'];
            const downServices = checks.filter(c => c.status === 'DOWN').map(c => c.name);
            const hasCriticalDown = downServices.some(s => criticalServices.includes(s));

            return hasCriticalDown ? 'DOWN' : 'DEGRADED';
        }
        return 'DEGRADED';
    }

    private timeout(ms: number): Promise<never> {
        return new Promise((_, reject) => {
            setTimeout(() => reject(new Error('Health check timeout')), ms);
        });
    }
}

// Health check implementations
class MemoryHealthCheck implements HealthCheck {
    name = 'memory';

    async execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }> {
        const usage = process.memoryUsage();
        const totalMB = Math.round(usage.rss / 1024 / 1024);
        const heapUsedMB = Math.round(usage.heapUsed / 1024 / 1024);
        const heapTotalMB = Math.round(usage.heapTotal / 1024 / 1024);

        // Consider unhealthy if using more than 512MB RSS
        const healthy = totalMB < 512;

        return {
            healthy,
            details: {
                rss_mb: totalMB,
                heap_used_mb: heapUsedMB,
                heap_total_mb: heapTotalMB,
                external_mb: Math.round(usage.external / 1024 / 1024)
            }
        };
    }
}

class KVHealthCheck implements HealthCheck {
    name = 'kv_store';

    constructor(private kv: KVStore) { }

    async execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }> {
        try {
            const testKey = `health_check:${now()}`;
            const testValue = 'ping';

            const start = now();
            await this.kv.set(testKey, testValue, 10); // 10 second TTL
            const retrieved = await this.kv.get(testKey);
            await this.kv.del(testKey);
            const duration = now() - start;

            const healthy = retrieved === testValue && duration < 100; // Sub-100ms

            return {
                healthy,
                details: {
                    response_time_ms: duration,
                    operation: 'set_get_del'
                }
            };
        } catch (error) {
            return {
                healthy: false,
                details: {
                    error: error instanceof Error ? error.message : 'Unknown error'
                }
            };
        }
    }
}

class ERPHealthCheck implements HealthCheck {
    name = 'erp';

    constructor(private erpClient: ERPClient) { }

    async execute(): Promise<{ healthy: boolean; details?: Record<string, unknown> }> {
        try {
            const start = now();
            const isHealthy = await this.erpClient.ping();
            const duration = now() - start;

            return {
                healthy: isHealthy && duration < 5000, // Sub-5s response
                details: {
                    response_time_ms: duration,
                    reachable: isHealthy
                }
            };
        } catch (error) {
            return {
                healthy: false,
                details: {
                    error: error instanceof Error ? error.message : 'Unknown error'
                }
            };
        }
    }
}

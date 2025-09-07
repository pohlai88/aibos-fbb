/**
 * Service Adapter Health Integration
 * Integration with existing health check system
 */

import type { ServiceAdapter, ServiceHealthStatus } from './types.js';
import { createAdapter } from './factory.js';
import { loadCompleteKernelAdapterConfig } from './config.loader.js';
import { createProductionTokenProvider } from './token-provider.factory.js';

export class AdapterHealthManager {
    private static instance: AdapterHealthManager | null = null;
    private adapters: Map<string, ServiceAdapter> = new Map();
    private tokenProvider = createProductionTokenProvider();
    private lastHealthCheck = new Map<string, ServiceHealthStatus>();

    private constructor() { }

    static getInstance(): AdapterHealthManager {
        if (!AdapterHealthManager.instance) {
            AdapterHealthManager.instance = new AdapterHealthManager();
        }
        return AdapterHealthManager.instance;
    }

    /**
     * Initialize adapters from configuration
     */
    async initialize(): Promise<void> {
        try {
            // Import adapter registration to ensure all adapters are registered
            await import('./register.js');

            const config = loadCompleteKernelAdapterConfig();

            if (!config.enabled) {
                return;
            }

            for (const serviceConfig of config.services) {
                if (!serviceConfig.enabled) {
                    continue;
                }

                try {
                    const adapterConfig = {
                        ...serviceConfig.adapter.config,
                        tokenProvider: this.tokenProvider,
                    };

                    const adapter = createAdapter(serviceConfig.adapter.type, adapterConfig);

                    // Initialize the adapter
                    await adapter.init();

                    this.adapters.set(serviceConfig.id, adapter);

                    console.log(`Initialized adapter: ${serviceConfig.id} (${adapter.displayName})`);
                } catch (error) {
                    console.error(`Failed to initialize adapter ${serviceConfig.id}:`, error);
                    // Continue with other adapters even if one fails
                }
            }
        } catch (error) {
            console.error('Failed to initialize adapter health manager:', error);
        }
    }

    /**
     * Get all registered adapters
     */
    getAdapters(): Map<string, ServiceAdapter> {
        return new Map(this.adapters);
    }

    /**
     * Check health of a specific adapter
     */
    async checkAdapterHealth(adapterId: string): Promise<ServiceHealthStatus | null> {
        const adapter = this.adapters.get(adapterId);
        if (!adapter) {
            return null;
        }

        try {
            const result = await adapter.health();
            const status: ServiceHealthStatus = {
                service: adapterId,
                ok: result.ok,
                details: result.details || {},
                timestamp: new Date(),
            };

            this.lastHealthCheck.set(adapterId, status);
            return status;
        } catch (error) {
            const status: ServiceHealthStatus = {
                service: adapterId,
                ok: false,
                details: {
                    error: error instanceof Error ? error.message : 'Unknown error',
                },
                timestamp: new Date(),
            };

            this.lastHealthCheck.set(adapterId, status);
            return status;
        }
    }

    /**
     * Check health of all adapters
     */
    async checkAllAdaptersHealth(): Promise<ServiceHealthStatus[]> {
        const results: ServiceHealthStatus[] = [];

        for (const [adapterId] of this.adapters) {
            const result = await this.checkAdapterHealth(adapterId);
            if (result) {
                results.push(result);
            }
        }

        return results;
    }

    /**
     * Get last health check results
     */
    getLastHealthChecks(): Map<string, ServiceHealthStatus> {
        return new Map(this.lastHealthCheck);
    }

    /**
     * Get aggregate health status
     */
    getAggregateHealth(): {
        ok: boolean;
        totalAdapters: number;
        healthyAdapters: number;
        lastCheck: Date | null;
    } {
        const lastChecks = Array.from(this.lastHealthCheck.values());
        const healthyCount = lastChecks.filter(check => check.ok).length;
        const lastCheckTime = lastChecks.length > 0
            ? new Date(Math.max(...lastChecks.map(c => c.timestamp.getTime())))
            : null;

        return {
            ok: lastChecks.length === 0 || healthyCount === lastChecks.length,
            totalAdapters: this.adapters.size,
            healthyAdapters: healthyCount,
            lastCheck: lastCheckTime,
        };
    }

    /**
     * Get adapter by ID
     */
    getAdapter(adapterId: string): ServiceAdapter | null {
        return this.adapters.get(adapterId) || null;
    }

    /**
     * Cleanup resources
     */
    async cleanup(): Promise<void> {
        this.adapters.clear();
        this.lastHealthCheck.clear();
        if ('clear' in this.tokenProvider && typeof this.tokenProvider.clear === 'function') {
            this.tokenProvider.clear();
        }
    }
}

/**
 * Global adapter health manager instance
 */
export const adapterHealthManager = AdapterHealthManager.getInstance();

/**
 * Health check function for integration with existing health system
 */
export async function checkAdaptersHealth(): Promise<{
    ok: boolean;
    adapters: ServiceHealthStatus[];
    summary: {
        total: number;
        healthy: number;
        unhealthy: number;
    };
}> {
    const results = await adapterHealthManager.checkAllAdaptersHealth();
    const healthyCount = results.filter(r => r.ok).length;

    return {
        ok: results.length === 0 || healthyCount === results.length,
        adapters: results,
        summary: {
            total: results.length,
            healthy: healthyCount,
            unhealthy: results.length - healthyCount,
        },
    };
}

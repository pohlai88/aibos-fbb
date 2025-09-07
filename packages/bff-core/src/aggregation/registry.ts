/**
 * Adapter Registry Bridge
 * Bridge between aggregation service and service adapters
 */

import { createAdapter } from '../adapters/factory.js';
import { loadCompleteKernelAdapterConfig } from '../adapters/config.loader.js';
import type { ServiceAdapter } from '../adapters/types.js';
import type { SourceKey } from './types.js';

/**
 * Get initialized adapters for the specified source keys
 */
export async function getAdapters(keys: SourceKey[]): Promise<Record<string, ServiceAdapter>> {
    const config = loadCompleteKernelAdapterConfig();
    const adapters: Record<string, ServiceAdapter> = {};

    if (!config.enabled) {
        throw new Error('Kernel adapters are not enabled');
    }

    for (const key of keys) {
        const serviceConfig = config.services.find(s => s.id === key);
        if (!serviceConfig) {
            throw new Error(`Adapter "${key}" not configured in KERNEL_ADAPTERS_JSON`);
        }

        if (!serviceConfig.enabled) {
            throw new Error(`Adapter "${key}" is disabled`);
        }

        try {
            const adapterConfig = {
                ...serviceConfig.adapter.config,
                // Add any global settings if needed
                timeout: config.globalSettings?.defaultTimeout,
            };

            const adapter = createAdapter(serviceConfig.adapter.type, adapterConfig);
            await adapter.init();
            adapters[key] = adapter;
        } catch (error) {
            throw new Error(`Failed to initialize adapter "${key}": ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    return adapters;
}

/**
 * Get available adapter keys from configuration
 */
export function getAvailableAdapterKeys(): string[] {
    try {
        const config = loadCompleteKernelAdapterConfig();
        return config.services
            .filter(s => s.enabled)
            .map(s => s.id);
    } catch (error) {
        console.warn('Failed to load adapter configuration:', error);
        return [];
    }
}

/**
 * Check if a specific adapter is available and enabled
 */
export function isAdapterAvailable(key: SourceKey): boolean {
    const available = getAvailableAdapterKeys();
    return available.includes(key);
}

/**
 * Get adapter configuration for a specific key
 */
export function getAdapterConfig(key: SourceKey) {
    const config = loadCompleteKernelAdapterConfig();
    return config.services.find(s => s.id === key);
}

/**
 * Validate that all requested adapters are available
 */
export function validateAdapterKeys(keys: SourceKey[]): void {
    const available = getAvailableAdapterKeys();
    const missing = keys.filter(key => !available.includes(key));

    if (missing.length > 0) {
        throw new Error(`Adapters not available or not enabled: ${missing.join(', ')}. Available: ${available.join(', ')}`);
    }
}

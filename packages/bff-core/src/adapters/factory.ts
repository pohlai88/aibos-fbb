/**
 * Service Adapter Factory
 * Factory pattern for creating and managing service adapters
 */

import type { ServiceAdapter } from './types.js';

type AdapterConstructor = new (cfg: any) => ServiceAdapter;

class ServiceAdapterRegistry {
    private registry = new Map<string, AdapterConstructor>();

    /**
     * Register an adapter constructor
     */
    register(key: string, constructor: AdapterConstructor): void {
        if (this.registry.has(key)) {
            throw new Error(`Adapter "${key}" is already registered`);
        }
        this.registry.set(key, constructor);
    }

    /**
     * Create an adapter instance
     */
    create(key: string, config: any): ServiceAdapter {
        const Constructor = this.registry.get(key);
        if (!Constructor) {
            throw new Error(`Unknown adapter "${key}". Available adapters: ${Array.from(this.registry.keys()).join(', ')}`);
        }
        return new Constructor(config);
    }

    /**
     * Get list of registered adapter keys
     */
    getRegisteredAdapters(): string[] {
        return Array.from(this.registry.keys());
    }

    /**
     * Check if an adapter is registered
     */
    isRegistered(key: string): boolean {
        return this.registry.has(key);
    }

    /**
     * Clear all registered adapters (mainly for testing)
     */
    clear(): void {
        this.registry.clear();
    }
}

// Global registry instance
const globalRegistry = new ServiceAdapterRegistry();

/**
 * Register an adapter constructor
 */
export function registerAdapter(key: string, constructor: AdapterConstructor): void {
    globalRegistry.register(key, constructor);
}

/**
 * Create an adapter instance
 */
export function createAdapter(key: string, config: any): ServiceAdapter {
    return globalRegistry.create(key, config);
}

/**
 * Get list of registered adapter keys
 */
export function getRegisteredAdapters(): string[] {
    return globalRegistry.getRegisteredAdapters();
}

/**
 * Check if an adapter is registered
 */
export function isAdapterRegistered(key: string): boolean {
    return globalRegistry.isRegistered(key);
}

/**
 * Clear all registered adapters (for testing)
 */
export function clearAdapterRegistry(): void {
    globalRegistry.clear();
}

/**
 * Service Adapter Factory class for dependency injection scenarios
 */
export class ServiceAdapterFactory {
    private registry = new ServiceAdapterRegistry();

    register(key: string, constructor: AdapterConstructor): void {
        this.registry.register(key, constructor);
    }

    create(key: string, config: any): ServiceAdapter {
        return this.registry.create(key, config);
    }

    getRegisteredAdapters(): string[] {
        return this.registry.getRegisteredAdapters();
    }

    isRegistered(key: string): boolean {
        return this.registry.isRegistered(key);
    }
}

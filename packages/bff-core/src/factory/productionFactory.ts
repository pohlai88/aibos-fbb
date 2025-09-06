/**
 * Production Factory
 * Automatically configures BFF components based on environment
 */

import type { BFFConfig, KVStore } from '@aibos/bff-types';
import { MemoryKVStore } from '../storage/kvStore';
import { createRedisKVStore } from '../storage/redisKvStore';
import { createInMemoryIdempotencyStore } from '../idempotency/withIdempotencyKey';
import { getEnvironmentConfig, isRedisConfigured, getRedisConfig } from '../config/production';
import { createProductionMetrics, getProductionMetrics } from '../observability/productionMetrics';
import { createProductionHealthRegistry } from '../health/productionHealth';

/**
 * Production-ready BFF factory
 */
export class ProductionBFFFactory {
    private config: BFFConfig;
    private kvStore: KVStore | null = null;
    private metricsInitialized = false;

    constructor(config?: Partial<BFFConfig>) {
        // Load configuration from environment with overrides
        this.config = config ? { ...getEnvironmentConfig(), ...config } : getEnvironmentConfig();
    }

    /**
     * Get or create KV store based on environment
     */
    async getKVStore(): Promise<KVStore> {
        if (this.kvStore) return this.kvStore;

        if (isRedisConfigured()) {
            console.log('📝 Using Redis for distributed storage');
            const redisConfig = getRedisConfig()!;
            this.kvStore = createRedisKVStore(redisConfig.url);

            // Test Redis connection
            try {
                await this.kvStore.set('health:check', 'ok', 5000);
                const result = await this.kvStore.get('health:check');
                if (result !== 'ok') {
                    throw new Error('Redis health check failed');
                }
                await this.kvStore.del('health:check');
                console.log('✅ Redis connection verified');
            } catch (error) {
                console.warn('⚠️ Redis connection failed, falling back to memory storage:', error);
                this.kvStore = new MemoryKVStore();
            }
        } else {
            console.log('📝 Using in-memory storage (set REDIS_URL for distributed mode)');
            this.kvStore = new MemoryKVStore();
        }

        return this.kvStore;
    }

    /**
     * Initialize metrics collection
     */
    initializeMetrics(): void {
        if (this.metricsInitialized) return;

        if (this.config.observability.metrics.enabled) {
            const metrics = getProductionMetrics();
            metrics.initializeDefaultMetrics();
            console.log('📊 Production metrics initialized');
        }

        this.metricsInitialized = true;
    }

    /**
     * Get health registry with all checks
     */
    async getHealthRegistry() {
        const kvStore = await this.getKVStore();
        return createProductionHealthRegistry(kvStore);
    }

    /**
     * Create resource handler with production configuration
     */
    async createResourceHandler() {
        const kvStore = await this.getKVStore();
        const { ResourceHandler } = await import('../handlers/resourceHandler');
        return new ResourceHandler(this.config, kvStore);
    }

    /**
     * Create method handler with production configuration
     */
    async createMethodHandler() {
        const kvStore = await this.getKVStore();
        const { MethodHandler } = await import('../handlers/methodHandler');
        return new MethodHandler(this.config, kvStore);
    }

    /**
     * Create upload handler with production configuration
     */
    async createUploadHandler() {
        const kvStore = await this.getKVStore();
        const { UploadHandler } = await import('../handlers/uploadHandler');
        return new UploadHandler(this.config, kvStore);
    }

    /**
     * Create health handler with production configuration
     */
    async createHealthHandler() {
        const kvStore = await this.getKVStore();
        const { HealthHandler } = await import('../handlers/healthHandler');
        return new HealthHandler(this.config, kvStore);
    }

    /**
     * Initialize all production components
     */
    async initialize(): Promise<{
        kvStore: KVStore;
        resourceHandler: any;
        methodHandler: any;
        uploadHandler: any;
        healthHandler: any;
        healthRegistry: any;
    }> {
        console.log('🚀 Initializing production BFF components...');

        // Initialize metrics first
        this.initializeMetrics();

        // Get KV store
        const kvStore = await this.getKVStore();

        // Create handlers
        const [resourceHandler, methodHandler, uploadHandler, healthHandler] = await Promise.all([
            this.createResourceHandler(),
            this.createMethodHandler(),
            this.createUploadHandler(),
            this.createHealthHandler()
        ]);

        const healthRegistry = await this.getHealthRegistry();

        console.log('✅ Production BFF components initialized successfully');

        return {
            kvStore,
            resourceHandler,
            methodHandler,
            uploadHandler,
            healthHandler,
            healthRegistry
        };
    }

    /**
     * Get current configuration
     */
    getConfig(): BFFConfig {
        return this.config;
    }

    /**
     * Update configuration (use with caution in production)
     */
    updateConfig(updates: Partial<BFFConfig>): void {
        this.config = { ...this.config, ...updates };
    }

    /**
     * Graceful shutdown
     */
    async shutdown(): Promise<void> {
        console.log('🛑 Shutting down BFF components...');

        try {
            // Close KV store connection
            if (this.kvStore && 'disconnect' in this.kvStore) {
                await (this.kvStore as any).disconnect();
            }

            // Clear metrics
            if (this.metricsInitialized) {
                const metrics = getProductionMetrics();
                metrics.clearMetrics();
            }

            console.log('✅ BFF components shut down gracefully');
        } catch (error) {
            console.error('❌ Error during shutdown:', error);
            throw error;
        }
    }
}

/**
 * Singleton factory instance
 */
let factoryInstance: ProductionBFFFactory | null = null;

/**
 * Get singleton factory instance
 */
export function getProductionFactory(config?: Partial<BFFConfig>): ProductionBFFFactory {
    if (!factoryInstance) {
        factoryInstance = new ProductionBFFFactory(config);
    }
    return factoryInstance;
}

/**
 * Initialize production BFF with automatic configuration
 */
export async function initializeProductionBFF(config?: Partial<BFFConfig>) {
    const factory = getProductionFactory(config);
    return await factory.initialize();
}

/**
 * Graceful shutdown helper
 */
export async function shutdownProductionBFF(): Promise<void> {
    if (factoryInstance) {
        await factoryInstance.shutdown();
        factoryInstance = null;
    }
}

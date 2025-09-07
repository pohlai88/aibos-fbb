/**
 * Service Adapter Module Exports
 * Main entry point for the service adapter system
 */

// Core types and interfaces
export type { ServiceAdapter, AdapterHealth, ServiceInfo, ServiceHealthStatus } from './types.js';

// Authentication framework
export type { TokenBundle, TokenProvider } from './auth.js';
export { MemoryTokenProvider, DatabaseTokenProvider, OAuth2Utils } from './auth.js';
export { createTokenProvider, createProductionTokenProvider } from './token-provider.factory.js';

// Base adapter class
export { BaseServiceAdapter } from './base-adapter.js';

// Factory and registration
export {
    registerAdapter,
    createAdapter,
    getRegisteredAdapters,
    isAdapterRegistered,
    clearAdapterRegistry,
    ServiceAdapterFactory
} from './factory.js';

// Configuration schemas and loaders
export type {
    HubSpotConfig,
    AdapterConfig,
    ServiceAdapterInstanceConfig,
    KernelAdapterConfig
} from './config.schema.js';
export {
    HubSpotConfigSchema,
    AdapterConfigSchema,
    ServiceAdapterInstanceSchema,
    KernelAdapterConfigSchema,
    validateHubSpotConfig,
    validateServiceAdapterInstance,
    validateKernelAdapterConfig
} from './config.schema.js';
export {
    loadKernelAdapterConfig,
    loadCompleteKernelAdapterConfig,
    getTestConfig
} from './config.loader.js';

// Specific adapter implementations
export { HubSpotAdapter } from './hubspot.js';

// Health integration
export {
    AdapterHealthManager,
    adapterHealthManager,
    checkAdaptersHealth
} from './health-integration.js';

// Auto-register all adapters
import './register.js';

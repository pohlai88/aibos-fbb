/**
 * Configuration Loader
 * Load and validate kernel adapter configuration from environment
 */

import { KernelAdapterConfigSchema, type KernelAdapterConfig } from './config.schema.js';

/**
 * Load kernel adapter configuration from environment variables
 */
export function loadKernelAdapterConfig(): KernelAdapterConfig {
  const configJson = process.env['KERNEL_ADAPTERS_JSON'];

  if (!configJson) {
    // Return default empty configuration if not set
    return {
      enabled: false,
      services: [],
    };
  }

  try {
    const rawConfig = JSON.parse(configJson);
    const parsedConfig = KernelAdapterConfigSchema.safeParse(rawConfig);

    if (!parsedConfig.success) {
      const errorMessage = parsedConfig.error.errors
        .map(err => `${err.path.join('.')}: ${err.message}`)
        .join(', ');
      throw new Error(`Invalid kernel adapter configuration: ${errorMessage}`);
    }

    return parsedConfig.data;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`Invalid JSON in KERNEL_ADAPTERS_JSON: ${error.message}`);
    }
    throw error;
  }
}

/**
 * Load complete configuration with defaults
 */
export function loadCompleteKernelAdapterConfig(): KernelAdapterConfig {
  const config = loadKernelAdapterConfig();

  // Apply environment overrides for enabled status
  if (process.env['KERNEL_ADAPTERS_ENABLED'] !== undefined) {
    config.enabled = process.env['KERNEL_ADAPTERS_ENABLED'] === 'true';
  }

  // Ensure globalSettings has defaults
  if (!config.globalSettings) {
    config.globalSettings = {
      defaultTimeout: 30000,
      maxConcurrentRequests: 100,
      enableMetrics: true,
      enableAuditLogging: true,
      tokenProvider: 'memory',
    };
  }

  return config;
}

/**
 * Validate configuration at runtime
 */
export function validateRuntimeConfig(config: KernelAdapterConfig): void {
  // Check for duplicate service IDs
  const serviceIds = config.services.map(s => s.id);
  const duplicates = serviceIds.filter((id, index) => serviceIds.indexOf(id) !== index);

  if (duplicates.length > 0) {
    throw new Error(`Duplicate service IDs found: ${duplicates.join(', ')}`);
  }

  // Validate enabled services have required configuration
  const enabledServices = config.services.filter(s => s.enabled);

  for (const service of enabledServices) {
    if (service.adapter.type === 'hubspot') {
      const hubspotConfig = service.adapter.config;
      if (!hubspotConfig.clientId || !hubspotConfig.clientSecret) {
        throw new Error(`HubSpot service "${service.id}" missing required credentials`);
      }
    }
    // Add validation for other adapter types as they're implemented
  }
}

/**
 * Get configuration for development/testing
 */
export function getTestConfig(): KernelAdapterConfig {
  return {
    enabled: true,
    services: [
      {
        id: 'test-hubspot',
        displayName: 'Test HubSpot',
        enabled: true,
        adapter: {
          type: 'hubspot',
          config: {
            tenantId: 'test-tenant',
            clientId: 'test-client-id',
            clientSecret: 'test-client-secret',
            redirectUri: 'http://localhost:3000/api/integrations/hubspot/callback',
          },
        },
        healthCheckInterval: 300,
      },
    ],
    globalSettings: {
      defaultTimeout: 10000,
      maxConcurrentRequests: 10,
      enableMetrics: true,
      enableAuditLogging: true,
      tokenProvider: 'memory',
    },
  };
}
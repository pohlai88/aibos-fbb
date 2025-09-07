/**
 * Service Adapter Configuration Schema
 * Zod schemas for validating adapter configurations
 */

import { z } from 'zod';

// HubSpot configuration schema
export const HubSpotConfigSchema = z.object({
  tenantId: z.string().min(1, 'Tenant ID is required'),
  clientId: z.string().min(1, 'Client ID is required'),
  clientSecret: z.string().min(1, 'Client secret is required'),
  redirectUri: z.string().url('Redirect URI must be a valid URL'),
  baseUrl: z.string().url('Base URL must be a valid URL').optional(),
  timeout: z.number().int().min(1000).max(300000).optional(), // 1s to 5min
});

// Future adapter schemas
export const SalesforceConfigSchema = z.object({
  tenantId: z.string().min(1),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  redirectUri: z.string().url(),
  loginUrl: z.string().url().optional(),
  apiVersion: z.string().optional(),
});

export const ShopifyConfigSchema = z.object({
  tenantId: z.string().min(1),
  shopDomain: z.string().min(1),
  apiKey: z.string().min(1),
  apiSecret: z.string().min(1),
  scopes: z.array(z.string()).optional(),
});

// Discriminated union for all adapter configurations
export const AdapterConfigSchema = z.discriminatedUnion('type', [
  z.object({ 
    type: z.literal('hubspot'), 
    config: HubSpotConfigSchema 
  }),
  z.object({ 
    type: z.literal('salesforce'), 
    config: SalesforceConfigSchema 
  }),
  z.object({ 
    type: z.literal('shopify'), 
    config: ShopifyConfigSchema 
  }),
]);

// Service adapter instance configuration
export const ServiceAdapterInstanceSchema = z.object({
  id: z.string().min(1, 'Service ID is required'),
  displayName: z.string().min(1, 'Display name is required'),
  enabled: z.boolean().default(true),
  adapter: AdapterConfigSchema,
  healthCheckInterval: z.number().int().min(30).max(3600).default(300), // 30s to 1h, default 5min
  retryPolicy: z.object({
    maxRetries: z.number().int().min(0).max(10).default(3),
    backoffMs: z.number().int().min(100).max(30000).default(1000),
    exponential: z.boolean().default(true),
  }).optional(),
});

// Complete kernel adapter configuration
export const KernelAdapterConfigSchema = z.object({
  enabled: z.boolean().default(true),
  services: z.array(ServiceAdapterInstanceSchema).min(0).default([]),
  globalSettings: z.object({
    defaultTimeout: z.number().int().min(1000).max(300000).default(30000),
    maxConcurrentRequests: z.number().int().min(1).max(1000).default(100),
    enableMetrics: z.boolean().default(true),
    enableAuditLogging: z.boolean().default(true),
    tokenProvider: z.enum(['memory', 'database', 'redis']).default('memory'),
  }).optional(),
});

// Type exports
export type HubSpotConfig = z.infer<typeof HubSpotConfigSchema>;
export type SalesforceConfig = z.infer<typeof SalesforceConfigSchema>;
export type ShopifyConfig = z.infer<typeof ShopifyConfigSchema>;
export type AdapterConfig = z.infer<typeof AdapterConfigSchema>;
export type ServiceAdapterInstanceConfig = z.infer<typeof ServiceAdapterInstanceSchema>;
export type KernelAdapterConfig = z.infer<typeof KernelAdapterConfigSchema>;

// Validation helpers
export function validateHubSpotConfig(config: unknown): HubSpotConfig {
  return HubSpotConfigSchema.parse(config);
}

export function validateServiceAdapterInstance(config: unknown): ServiceAdapterInstanceConfig {
  return ServiceAdapterInstanceSchema.parse(config);
}

export function validateKernelAdapterConfig(config: unknown): KernelAdapterConfig {
  return KernelAdapterConfigSchema.parse(config);
}

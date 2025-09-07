/**
 * OpenAPI Schemas for Data Aggregation APIs
 * Zod schemas with OpenAPI extensions for automatic documentation
 */

import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';

// Extend Zod with OpenAPI
extendZodWithOpenApi(z);

// Source key schema
export const SourceKeySchema = z.string().openapi({
    description: 'Service adapter identifier (e.g., hubspot, salesforce, erpnext)',
    example: 'hubspot'
});

// Aggregation options schema for GET requests
export const AggregationOptionsQuerySchema = z.object({
    sources: z.string().describe('Comma-separated list of source adapters').openapi({
        example: 'hubspot,salesforce'
    }),
    resources: z.string().describe('Comma-separated list of resource types').openapi({
        example: 'contacts,companies'
    }),
    fields: z.string().optional().describe('Comma-separated list of fields to include').openapi({
        example: 'email,name,company'
    }),
    rules: z.string().optional().describe('Comma-separated list of business rules to apply').openapi({
        example: 'dedupe:email,score:lead,sort:leadScore'
    }),
    format: z.enum(['table', 'nested', 'flat', 'groupBySource']).default('table').openapi({
        description: 'Output format for the aggregated data'
    }),
    ttl: z.string().optional().describe('Cache TTL in seconds (1-3600)').openapi({
        example: '300'
    }),
    force_refresh: z.string().optional().describe('Force cache refresh (true/false)').openapi({
        example: 'false'
    })
}).openapi('AggregationOptionsQuery');

// Aggregation options schema for POST requests
export const AggregationOptionsBodySchema = z.object({
    sources: z.array(SourceKeySchema).min(1).describe('Array of source adapter identifiers').openapi({
        example: ['hubspot', 'salesforce']
    }),
    resources: z.array(z.string()).min(1).describe('Array of resource types to fetch').openapi({
        example: ['contacts', 'companies']
    }),
    filters: z.record(z.unknown()).optional().describe('Filter criteria object').openapi({
        example: { status: 'active', last_activity_days: 30 }
    }),
    fields: z.array(z.string()).optional().describe('Array of fields to include in results').openapi({
        example: ['email', 'name', 'company', 'last_activity_days']
    }),
    rules: z.array(z.string()).optional().describe('Array of business rule IDs to apply').openapi({
        example: ['map:normalizeEmail', 'dedupe:email', 'score:lead', 'sort:leadScore']
    }),
    format: z.enum(['table', 'nested', 'flat', 'groupBySource']).default('table').openapi({
        description: 'Output format for the aggregated data'
    }),
    ttlSeconds: z.number().int().min(1).max(3600).optional().describe('Cache TTL in seconds').openapi({
        example: 300
    }),
    forceRefresh: z.boolean().optional().describe('Force cache refresh').openapi({
        example: false
    })
}).openapi('AggregationOptionsBody');

// Aggregation metadata schema
export const AggregationMetaSchema = z.object({
    cache: z.object({
        hit: z.boolean().describe('Whether this result came from cache'),
        key: z.string().describe('Cache key used'),
        ttl: z.number().optional().describe('Cache TTL in seconds')
    }),
    timings: z.object({
        totalMs: z.number().describe('Total processing time in milliseconds'),
        perSource: z.record(z.number()).describe('Processing time per source in milliseconds')
    }),
    partial: z.boolean().describe('Whether some sources failed and result is partial'),
    errors: z.record(z.string()).optional().describe('Error messages per source (if any)'),
    sources: z.array(SourceKeySchema).describe('List of sources included in aggregation'),
    requestTime: z.number().optional().describe('Total request time in milliseconds'),
    timestamp: z.string().optional().describe('ISO timestamp of the response')
}).openapi('AggregationMeta');

// Aggregation result schema
export const AggregationResultSchema = z.object({
    success: z.boolean().describe('Whether the aggregation was successful'),
    data: z.unknown().describe('Aggregated data in the specified format'),
    meta: AggregationMetaSchema.describe('Metadata about the aggregation process')
}).openapi('AggregationResult');

// Error response schema
export const AggregationErrorSchema = z.object({
    success: z.literal(false),
    error: z.object({
        message: z.string().describe('Human-readable error message'),
        code: z.string().describe('Error code for programmatic handling'),
        details: z.record(z.unknown()).optional().describe('Additional error details')
    })
}).openapi('AggregationError');

// Adapter info schema
export const AdapterInfoSchema = z.object({
    id: z.string().describe('Adapter identifier'),
    displayName: z.string().describe('Human-readable adapter name'),
    type: z.string().describe('Adapter type (e.g., hubspot, salesforce)'),
    health: z.object({
        ok: z.boolean().describe('Whether the adapter is healthy'),
        lastCheck: z.string().describe('ISO timestamp of last health check'),
        details: z.record(z.unknown()).optional().describe('Additional health details')
    }).optional().describe('Current health status')
}).openapi('AdapterInfo');

// Adapter list response schema
export const AdapterListResponseSchema = z.object({
    success: z.boolean(),
    data: z.object({
        adapters: z.array(AdapterInfoSchema).describe('List of configured adapters'),
        summary: z.object({
            total: z.number().describe('Total number of adapters'),
            healthy: z.number().describe('Number of healthy adapters'),
            unhealthy: z.number().describe('Number of unhealthy adapters')
        }),
        aggregateHealth: z.boolean().describe('Overall health status of all adapters')
    })
}).openapi('AdapterListResponse');

// Adapter health response schema
export const AdapterHealthResponseSchema = z.object({
    success: z.boolean(),
    data: z.object({
        adapterId: z.string().describe('Adapter identifier'),
        displayName: z.string().describe('Human-readable adapter name'),
        health: z.object({
            ok: z.boolean().describe('Whether the adapter is healthy'),
            timestamp: z.string().describe('ISO timestamp of the health check'),
            details: z.record(z.unknown()).describe('Health check details')
        })
    })
}).openapi('AdapterHealthResponse');

// Adapter fetch response schema
export const AdapterFetchResponseSchema = z.object({
    success: z.boolean(),
    data: z.object({
        adapterId: z.string().describe('Adapter identifier'),
        resource: z.string().describe('Resource type that was fetched'),
        fetchParams: z.record(z.unknown()).describe('Parameters used for fetching'),
        duration: z.number().describe('Fetch duration in milliseconds'),
        result: z.unknown().describe('Raw data returned from the adapter')
    })
}).openapi('AdapterFetchResponse');


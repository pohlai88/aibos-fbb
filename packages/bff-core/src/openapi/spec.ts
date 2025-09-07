import { OpenAPIRegistry, OpenApiGeneratorV3, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
    AggregationOptionsQuerySchema,
    AggregationOptionsBodySchema,
    AggregationResultSchema,
    AggregationErrorSchema,
    AdapterListResponseSchema,
    AdapterHealthResponseSchema,
    AdapterFetchResponseSchema
} from './aggregation.schemas.js';
import {
    CustomerSchema,
    CreateCustomerRequestSchema,
    CustomerListQuerySchema,
    CustomerSuccessResponseSchema,
    CustomerErrorResponseSchema,
    CustomerListResponseSchema
} from './customerSchemas.js';

// Extend Zod with OpenAPI
extendZodWithOpenApi(z);

// Import Zod schemas
const MethodCall = z.object({
    name: z.string().min(1),
    payload: z.record(z.any()).default({})
}).openapi('MethodCall');

const ResourceListResponse = z.object({
    items: z.array(z.record(z.unknown())),
    total: z.number().optional(),
    hasMore: z.boolean().optional(),
    nextOffset: z.string().optional()
}).openapi('ResourceListResponse');

export function createOpenAPISpec(): any {
    const registry = new OpenAPIRegistry();

    // Health endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/health',
        summary: 'Health check endpoint',
        tags: ['Health'],
        responses: {
            200: { description: 'Health OK' },
            503: { description: 'Service unhealthy' }
        }
    });

    // Resource endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/erp/resource/{doctype}',
        summary: 'List ERP resources',
        tags: ['Resources'],
        parameters: [
            {
                name: 'doctype',
                in: 'path' as const,
                required: true,
                schema: { type: 'string', example: 'Customer' }
            },
            {
                name: 'limit',
                in: 'query' as const,
                required: false,
                schema: { type: 'integer', minimum: 1, maximum: 100, example: 20 }
            }
        ],
        responses: {
            200: { description: 'Resource list retrieved' },
            403: { description: 'Forbidden' },
            429: { description: 'Rate limited' }
        }
    });

    // Method endpoint
    registry.registerPath({
        method: 'post',
        path: '/api/erp/method',
        summary: 'Execute ERP method',
        tags: ['Methods'],
        requestBody: {
            required: true,
            content: {
                'application/json': {
                    schema: { type: 'object', properties: { name: { type: 'string' }, payload: { type: 'object' } } }
                }
            }
        },
        responses: {
            200: { description: 'Method executed successfully' },
            400: { description: 'Bad Request' },
            403: { description: 'Method not allowed' },
            409: { description: 'Idempotency conflict' }
        }
    });

    // Upload endpoint
    registry.registerPath({
        method: 'post',
        path: '/api/erp/upload',
        summary: 'Upload file to ERP',
        tags: ['Upload'],
        requestBody: {
            required: true,
            content: {
                'multipart/form-data': {
                    schema: {
                        type: 'object',
                        properties: {
                            file: { type: 'string', format: 'binary' },
                            doctype: { type: 'string' },
                            docname: { type: 'string' },
                            fieldname: { type: 'string' }
                        },
                        required: ['file']
                    }
                }
            }
        },
        responses: {
            200: { description: 'File uploaded successfully' },
            413: { description: 'Payload too large' },
            415: { description: 'Unsupported media type' }
        }
    });

    // Metrics endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/metrics',
        summary: 'Prometheus metrics',
        tags: ['Monitoring'],
        responses: {
            200: {
                description: 'Prometheus metrics',
                content: {
                    'text/plain': {
                        schema: { type: 'string' }
                    }
                }
            }
        }
    });

    // Data Aggregation GET endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/data/aggregated',
        summary: 'Aggregate data from multiple sources',
        description: 'Fetch and combine data from multiple service adapters with optional filtering, transformation, and caching',
        tags: ['Data Aggregation'],
        parameters: [
            {
                name: 'sources',
                in: 'query' as const,
                required: true,
                schema: { type: 'string' },
                description: 'Comma-separated list of source adapters',
                example: 'hubspot,salesforce'
            },
            {
                name: 'resources',
                in: 'query' as const,
                required: true,
                schema: { type: 'string' },
                description: 'Comma-separated list of resource types',
                example: 'contacts,companies'
            },
            {
                name: 'fields',
                in: 'query' as const,
                required: false,
                schema: { type: 'string' },
                description: 'Comma-separated list of fields to include',
                example: 'email,name,company'
            },
            {
                name: 'rules',
                in: 'query' as const,
                required: false,
                schema: { type: 'string' },
                description: 'Comma-separated list of business rules to apply',
                example: 'dedupe:email,score:lead,sort:leadScore'
            },
            {
                name: 'format',
                in: 'query' as const,
                required: false,
                schema: {
                    type: 'string',
                    enum: ['table', 'nested', 'flat', 'groupBySource'],
                    default: 'table'
                },
                description: 'Output format for the aggregated data'
            },
            {
                name: 'ttl',
                in: 'query' as const,
                required: false,
                schema: { type: 'integer', minimum: 1, maximum: 3600, default: 60 },
                description: 'Cache TTL in seconds'
            },
            {
                name: 'force_refresh',
                in: 'query' as const,
                required: false,
                schema: { type: 'boolean', default: false },
                description: 'Force cache refresh'
            }
        ],
        responses: {
            200: {
                description: 'Data aggregation successful',
                content: {
                    'application/json': {
                        schema: AggregationResultSchema
                    }
                }
            },
            400: {
                description: 'Bad Request - Invalid parameters',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            403: {
                description: 'Forbidden - Source disabled',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            500: {
                description: 'Internal Server Error',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            504: {
                description: 'Gateway Timeout',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            }
        }
    });

    // Data Aggregation POST endpoint
    registry.registerPath({
        method: 'post',
        path: '/api/data/aggregated',
        summary: 'Advanced data aggregation with JSON body',
        description: 'Fetch and combine data from multiple service adapters using JSON body for complex options',
        tags: ['Data Aggregation'],
        requestBody: {
            required: true,
            content: {
                'application/json': {
                    schema: {
                        type: 'object',
                        properties: {
                            sources: {
                                type: 'array',
                                items: { type: 'string' },
                                description: 'Array of source adapter identifiers',
                                example: ['hubspot', 'salesforce']
                            },
                            resources: {
                                type: 'array',
                                items: { type: 'string' },
                                description: 'Array of resource types to fetch',
                                example: ['contacts', 'companies']
                            },
                            filters: {
                                type: 'object',
                                description: 'Filter criteria object',
                                example: { status: 'active', last_activity_days: 30 }
                            },
                            fields: {
                                type: 'array',
                                items: { type: 'string' },
                                description: 'Array of fields to include',
                                example: ['email', 'name', 'company']
                            },
                            rules: {
                                type: 'array',
                                items: { type: 'string' },
                                description: 'Array of business rule IDs',
                                example: ['dedupe:email', 'score:lead']
                            },
                            format: {
                                type: 'string',
                                enum: ['table', 'nested', 'flat', 'groupBySource'],
                                default: 'table'
                            },
                            ttlSeconds: {
                                type: 'integer',
                                minimum: 1,
                                maximum: 3600,
                                description: 'Cache TTL in seconds'
                            },
                            forceRefresh: {
                                type: 'boolean',
                                description: 'Force cache refresh'
                            }
                        },
                        required: ['sources', 'resources']
                    }
                }
            }
        },
        responses: {
            200: {
                description: 'Data aggregation successful',
                content: {
                    'application/json': {
                        schema: AggregationResultSchema
                    }
                }
            },
            400: {
                description: 'Bad Request - Invalid request body',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            500: {
                description: 'Internal Server Error',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            }
        }
    });

    // Internal Adapters List endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/internal/adapters',
        summary: 'List all configured service adapters',
        description: 'Get list of all configured service adapters with their health status (Admin only)',
        tags: ['Internal', 'Service Adapters'],
        responses: {
            200: {
                description: 'Adapter list retrieved successfully',
                content: {
                    'application/json': {
                        schema: AdapterListResponseSchema
                    }
                }
            },
            500: {
                description: 'Internal Server Error',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            }
        }
    });

    // Internal Adapter Health endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/internal/adapters/{id}/health',
        summary: 'Check health of specific adapter',
        description: 'Perform health check on a specific service adapter (Admin only)',
        tags: ['Internal', 'Service Adapters'],
        parameters: [
            {
                name: 'id',
                in: 'path' as const,
                required: true,
                schema: { type: 'string' },
                description: 'Adapter identifier',
                example: 'hubspot-prod'
            }
        ],
        responses: {
            200: {
                description: 'Health check completed',
                content: {
                    'application/json': {
                        schema: AdapterHealthResponseSchema
                    }
                }
            },
            404: {
                description: 'Adapter not found',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            500: {
                description: 'Health check failed',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            }
        }
    });

    // Internal Adapter Fetch endpoint
    registry.registerPath({
        method: 'get',
        path: '/api/internal/adapters/{id}/fetch',
        summary: 'Fetch data from specific adapter',
        description: 'Test data fetching from a specific service adapter (Admin only)',
        tags: ['Internal', 'Service Adapters'],
        parameters: [
            {
                name: 'id',
                in: 'path' as const,
                required: true,
                schema: { type: 'string' },
                description: 'Adapter identifier',
                example: 'hubspot-prod'
            },
            {
                name: 'resource',
                in: 'query' as const,
                required: false,
                schema: { type: 'string', default: 'contacts' },
                description: 'Resource type to fetch',
                example: 'contacts'
            },
            {
                name: 'limit',
                in: 'query' as const,
                required: false,
                schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
                description: 'Maximum number of records to fetch'
            },
            {
                name: 'properties',
                in: 'query' as const,
                required: false,
                schema: { type: 'string' },
                description: 'Comma-separated list of properties to include',
                example: 'email,name,company'
            }
        ],
        responses: {
            200: {
                description: 'Data fetched successfully',
                content: {
                    'application/json': {
                        schema: AdapterFetchResponseSchema
                    }
                }
            },
            400: {
                description: 'Bad Request - Invalid parameters',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            404: {
                description: 'Adapter not found',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            },
            500: {
                description: 'Data fetch failed',
                content: {
                    'application/json': {
                        schema: AggregationErrorSchema
                    }
                }
            }
        }
    });

    // Customer endpoints
    registry.registerPath({
        method: 'get',
        path: '/api/customers',
        summary: 'List customers',
        description: 'Retrieve a paginated list of customers with optional filtering',
        tags: ['Customers'],
        request: {
            query: CustomerListQuerySchema
        },
        responses: {
            200: {
                description: 'Customer list retrieved successfully',
                content: {
                    'application/json': {
                        schema: CustomerListResponseSchema
                    }
                }
            },
            400: {
                description: 'Bad Request - Invalid query parameters',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            403: {
                description: 'Forbidden - Insufficient permissions',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            500: {
                description: 'Internal Server Error',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            }
        }
    });

    registry.registerPath({
        method: 'get',
        path: '/api/customers/{id}',
        summary: 'Get customer by ID',
        description: 'Retrieve a single customer by their unique identifier',
        tags: ['Customers'],
        request: {
            params: z.object({
                id: z.string().openapi({
                    description: 'Customer ID',
                    example: 'CUST-001'
                })
            })
        },
        responses: {
            200: {
                description: 'Customer retrieved successfully',
                content: {
                    'application/json': {
                        schema: CustomerSuccessResponseSchema
                    }
                }
            },
            404: {
                description: 'Customer not found',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            403: {
                description: 'Forbidden - Insufficient permissions',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            500: {
                description: 'Internal Server Error',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            }
        }
    });

    registry.registerPath({
        method: 'post',
        path: '/api/customers',
        summary: 'Create new customer',
        description: 'Create a new customer with the provided information',
        tags: ['Customers'],
        request: {
            body: {
                content: {
                    'application/json': {
                        schema: CreateCustomerRequestSchema
                    }
                }
            }
        },
        responses: {
            201: {
                description: 'Customer created successfully',
                content: {
                    'application/json': {
                        schema: CustomerSuccessResponseSchema
                    }
                }
            },
            400: {
                description: 'Bad Request - Invalid customer data',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            409: {
                description: 'Conflict - Customer already exists',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            403: {
                description: 'Forbidden - Insufficient permissions',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            },
            500: {
                description: 'Internal Server Error',
                content: {
                    'application/json': {
                        schema: CustomerErrorResponseSchema
                    }
                }
            }
        }
    });

    const generator = new OpenApiGeneratorV3(registry.definitions);
    const doc = generator.generateDocument({
        openapi: '3.1.0',
        info: {
            title: 'AI-BOS Kernel Service Adapter API',
            version: '2.0.0',
            description: 'Backend for Frontend API with multi-SaaS integration, data aggregation, and ERP access'
        },
        servers: [
            { url: '/', description: 'Current environment' }
        ],
        tags: [
            { name: 'Health', description: 'Service health monitoring' },
            { name: 'Resources', description: 'ERP resource operations' },
            { name: 'Methods', description: 'ERP method execution' },
            { name: 'Upload', description: 'File upload operations' },
            { name: 'Monitoring', description: 'Metrics and observability' },
            { name: 'Data Aggregation', description: 'Multi-source data aggregation and transformation' },
            { name: 'Internal', description: 'Internal admin endpoints' },
            { name: 'Service Adapters', description: 'Service adapter management and health monitoring' },
            { name: 'Customers', description: 'Customer management operations with Result pattern and presenter layer' }
        ]
    });

    return doc;
}

import { OpenAPIRegistry, OpenApiGeneratorV3, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Extend Zod with OpenAPI
extendZodWithOpenApi(z);

const registry = new OpenAPIRegistry();

// Define basic schemas
const HealthCheckSchema = z.object({
    rid: z.string(),
    status: z.literal('ok'),
    data: z.object({
        status: z.enum(['UP', 'DOWN', 'DEGRADED']),
        version: z.string(),
        uptime: z.number(),
        checks: z.array(z.object({
            name: z.string(),
            status: z.enum(['UP', 'DOWN']),
            duration: z.number(),
            details: z.record(z.unknown()).optional()
        })).optional()
    })
}).openapi('HealthCheckResponse');

const MethodCallSchema = z.object({
    name: z.string(),
    payload: z.record(z.unknown()).optional()
}).openapi('MethodCall');

const ResourceListSchema = z.object({
    rid: z.string(),
    status: z.literal('ok'),
    data: z.object({
        items: z.array(z.record(z.unknown())),
        total: z.number().optional(),
        hasMore: z.boolean().optional(),
        nextOffset: z.string().optional()
    }),
    meta: z.object({
        cache: z.enum(['HIT', 'MISS']).optional(),
        performance: z.object({
            duration: z.number(),
            upstream: z.number().optional()
        }).optional()
    }).optional()
}).openapi('ResourceListResponse');

// Register paths
registry.registerPath({
    method: 'get',
    path: '/api/health',
    summary: 'Health check endpoint',
    tags: ['Health'],
    responses: {
        200: {
            description: 'Health check successful',
            content: {
                'application/json': {
                    schema: HealthCheckSchema
                }
            }
        }
    }
});

registry.registerPath({
    method: 'get',
    path: '/api/erp/resource/{doctype}',
    summary: 'Get resource list',
    tags: ['Resources'],
    parameters: [
        {
            name: 'doctype',
            in: 'path',
            required: true,
            schema: z.string().openapi({ example: 'Customer' })
        },
        {
            name: 'limit',
            in: 'query',
            required: false,
            schema: z.number().int().min(1).max(100).openapi({ example: 20 })
        },
        {
            name: 'fields',
            in: 'query',
            required: false,
            schema: z.string().openapi({ example: '["name", "customer_name"]' })
        }
    ],
    responses: {
        200: {
            description: 'Resource list retrieved successfully',
            content: {
                'application/json': {
                    schema: ResourceListSchema
                }
            }
        },
        403: {
            description: 'Resource access forbidden'
        },
        429: {
            description: 'Rate limit exceeded'
        }
    }
});

registry.registerPath({
    method: 'post',
    path: '/api/erp/method',
    summary: 'Execute ERP method',
    tags: ['Methods'],
    requestBody: {
        required: true,
        content: {
            'application/json': {
                schema: MethodCallSchema
            }
        }
    },
    responses: {
        200: {
            description: 'Method executed successfully'
        },
        400: {
            description: 'Invalid method call format'
        },
        403: {
            description: 'Method not allowed'
        }
    }
});

registry.registerPath({
    method: 'post',
    path: '/api/erp/upload',
    summary: 'Upload file to ERP',
    tags: ['Upload'],
    requestBody: {
        required: true,
        content: {
            'multipart/form-data': {
                schema: z.object({
                    file: z.string().openapi({ format: 'binary' }),
                    doctype: z.string().optional(),
                    docname: z.string().optional(),
                    fieldname: z.string().optional()
                })
            }
        }
    },
    responses: {
        200: {
            description: 'File uploaded successfully'
        },
        400: {
            description: 'Invalid upload request'
        }
    }
});

registry.registerPath({
    method: 'get',
    path: '/api/metrics',
    summary: 'Prometheus metrics endpoint',
    tags: ['Monitoring'],
    responses: {
        200: {
            description: 'Prometheus metrics',
            content: {
                'text/plain': {
                    schema: z.string()
                }
            }
        }
    }
});

// Generate OpenAPI document
const generator = new OpenApiGeneratorV3(registry.definitions);
const doc = generator.generateDocument({
    openapi: '3.1.0',
    info: {
        title: 'AI-BOS BFF API',
        version: process.env.npm_package_version ?? '1.0.0',
        description: 'Backend for Frontend API providing secure access to ERP resources',
        contact: {
            name: 'AI-BOS Architecture Team'
        }
    },
    servers: [
        {
            url: '{protocol}://{host}:{port}',
            description: 'BFF Server',
            variables: {
                protocol: {
                    enum: ['http', 'https'],
                    default: 'http'
                },
                host: {
                    default: 'localhost'
                },
                port: {
                    default: '3000'
                }
            }
        }
    ],
    security: [
        {
            ApiKeyAuth: []
        }
    ],
    components: {
        securitySchemes: {
            ApiKeyAuth: {
                type: 'apiKey',
                in: 'header',
                name: 'X-API-Key'
            }
        }
    }
});

// Ensure output directory exists
const outDir = join('acceptance', process.env.ACCEPTANCE_DATE ?? '2025-09-05', 'openapi');
mkdirSync(outDir, { recursive: true });

// Write OpenAPI spec
writeFileSync(join(outDir, 'openapi.json'), JSON.stringify(doc, null, 2));
writeFileSync(join(outDir, 'openapi.yaml'),
    JSON.stringify(doc, null, 2)
        .replace(/^{/, '')
        .replace(/}$/, '')
        .replace(/"/g, '')
        .replace(/,\n/g, '\n')
);

console.log(`✅ OpenAPI specification generated: ${outDir}/openapi.json`);
console.log(`✅ OpenAPI YAML generated: ${outDir}/openapi.yaml`);
import { OpenAPIRegistry, OpenApiGeneratorV3, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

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

    const generator = new OpenApiGeneratorV3(registry.definitions);
    const doc = generator.generateDocument({
        openapi: '3.1.0',
        info: {
            title: 'AI-BOS BFF API',
            version: '1.0.0',
            description: 'Backend for Frontend API providing secure access to ERP resources'
        },
        servers: [
            { url: '/', description: 'Current environment' }
        ],
        tags: [
            { name: 'Health', description: 'Service health monitoring' },
            { name: 'Resources', description: 'ERP resource operations' },
            { name: 'Methods', description: 'ERP method execution' },
            { name: 'Upload', description: 'File upload operations' },
            { name: 'Monitoring', description: 'Metrics and observability' }
        ]
    });

    return doc;
}

import { z } from 'zod';

// Request/Response schemas for contract-first development
export const ResourceListRequestSchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    fields: z.array(z.string()).optional(),
    filters: z.record(z.unknown()).optional(),
    orderBy: z.string().optional(),
    offset: z.string().optional(),
});

export const ResourceListResponseSchema = z.object({
    items: z.array(z.record(z.unknown())),
    total: z.number().int().min(0).optional(),
    nextOffset: z.string().optional(),
    hasMore: z.boolean().optional(),
});

export const MethodRequestSchema = z.object({
    doctype: z.string().optional(),
    name: z.string().optional(),
    fieldname: z.string().optional(),
    filters: z.record(z.unknown()).optional(),
    args: z.record(z.unknown()).optional(),
});

export const HealthCheckResponseSchema = z.object({
    status: z.enum(['UP', 'DOWN', 'DEGRADED']),
    timestamp: z.string(),
    version: z.string(),
    checks: z.array(z.object({
        name: z.string(),
        status: z.enum(['UP', 'DOWN', 'DEGRADED']),
        duration: z.number(),
        details: z.record(z.unknown()).optional(),
    })),
    metadata: z.object({
        uptime: z.number(),
        memory: z.record(z.number()),
        environment: z.string(),
    }),
});

export const UploadRequestSchema = z.object({
    doctype: z.string().optional(),
    docname: z.string().optional(),
    fieldname: z.string().optional(),
});

export const UploadResponseSchema = z.object({
    file_url: z.string(),
    file_name: z.string(),
    mime_type: z.string(),
    size: z.number(),
});

// Type exports
export type ResourceListRequest = z.infer<typeof ResourceListRequestSchema>;
export type ResourceListResponse = z.infer<typeof ResourceListResponseSchema>;
export type MethodRequest = z.infer<typeof MethodRequestSchema>;
export type HealthCheckResponse = z.infer<typeof HealthCheckResponseSchema>;
export type UploadRequest = z.infer<typeof UploadRequestSchema>;
export type UploadResponse = z.infer<typeof UploadResponseSchema>;

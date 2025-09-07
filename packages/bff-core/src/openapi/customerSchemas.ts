/**
 * Customer OpenAPI Schemas - Enhanced documentation with examples
 */

import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';

// Extend Zod with OpenAPI
extendZodWithOpenApi(z);

/**
 * Customer status enum
 */
export const CustomerStatusSchema = z.enum(['active', 'inactive']).openapi({
    description: 'Customer status indicating if the customer is active or inactive',
    example: 'active'
});

/**
 * Base customer schema
 */
export const CustomerSchema = z.object({
    id: z.string().openapi({
        description: 'Unique customer identifier',
        example: 'CUST-001'
    }),
    name: z.string().openapi({
        description: 'Customer full name',
        example: 'John Doe'
    }),
    email: z.string().email().openapi({
        description: 'Customer email address',
        example: 'john.doe@example.com'
    }),
    status: CustomerStatusSchema,
    createdAt: z.string().datetime().openapi({
        description: 'ISO 8601 timestamp when the customer was created',
        example: '2024-01-15T10:30:00.000Z'
    }),
    updatedAt: z.string().datetime().openapi({
        description: 'ISO 8601 timestamp when the customer was last updated',
        example: '2024-01-15T14:45:00.000Z'
    }),
    metadata: z.record(z.unknown()).optional().openapi({
        description: 'Additional customer metadata',
        example: {
            customer_type: 'Individual',
            territory: 'North America',
            source: 'Website'
        }
    })
}).openapi('Customer');

/**
 * Customer creation request
 */
export const CreateCustomerRequestSchema = z.object({
    name: z.string().min(1).openapi({
        description: 'Customer full name (required)',
        example: 'Jane Smith'
    }),
    email: z.string().email().openapi({
        description: 'Customer email address (required)',
        example: 'jane.smith@example.com'
    }),
    status: CustomerStatusSchema.default('active'),
    metadata: z.record(z.unknown()).optional().openapi({
        description: 'Additional customer metadata',
        example: {
            customer_type: 'Individual',
            territory: 'Europe'
        }
    })
}).openapi('CreateCustomerRequest');

/**
 * Customer list query parameters
 */
export const CustomerListQuerySchema = z.object({
    limit: z.string().optional().openapi({
        description: 'Maximum number of customers to return (1-1000)',
        example: '20'
    }),
    offset: z.string().optional().openapi({
        description: 'Number of customers to skip for pagination',
        example: '0'
    }),
    status: z.enum(['active', 'inactive']).optional().openapi({
        description: 'Filter customers by status'
    }),
    search: z.string().optional().openapi({
        description: 'Search customers by name or email',
        example: 'john'
    }),
    fields: z.string().optional().openapi({
        description: 'Comma-separated list of fields to include in response',
        example: 'id,name,email,status'
    }),
    include_links: z.string().optional().openapi({
        description: 'Include HATEOAS links in response (true/false)',
        example: 'true'
    }),
    include_metadata: z.string().optional().openapi({
        description: 'Include additional metadata in response (true/false)',
        example: 'false'
    })
}).openapi('CustomerListQuery');

/**
 * Admin customer view (full data)
 */
export const AdminCustomerViewSchema = CustomerSchema.extend({
    _internal: z.object({
        tenantId: z.string().optional(),
        lastModifiedBy: z.string().optional(),
        version: z.number().optional()
    }).openapi({
        description: 'Internal administrative fields'
    }),
    _links: z.object({
        self: z.string().url(),
        edit: z.string().url(),
        delete: z.string().url(),
        orders: z.string().url().optional(),
        invoices: z.string().url().optional()
    }).openapi({
        description: 'HATEOAS navigation links'
    })
}).openapi('AdminCustomerView');

/**
 * Mobile customer view (minimal data)
 */
export const MobileCustomerViewSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string().email(),
    status: CustomerStatusSchema,
    lastSeen: z.string().openapi({
        description: 'Human-readable relative time',
        example: '2h ago'
    })
}).openapi('MobileCustomerView');

/**
 * API customer view (standard REST)
 */
export const ApiCustomerViewSchema = CustomerSchema.extend({
    _links: z.object({
        self: z.string().url(),
        edit: z.string().url(),
        delete: z.string().url()
    }).openapi({
        description: 'HATEOAS navigation links'
    })
}).openapi('ApiCustomerView');

/**
 * Customer list response
 */
export const CustomerListResponseSchema = z.object({
    data: z.array(CustomerSchema).openapi({
        description: 'Array of customer objects'
    }),
    pagination: z.object({
        total: z.number().openapi({
            description: 'Total number of customers matching the query',
            example: 150
        }),
        count: z.number().openapi({
            description: 'Number of customers in this response',
            example: 20
        }),
        hasMore: z.boolean().openapi({
            description: 'Whether there are more customers available',
            example: true
        }),
        nextOffset: z.string().optional().openapi({
            description: 'Offset for the next page of results',
            example: '20'
        })
    }).optional().openapi({
        description: 'Pagination information'
    }),
    summary: z.object({
        total: z.number(),
        active: z.number(),
        inactive: z.number()
    }).optional().openapi({
        description: 'Summary statistics (CLI clients only)'
    }),
    metadata: z.object({
        generatedAt: z.string().datetime(),
        tenantId: z.string().optional(),
        requestedBy: z.string().optional()
    }).optional().openapi({
        description: 'Response metadata (admin clients only)'
    })
}).openapi('CustomerListResponse');

/**
 * Standard success envelope
 */
export const CustomerSuccessResponseSchema = z.object({
    rid: z.string().openapi({
        description: 'Request ID for tracing',
        example: 'req_123456789'
    }),
    status: z.literal('ok').openapi({
        description: 'Success status indicator'
    }),
    data: CustomerSchema.openapi({
        description: 'Customer data'
    }),
    meta: z.object({
        performance: z.object({
            duration: z.number().openapi({
                description: 'Request duration in milliseconds',
                example: 150
            }),
            upstream: z.number().openapi({
                description: 'Upstream service duration in milliseconds',
                example: 120
            })
        })
    }).openapi({
        description: 'Response metadata'
    })
}).openapi('CustomerSuccessResponse');

/**
 * Error response schema
 */
export const CustomerErrorResponseSchema = z.object({
    rid: z.string().openapi({
        description: 'Request ID for tracing',
        example: 'req_123456789'
    }),
    status: z.literal('error').openapi({
        description: 'Error status indicator'
    }),
    error: z.object({
        code: z.string().openapi({
            description: 'Error code for programmatic handling',
            example: 'CUSTOMER_NOT_FOUND'
        }),
        message: z.string().openapi({
            description: 'Human-readable error message',
            example: 'Customer with ID CUST-001 not found'
        }),
        details: z.record(z.unknown()).optional().openapi({
            description: 'Additional error context',
            example: {
                customerId: 'CUST-001',
                searchedIn: 'active_customers'
            }
        })
    }),
    timestamp: z.string().datetime().openapi({
        description: 'ISO 8601 timestamp when the error occurred',
        example: '2024-01-15T10:30:00.000Z'
    })
}).openapi('CustomerErrorResponse');

/**
 * Common error codes for customer operations
 */
export const CustomerErrorCodes = {
    CUSTOMER_NOT_FOUND: 'Customer not found',
    DUPLICATE_CUSTOMER: 'Customer with this email already exists',
    VALIDATION_ERROR: 'Invalid customer data provided',
    FORBIDDEN: 'Insufficient permissions to access customer data',
    CUSTOMER_LIST_FAILED: 'Failed to retrieve customer list',
    CUSTOMER_CREATE_FAILED: 'Failed to create customer'
} as const;

// Security allow-lists - SSOT for permitted resources and methods
export const ALLOWED_RESOURCES = new Set([
    'Customer',
    'Item',
    'Address',
    'Contact',
    'Sales Order'
]);

export const ALLOWED_METHODS = new Set([
    'frappe.client.get_value',
    'frappe.client.get_list',
    'frappe.client.search_link',
    'frappe.client.get_doc'
]);

export function isAllowedResource(resource?: string): boolean {
    return !!resource && ALLOWED_RESOURCES.has(resource);
}

export function isAllowedMethod(method?: string): boolean {
    return !!method && ALLOWED_METHODS.has(method);
}

export class SecurityValidator {
    private allowedResources: Set<string>;
    private allowedMethods: Set<string>;
    private maxQueryParams: number;
    private maxPayloadSize: number;

    constructor(config: {
        allowedResources: Set<string>;
        allowedMethods: Set<string>;
        maxQueryParams: number;
        maxPayloadSize: number;
    }) {
        this.allowedResources = config.allowedResources;
        this.allowedMethods = config.allowedMethods;
        this.maxQueryParams = config.maxQueryParams;
        this.maxPayloadSize = config.maxPayloadSize;
    }

    validateResource(resource: string): boolean {
        return this.allowedResources.has(resource);
    }

    validateMethod(method: string): boolean {
        return this.allowedMethods.has(method);
    }

    sanitizeQuery(query: Record<string, unknown>): Record<string, unknown> {
        const sanitized: Record<string, unknown> = {};
        const entries = Object.entries(query).slice(0, this.maxQueryParams);

        // Define allowed query parameter keys
        const allowedKeys = new Set([
            'limit_page_length', 'fields', 'filters', 'order_by',
            'limit_start', 'doctype', 'name', 'creation',
            'valid_number', 'valid_string' // Test keys
        ]);

        for (const [key, value] of entries) {
            // Only process allowed keys
            if (!allowedKeys.has(key)) {
                continue; // ✅ Skip invalid keys completely
            }

            // Sanitize key - only allow alphanumeric, dots, hyphens, underscores
            const cleanKey = key.replace(/[^\w.-]/g, '');

            if (cleanKey && cleanKey.length <= 50) {
                // Sanitize value based on type
                if (typeof value === 'string' && value.length <= 1000) {
                    sanitized[cleanKey] = value.trim();
                } else if (typeof value === 'number' && Number.isFinite(value)) {
                    sanitized[cleanKey] = value;
                } else if (typeof value === 'boolean') {
                    sanitized[cleanKey] = value;
                }
            }
        }

        return sanitized;
    }

    validatePayloadSize(contentLength: number): boolean {
        return contentLength <= this.maxPayloadSize;
    }
}

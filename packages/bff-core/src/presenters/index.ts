/**
 * Presenter Layer - Client-Specific Response Shaping
 * Clean separation between service data and client views
 */

/**
 * Base presenter interface
 */
export interface Presenter<TInput, TOutput> {
    present(data: TInput): TOutput;
}

/**
 * Collection presenter for arrays
 */
export interface CollectionPresenter<TInput, TOutput> {
    presentCollection(data: TInput[]): TOutput[];
    presentItem(data: TInput): TOutput;
}

/**
 * Client types for different presentation needs
 */
export type ClientType = 'admin' | 'mobile' | 'api' | 'cli' | 'webhook';

/**
 * Presentation context for conditional logic
 */
export interface PresentationContext {
    clientType: ClientType;
    userScopes: string[];
    includeMetadata?: boolean;
    includeLinks?: boolean;
    fieldFilter?: string[];
    tenantId?: string;
}

/**
 * Multi-client presenter that can handle different client types
 */
export abstract class MultiClientPresenter<TInput, TOutput> {
    abstract presentForClient(data: TInput, context: PresentationContext): TOutput;

    /**
     * Present collection with client-specific formatting
     */
    presentCollectionForClient(data: TInput[], context: PresentationContext): TOutput[] {
        return data.map(item => this.presentForClient(item, context));
    }

    /**
     * Helper to check if field should be included
     */
    protected shouldIncludeField(fieldName: string, context: PresentationContext): boolean {
        if (context.fieldFilter) {
            return context.fieldFilter.includes(fieldName);
        }
        return true;
    }

    /**
     * Helper to check if user has required scope
     */
    protected hasScope(requiredScope: string, context: PresentationContext): boolean {
        return context.userScopes.includes(requiredScope) || context.userScopes.includes('admin');
    }
}

/**
 * Utility functions for common presentation patterns
 */
export const PresentationUtils = {
    /**
     * Generate HATEOAS links for REST APIs
     */
    generateLinks(resourceType: string, resourceId: string, baseUrl: string = '/api') {
        return {
            self: `${baseUrl}/${resourceType}/${resourceId}`,
            edit: `${baseUrl}/${resourceType}/${resourceId}`,
            delete: `${baseUrl}/${resourceType}/${resourceId}`
        };
    },

    /**
     * Filter object by allowed fields
     */
    filterFields<T extends Record<string, unknown>>(
        data: T,
        allowedFields: string[]
    ): Partial<T> {
        const filtered: Partial<T> = {};
        for (const field of allowedFields) {
            if (field in data) {
                filtered[field as keyof T] = data[field as keyof T];
            }
        }
        return filtered;
    },

    /**
     * Mask sensitive fields
     */
    maskSensitiveFields<T extends Record<string, unknown>>(
        data: T,
        sensitiveFields: string[] = ['password', 'token', 'secret', 'key']
    ): T {
        const masked = { ...data };
        for (const field of sensitiveFields) {
            if (field in masked) {
                masked[field as keyof T] = '***MASKED***' as T[keyof T];
            }
        }
        return masked;
    },

    /**
     * Add computed fields
     */
    addComputedFields<T extends Record<string, unknown>>(
        data: T,
        computedFields: Record<string, (data: T) => unknown>
    ): T & Record<string, unknown> {
        const result = { ...data } as T & Record<string, unknown>;
        for (const [fieldName, computeFn] of Object.entries(computedFields)) {
            (result as any)[fieldName] = computeFn(data);
        }
        return result;
    },

    /**
     * Format timestamps for different clients
     */
    formatTimestamp(timestamp: string, clientType: ClientType): string {
        const date = new Date(timestamp);

        switch (clientType) {
            case 'mobile':
                // Relative time for mobile
                const now = new Date();
                const diffMs = now.getTime() - date.getTime();
                const diffMins = Math.floor(diffMs / 60000);
                const diffHours = Math.floor(diffMins / 60);
                const diffDays = Math.floor(diffHours / 24);

                if (diffMins < 1) return 'just now';
                if (diffMins < 60) return `${diffMins}m ago`;
                if (diffHours < 24) return `${diffHours}h ago`;
                if (diffDays < 7) return `${diffDays}d ago`;
                return date.toLocaleDateString();

            case 'admin':
                // Full timestamp for admin
                return date.toISOString();

            case 'api':
            case 'webhook':
                // ISO string for APIs
                return date.toISOString();

            case 'cli':
                // Human readable for CLI
                return date.toLocaleString();

            default:
                return date.toISOString();
        }
    }
};

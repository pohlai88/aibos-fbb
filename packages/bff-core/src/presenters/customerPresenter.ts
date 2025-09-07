/**
 * Customer Presenter - Client-specific customer data formatting
 */

import {
    MultiClientPresenter,
    PresentationUtils
} from './index.js';
import type { PresentationContext } from './index.js';
import type { Customer } from '../services/customer.service.js';

// Re-export for convenience
export type { PresentationContext };

/**
 * Admin view - full data with metadata
 */
export interface AdminCustomerView {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'inactive';
    createdAt: string;
    updatedAt: string;
    metadata: Record<string, unknown>;
    _internal: {
        tenantId?: string;
        lastModifiedBy?: string;
        version?: number;
    };
    _links: {
        self: string;
        edit: string;
        delete: string;
        orders?: string;
        invoices?: string;
    };
}

/**
 * Mobile view - minimal data for performance
 */
export interface MobileCustomerView {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'inactive';
    lastSeen: string; // Relative time
}

/**
 * API view - standard REST format
 */
export interface ApiCustomerView {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'inactive';
    createdAt: string;
    updatedAt: string;
    _links: {
        self: string;
        edit: string;
        delete: string;
    };
}

/**
 * CLI view - human readable format
 */
export interface CliCustomerView {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'inactive';
    created: string; // Human readable
    updated: string; // Human readable
    summary: string; // One-line summary
}

/**
 * Webhook view - event-optimized format
 */
export interface WebhookCustomerView {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'inactive';
    changedAt: string;
    changeType: 'created' | 'updated' | 'deleted';
    changes?: Record<string, { from: unknown; to: unknown }>;
}

/**
 * Union type for all customer views
 */
export type CustomerView =
    | AdminCustomerView
    | MobileCustomerView
    | ApiCustomerView
    | CliCustomerView
    | WebhookCustomerView;

/**
 * Customer presenter with client-specific formatting
 */
export class CustomerPresenter extends MultiClientPresenter<Customer, CustomerView> {

    presentForClient(customer: Customer, context: PresentationContext): CustomerView {
        switch (context.clientType) {
            case 'admin':
                return this.presentForAdmin(customer, context);
            case 'mobile':
                return this.presentForMobile(customer, context);
            case 'api':
                return this.presentForApi(customer, context);
            case 'cli':
                return this.presentForCli(customer, context);
            case 'webhook':
                return this.presentForWebhook(customer, context);
            default:
                return this.presentForApi(customer, context);
        }
    }

    /**
     * Admin presentation - full data with internal fields
     */
    private presentForAdmin(customer: Customer, context: PresentationContext): AdminCustomerView {
        const baseUrl = '/api/customers';

        return {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            status: customer.status,
            createdAt: customer.createdAt,
            updatedAt: customer.updatedAt,
            metadata: customer.metadata || {},
            _internal: {
                tenantId: context.tenantId,
                lastModifiedBy: 'system', // Would come from audit log
                version: 1 // Would come from versioning system
            },
            _links: {
                ...PresentationUtils.generateLinks('customers', customer.id, baseUrl),
                orders: `${baseUrl}/${customer.id}/orders`,
                invoices: `${baseUrl}/${customer.id}/invoices`
            }
        };
    }

    /**
     * Mobile presentation - minimal data for performance
     */
    private presentForMobile(customer: Customer, context: PresentationContext): MobileCustomerView {
        return {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            status: customer.status,
            lastSeen: PresentationUtils.formatTimestamp(customer.updatedAt, 'mobile')
        };
    }

    /**
     * API presentation - standard REST format
     */
    private presentForApi(customer: Customer, context: PresentationContext): ApiCustomerView {
        const result: ApiCustomerView = {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            status: customer.status,
            createdAt: customer.createdAt,
            updatedAt: customer.updatedAt,
            _links: PresentationUtils.generateLinks('customers', customer.id)
        };

        // Apply field filtering if specified
        if (context.fieldFilter) {
            const filtered = PresentationUtils.filterFields(result as any, context.fieldFilter);
            return filtered as ApiCustomerView;
        }

        return result;
    }

    /**
     * CLI presentation - human readable format
     */
    private presentForCli(customer: Customer, context: PresentationContext): CliCustomerView {
        return {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            status: customer.status,
            created: PresentationUtils.formatTimestamp(customer.createdAt, 'cli'),
            updated: PresentationUtils.formatTimestamp(customer.updatedAt, 'cli'),
            summary: `${customer.name} (${customer.email}) - ${customer.status}`
        };
    }

    /**
     * Webhook presentation - event-optimized format
     */
    private presentForWebhook(customer: Customer, context: PresentationContext): WebhookCustomerView {
        return {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            status: customer.status,
            changedAt: new Date().toISOString(),
            changeType: 'updated', // Would be determined by the webhook trigger
            changes: {
                // Example of change tracking - would be populated by change detection
                status: { from: 'inactive', to: customer.status }
            }
        };
    }
}

/**
 * Customer list presenter for collections
 */
export class CustomerListPresenter {
    private customerPresenter = new CustomerPresenter();

    presentList(
        customers: Customer[],
        context: PresentationContext,
        pagination?: {
            total: number;
            hasMore: boolean;
            nextOffset?: string;
        }
    ) {
        const presentedCustomers = this.customerPresenter.presentCollectionForClient(
            customers,
            context
        );

        // Base response
        const response: any = {
            data: presentedCustomers
        };

        // Add pagination for API clients
        if (context.clientType === 'api' || context.clientType === 'admin') {
            if (pagination) {
                response.pagination = {
                    total: pagination.total,
                    count: customers.length,
                    hasMore: pagination.hasMore,
                    ...(pagination.nextOffset && { nextOffset: pagination.nextOffset })
                };
            }
        }

        // Add summary for CLI
        if (context.clientType === 'cli') {
            response.summary = {
                total: customers.length,
                active: customers.filter(c => c.status === 'active').length,
                inactive: customers.filter(c => c.status === 'inactive').length
            };
        }

        // Add metadata for admin
        if (context.clientType === 'admin' && context.includeMetadata) {
            response.metadata = {
                generatedAt: new Date().toISOString(),
                tenantId: context.tenantId,
                requestedBy: 'admin-user' // Would come from context
            };
        }

        return response;
    }
}

/**
 * Factory function for easy presenter creation
 */
export function createCustomerPresenter() {
    return new CustomerPresenter();
}

export function createCustomerListPresenter() {
    return new CustomerListPresenter();
}

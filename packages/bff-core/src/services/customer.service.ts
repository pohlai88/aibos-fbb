/**
 * Customer Service - Example of Result Pattern Usage
 * Demonstrates clean error handling without exceptions
 */

import {
    Result,
    success,
    failure,
    ServiceError,
    wrapAsync,
    chain,
    map
} from '../utils/result.js';
import { ERPClient } from '../integrations/erpClient.js';
import type { StandardRequestContext } from '../contracts/requestContext.js';

export interface Customer {
    id: string;
    name: string;
    email: string;
    status: 'active' | 'inactive';
    createdAt: string;
    updatedAt: string;
    metadata?: Record<string, unknown>;
}

export interface CustomerListOptions {
    limit?: number;
    offset?: number;
    status?: 'active' | 'inactive';
    search?: string;
}

export interface CustomerListResult {
    customers: Customer[];
    total: number;
    hasMore: boolean;
    nextOffset?: string;
}

export class CustomerService {
    constructor(private erpClient: ERPClient) { }

    /**
     * Fetch a single customer by ID
     */
    async getCustomer(
        id: string,
        context: StandardRequestContext
    ): Promise<Result<Customer, ServiceError>> {
        // Validate input
        if (!id || typeof id !== 'string' || id.trim() === '') {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Customer ID is required and must be a non-empty string',
                { customerId: id },
                400
            ));
        }

        // Check authorization
        if (!context.scopes.includes('customer:read') && !context.scopes.includes('admin')) {
            return failure(new ServiceError(
                'FORBIDDEN',
                'Insufficient permissions to read customer data',
                { requiredScopes: ['customer:read', 'admin'], userScopes: context.scopes },
                403
            ));
        }

        // Fetch from ERP with error handling
        const erpResult = await wrapAsync(
            this.erpClient.getResourceList({
                doctype: 'Customer',
                filters: { name: id },
                limit: 1
            }),
            'ERP_FETCH_ERROR'
        );

        if (!erpResult.success) {
            return chain(erpResult, () => failure(new ServiceError(
                'CUSTOMER_NOT_FOUND',
                `Customer with ID ${id} not found`,
                { customerId: id, originalError: erpResult.error.message },
                404
            )));
        }

        // Check if customer was found
        if (!erpResult.data.data || erpResult.data.data.length === 0) {
            return failure(new ServiceError(
                'CUSTOMER_NOT_FOUND',
                `Customer with ID ${id} not found`,
                { customerId: id },
                404
            ));
        }

        // Transform ERP response to our domain model
        return map(erpResult, (erpData: any) => this.transformERPCustomer(erpData.data[0]));
    }

    /**
     * List customers with filtering and pagination
     */
    async listCustomers(
        options: CustomerListOptions,
        context: StandardRequestContext
    ): Promise<Result<CustomerListResult, ServiceError>> {
        // Check authorization
        if (!context.scopes.includes('customer:list') && !context.scopes.includes('admin')) {
            return failure(new ServiceError(
                'FORBIDDEN',
                'Insufficient permissions to list customers',
                { requiredScopes: ['customer:list', 'admin'], userScopes: context.scopes },
                403
            ));
        }

        // Validate options
        const validationResult = this.validateListOptions(options);
        if (!validationResult.success) {
            return validationResult;
        }

        // Build ERP query parameters
        const erpParams = {
            doctype: 'Customer',
            limit: options.limit || 20,
            offset: options.offset?.toString() || '0'
        };

        const filters: Record<string, unknown> = {};

        if (options.status) {
            filters['disabled'] = options.status === 'inactive' ? 1 : 0;
        }

        if (options.search) {
            filters['customer_name'] = ['like', `%${options.search}%`];
        }

        if (Object.keys(filters).length > 0) {
            (erpParams as any).filters = filters;
        }

        // Fetch from ERP
        const erpResult = await wrapAsync(
            this.erpClient.getResourceList(erpParams),
            'ERP_LIST_ERROR'
        );

        if (!erpResult.success) {
            return failure(new ServiceError(
                'CUSTOMER_LIST_FAILED',
                'Failed to fetch customer list from ERP',
                { options, originalError: erpResult.error.message },
                503
            ));
        }

        // Transform response
        return map(erpResult, (erpData: any) => ({
            customers: erpData.data?.map((item: any) => this.transformERPCustomer(item)) || [],
            total: erpData.total || 0,
            hasMore: erpData.has_next_page || false,
            nextOffset: erpData.next_cursor
        }));
    }

    /**
     * Create a new customer
     */
    async createCustomer(
        customerData: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>,
        context: StandardRequestContext
    ): Promise<Result<Customer, ServiceError>> {
        // Check authorization
        if (!context.scopes.includes('customer:write') && !context.scopes.includes('admin')) {
            return failure(new ServiceError(
                'FORBIDDEN',
                'Insufficient permissions to create customers',
                { requiredScopes: ['customer:write', 'admin'], userScopes: context.scopes },
                403
            ));
        }

        // Validate customer data
        const validationResult = this.validateCustomerData(customerData);
        if (!validationResult.success) {
            return validationResult;
        }

        // Transform to ERP format
        const erpData = {
            customer_name: customerData.name,
            customer_type: 'Individual',
            customer_group: 'All Customer Groups',
            territory: 'All Territories',
            email_id: customerData.email,
            disabled: customerData.status === 'inactive' ? 1 : 0,
            ...customerData.metadata
        };

        // Create in ERP using method call
        const erpResult = await wrapAsync(
            this.erpClient.callMethod({
                method: 'frappe.client.insert',
                args: {
                    doc: {
                        doctype: 'Customer',
                        ...erpData
                    }
                }
            }),
            'ERP_CREATE_ERROR'
        );

        if (!erpResult.success) {
            // Check for common ERP errors
            const errorMessage = erpResult.error.message.toLowerCase();
            if (errorMessage.includes('duplicate') || errorMessage.includes('already exists')) {
                return failure(new ServiceError(
                    'DUPLICATE_CUSTOMER',
                    `Customer with email ${customerData.email} already exists`,
                    { email: customerData.email },
                    409
                ));
            }

            return failure(new ServiceError(
                'CUSTOMER_CREATE_FAILED',
                'Failed to create customer in ERP',
                { customerData, originalError: erpResult.error.message },
                503
            ));
        }

        // Return the created customer
        return map(erpResult, (erpData: any) => this.transformERPCustomer(erpData.message || erpData));
    }

    /**
     * Transform ERP customer data to our domain model
     */
    private transformERPCustomer(erpData: any): Customer {
        return {
            id: erpData.name || erpData.customer_name,
            name: erpData.customer_name,
            email: erpData.email_id || '',
            status: erpData.disabled === 1 ? 'inactive' : 'active',
            createdAt: erpData.creation ? new Date(erpData.creation).toISOString() : new Date().toISOString(),
            updatedAt: erpData.modified ? new Date(erpData.modified).toISOString() : new Date().toISOString(),
            metadata: {
                customer_type: erpData.customer_type,
                customer_group: erpData.customer_group,
                territory: erpData.territory
            }
        };
    }

    /**
     * Validate list options
     */
    private validateListOptions(options: CustomerListOptions): Result<void, ServiceError> {
        if (options.limit && (options.limit < 1 || options.limit > 1000)) {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Limit must be between 1 and 1000',
                { limit: options.limit },
                400
            ));
        }

        if (options.offset && options.offset < 0) {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Offset must be non-negative',
                { offset: options.offset },
                400
            ));
        }

        if (options.search && options.search.length < 2) {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Search term must be at least 2 characters',
                { search: options.search },
                400
            ));
        }

        return success(undefined);
    }

    /**
     * Validate customer data
     */
    private validateCustomerData(data: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>): Result<void, ServiceError> {
        if (!data.name || data.name.trim() === '') {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Customer name is required',
                { name: data.name },
                400
            ));
        }

        if (!data.email || !this.isValidEmail(data.email)) {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Valid email address is required',
                { email: data.email },
                400
            ));
        }

        if (data.status && !['active', 'inactive'].includes(data.status)) {
            return failure(new ServiceError(
                'VALIDATION_ERROR',
                'Status must be either "active" or "inactive"',
                { status: data.status },
                400
            ));
        }

        return success(undefined);
    }

    /**
     * Simple email validation
     */
    private isValidEmail(email: string): boolean {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return emailRegex.test(email);
    }
}

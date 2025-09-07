/**
 * Customer Handler - Example of Result Pattern in HTTP Layer
 * Shows how to map Results to HTTP responses cleanly
 */

import {
    Result,
    ServiceError,
    errorToHttpResponse,
    isSuccess
} from '../utils/result.js';
import {
    buildContext,
    type StandardRequestContext
} from '../contracts/requestContext.js';
import {
    CustomerService,
    type Customer,
    type CustomerListOptions
} from '../services/customer.service.js';
import {
    CustomerPresenter,
    CustomerListPresenter,
    type PresentationContext
} from '../presenters/customerPresenter.js';
import { createJSONResponse } from '../utils/http.js';
import { ERPClient } from '../integrations/erpClient.js';

export class CustomerHandler {
    private customerService: CustomerService;
    private customerPresenter: CustomerPresenter;
    private customerListPresenter: CustomerListPresenter;

    constructor(erpClient: ERPClient) {
        this.customerService = new CustomerService(erpClient);
        this.customerPresenter = new CustomerPresenter();
        this.customerListPresenter = new CustomerListPresenter();
    }

    /**
     * GET /api/customers/:id
     */
    async getCustomer(request: Request): Promise<Response> {
        const context = buildContext(request, { route: 'GET /api/customers/:id' });

        // Extract customer ID from URL
        const url = new URL(request.url);
        const pathParts = url.pathname.split('/');
        const customerId = pathParts[pathParts.length - 1];

        if (!customerId) {
            const error = new ServiceError(
                'VALIDATION_ERROR',
                'Customer ID is required in URL path',
                {},
                400
            );
            const httpResponse = errorToHttpResponse(error, context.requestId);
            return createJSONResponse(httpResponse.body, httpResponse.status);
        }

        // Call service
        const result = await this.customerService.getCustomer(customerId, context);

        // Map Result to HTTP response with presentation
        return this.mapResultToResponse(result, context, request);
    }

    /**
     * GET /api/customers
     */
    async listCustomers(request: Request): Promise<Response> {
        const context = buildContext(request, { route: 'GET /api/customers' });

        // Extract query parameters
        const url = new URL(request.url);
        const options: CustomerListOptions = {
            limit: url.searchParams.get('limit') ? parseInt(url.searchParams.get('limit')!) : undefined,
            offset: url.searchParams.get('offset') ? parseInt(url.searchParams.get('offset')!) : undefined,
            status: url.searchParams.get('status') as 'active' | 'inactive' | undefined,
            search: url.searchParams.get('search') || undefined
        };

        // Call service
        const result = await this.customerService.listCustomers(options, context);

        // Map Result to HTTP response with presentation
        return this.mapListResultToResponse(result, context, request, options);
    }

    /**
     * POST /api/customers
     */
    async createCustomer(request: Request): Promise<Response> {
        const context = buildContext(request, { route: 'POST /api/customers' });

        try {
            // Parse request body
            const body = await request.json();

            // Validate required fields are present
            if (!body || typeof body !== 'object') {
                const error = new ServiceError(
                    'VALIDATION_ERROR',
                    'Request body must be a valid JSON object',
                    { body },
                    400
                );
                const httpResponse = errorToHttpResponse(error, context.requestId);
                return createJSONResponse(httpResponse.body, httpResponse.status);
            }

            // Validate required fields
            if (!(body as any).name || !(body as any).email) {
                const error = new ServiceError(
                    'VALIDATION_ERROR',
                    'Name and email are required fields',
                    { providedFields: Object.keys(body) },
                    400
                );
                const httpResponse = errorToHttpResponse(error, context.requestId);
                return createJSONResponse(httpResponse.body, httpResponse.status);
            }

            // Call service
            const result = await this.customerService.createCustomer(body as any, context);

            // Map Result to HTTP response with presentation
            return this.mapResultToResponse(result, context, request, 201);

        } catch (parseError) {
            const error = new ServiceError(
                'INVALID_JSON',
                'Request body contains invalid JSON',
                { parseError: parseError instanceof Error ? parseError.message : 'Unknown parse error' },
                400
            );
            const httpResponse = errorToHttpResponse(error, context.requestId);
            return createJSONResponse(httpResponse.body, httpResponse.status);
        }
    }

    /**
     * Map a single customer Result to HTTP Response with presentation
     */
    private mapResultToResponse(
        result: Result<Customer, ServiceError>,
        context: StandardRequestContext,
        request: Request,
        successStatus: number = 200
    ): Response {
        if (isSuccess(result)) {
            // Create presentation context
            const presentationContext = this.createPresentationContext(context, request);

            // Present the data
            const presentedData = this.customerPresenter.presentForClient(
                result.data,
                presentationContext
            );

            // Success response
            const body = {
                rid: context.requestId,
                status: 'ok' as const,
                data: presentedData,
                meta: {
                    performance: {
                        duration: 0,
                        upstream: 0
                    }
                }
            };
            return createJSONResponse(body, successStatus);
        } else {
            // Error response
            const httpResponse = errorToHttpResponse(result.error, context.requestId);
            return createJSONResponse(httpResponse.body, httpResponse.status);
        }
    }

    /**
     * Map a customer list Result to HTTP Response with presentation
     */
    private mapListResultToResponse(
        result: Result<any, ServiceError>, // CustomerListResult
        context: StandardRequestContext,
        request: Request,
        options: CustomerListOptions
    ): Response {
        if (isSuccess(result)) {
            // Create presentation context
            const presentationContext = this.createPresentationContext(context, request);

            // Present the list data
            const presentedData = this.customerListPresenter.presentList(
                result.data.customers,
                presentationContext,
                {
                    total: result.data.total,
                    hasMore: result.data.hasMore,
                    nextOffset: result.data.nextOffset
                }
            );

            // Success response
            const body = {
                rid: context.requestId,
                status: 'ok' as const,
                ...presentedData,
                meta: {
                    performance: {
                        duration: 0,
                        upstream: 0
                    }
                }
            };
            return createJSONResponse(body, 200);
        } else {
            // Error response
            const httpResponse = errorToHttpResponse(result.error, context.requestId);
            return createJSONResponse(httpResponse.body, httpResponse.status);
        }
    }

    /**
     * Create presentation context from request context
     */
    private createPresentationContext(
        context: StandardRequestContext,
        request: Request
    ): PresentationContext {
        // Determine client type from User-Agent or headers
        let clientType = context.labels.client_type;
        if (clientType === 'unknown') {
            clientType = 'api'; // Default to API
        }

        // Extract query parameters for field filtering
        const url = new URL(request.url);
        const fields = url.searchParams.get('fields');
        const includeLinks = url.searchParams.get('include_links') === 'true';
        const includeMetadata = url.searchParams.get('include_metadata') === 'true';

        return {
            clientType: clientType as any,
            userScopes: context.scopes,
            includeMetadata,
            includeLinks,
            fieldFilter: fields ? fields.split(',') : undefined,
            tenantId: context.tenantId
        };
    }
}

/**
 * Utility function to create customer handler routes for different frameworks
 */
export function createCustomerRoutes(erpClient: ERPClient) {
    const handler = new CustomerHandler(erpClient);

    return {
        // For Next.js
        getCustomer: (request: Request) => handler.getCustomer(request),
        listCustomers: (request: Request) => handler.listCustomers(request),
        createCustomer: (request: Request) => handler.createCustomer(request),

        // For Hono
        setupHonoRoutes: (app: any) => {
            app.get('/api/customers/:id', async (c: any) => {
                const response = await handler.getCustomer(c.req.raw);
                return c.body(await response.text(), response.status);
            });

            app.get('/api/customers', async (c: any) => {
                const response = await handler.listCustomers(c.req.raw);
                return c.body(await response.text(), response.status);
            });

            app.post('/api/customers', async (c: any) => {
                const response = await handler.createCustomer(c.req.raw);
                return c.body(await response.text(), response.status);
            });
        }
    };
}

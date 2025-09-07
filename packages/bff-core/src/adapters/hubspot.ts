/**
 * HubSpot Service Adapter
 * First SaaS integration for the kernel service adapter pattern
 */

import { BaseServiceAdapter } from './base-adapter.js';
import type { AdapterHealth } from './types.js';
import type { TokenProvider } from './auth.js';

type HubSpotConfig = {
    tenantId: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    tokenProvider: TokenProvider;
    baseUrl?: string; // default https://api.hubapi.com
    timeout?: number; // default 30000ms
};

interface HubSpotContact {
    id: string;
    properties: Record<string, string>;
    createdAt: string;
    updatedAt: string;
}

interface HubSpotCompany {
    id: string;
    properties: Record<string, string>;
    createdAt: string;
    updatedAt: string;
}

interface HubSpotDeal {
    id: string;
    properties: Record<string, string>;
    createdAt: string;
    updatedAt: string;
}

interface HubSpotResponse<T> {
    results: T[];
    total?: number;
    paging?: {
        next?: {
            after: string;
        };
    };
}

export class HubSpotAdapter extends BaseServiceAdapter {
    private tokens: Awaited<ReturnType<HubSpotConfig['tokenProvider']['get']>> = null;
    private baseUrl: string;
    private timeout: number;

    constructor(private hubSpotConfig: HubSpotConfig) {
        super('hubspot', 'HubSpot CRM', hubSpotConfig);
        this.baseUrl = hubSpotConfig.baseUrl ?? 'https://api.hubapi.com';
        this.timeout = hubSpotConfig.timeout ?? 30000;
    }

    override async init(): Promise<void> {
        this.log('info', 'Initializing HubSpot adapter');

        this.tokens = await this.hubSpotConfig.tokenProvider.get(
            this.hubSpotConfig.tenantId,
            this.id
        );

        if (!this.tokens?.accessToken) {
            throw new Error(`HubSpot tokens not provisioned for tenant: ${this.hubSpotConfig.tenantId}`);
        }

        this.log('info', 'HubSpot adapter initialized successfully');
    }

    private async api<T>(path: string, params?: Record<string, unknown>): Promise<T> {
        if (!this.tokens?.accessToken) {
            throw new Error('HubSpot adapter not initialized - call init() first');
        }

        const url = new URL(`${this.baseUrl}${path}`);

        // Add query parameters
        if (params) {
            Object.entries(params).forEach(([key, value]) => {
                if (value !== undefined && value !== null) {
                    url.searchParams.set(key, String(value));
                }
            });
        }

        const startTime = performance.now();

        try {
            const response = await fetch(url.toString(), {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${this.tokens.accessToken}`,
                    'Content-Type': 'application/json',
                    'User-Agent': 'AI-BOS-BFF/1.0',
                },
                signal: AbortSignal.timeout(this.timeout),
            });

            const duration = performance.now() - startTime;

            // Record metrics using existing production metrics system
            try {
                const { getProductionMetrics } = await import('../observability/productionMetrics.js');
                getProductionMetrics().recordExternalCall('hubspot', path, response.status, duration);
            } catch (error) {
                // Metrics recording failed, but don't fail the request
                this.log('warn', 'Failed to record metrics', { error: (error as Error).message });
            }

            // Record audit log
            try {
                const { AuditService } = await import('../services/audit.service.js');
                await AuditService.logEvent({
                    action: 'adapter.fetch',
                    resource: 'external_api',
                    details: {
                        adapter: this.id,
                        path,
                        status: response.status,
                        duration,
                        tenantId: this.hubSpotConfig.tenantId,
                    },
                    success: response.ok,
                    errorMessage: response.ok ? undefined : `HTTP ${response.status}`,
                });
            } catch (error) {
                // Audit logging failed, but don't fail the request
                this.log('warn', 'Failed to record audit log', { error: (error as Error).message });
            }

            if (!response.ok) {
                const errorText = await response.text();
                const error = new Error(`HubSpot API error ${response.status}: ${errorText}`);
                this.log('error', 'HubSpot API request failed', {
                    path,
                    status: response.status,
                    error: errorText,
                    duration,
                });
                throw error;
            }

            const data = await response.json();

            this.log('info', 'HubSpot API request successful', {
                path,
                status: response.status,
                duration,
                resultCount: Array.isArray((data as any)?.results) ? (data as any).results.length : 'N/A',
            });

            return data as T;
        } catch (error) {
            const duration = performance.now() - startTime;

            if (error instanceof Error) {
                this.log('error', 'HubSpot API request failed', {
                    path,
                    error: error.message,
                    duration,
                });
            }

            throw error;
        }
    }

    async health(): Promise<AdapterHealth> {
        try {
            // Lightweight health check - get current rate limits (cheap endpoint)
            // or fetch a single contact with minimal properties
            await this.api('/crm/v3/objects/contacts', {
                limit: 1,
                properties: 'email',
                archived: false,
            });

            return { ok: true };
        } catch (error) {
            return {
                ok: false,
                details: {
                    error: error instanceof Error ? error.message : 'Unknown error',
                    timestamp: new Date().toISOString(),
                }
            };
        }
    }

    async fetch<T>(resource: string, params?: Record<string, unknown>): Promise<T> {
        // Map canonical resources to HubSpot endpoints
        const resourceMap: Record<string, string> = {
            contacts: '/crm/v3/objects/contacts',
            companies: '/crm/v3/objects/companies',
            deals: '/crm/v3/objects/deals',
            tickets: '/crm/v3/objects/tickets',
            products: '/crm/v3/objects/products',
            quotes: '/crm/v3/objects/quotes',
            line_items: '/crm/v3/objects/line_items',
            calls: '/crm/v3/objects/calls',
            emails: '/crm/v3/objects/emails',
            meetings: '/crm/v3/objects/meetings',
            notes: '/crm/v3/objects/notes',
            tasks: '/crm/v3/objects/tasks',
        };

        const endpoint = resourceMap[resource] ?? resource; // Allow direct pass-through for admin/advanced usage

        return this.api<T>(endpoint, params);
    }

    /**
     * Convenience methods for common HubSpot operations
     */
    async getContacts(params?: {
        limit?: number;
        properties?: string[];
        after?: string;
        archived?: boolean;
    }): Promise<HubSpotResponse<HubSpotContact>> {
        const queryParams: Record<string, unknown> = {
            limit: params?.limit ?? 20,
            archived: params?.archived ?? false,
        };

        if (params?.properties) {
            queryParams['properties'] = params.properties.join(',');
        }

        if (params?.after) {
            queryParams['after'] = params.after;
        }

        return this.fetch<HubSpotResponse<HubSpotContact>>('contacts', queryParams);
    }

    async getCompanies(params?: {
        limit?: number;
        properties?: string[];
        after?: string;
        archived?: boolean;
    }): Promise<HubSpotResponse<HubSpotCompany>> {
        const queryParams: Record<string, unknown> = {
            limit: params?.limit ?? 20,
            archived: params?.archived ?? false,
        };

        if (params?.properties) {
            queryParams['properties'] = params.properties.join(',');
        }

        if (params?.after) {
            queryParams['after'] = params.after;
        }

        return this.fetch<HubSpotResponse<HubSpotCompany>>('companies', queryParams);
    }

    async getDeals(params?: {
        limit?: number;
        properties?: string[];
        after?: string;
        archived?: boolean;
    }): Promise<HubSpotResponse<HubSpotDeal>> {
        const queryParams: Record<string, unknown> = {
            limit: params?.limit ?? 20,
            archived: params?.archived ?? false,
        };

        if (params?.properties) {
            queryParams['properties'] = params.properties.join(',');
        }

        if (params?.after) {
            queryParams['after'] = params.after;
        }

        return this.fetch<HubSpotResponse<HubSpotDeal>>('deals', queryParams);
    }

    /**
     * Get adapter statistics for monitoring
     */
    getStats(): Record<string, unknown> {
        return {
            id: this.id,
            displayName: this.displayName,
            baseUrl: this.baseUrl,
            timeout: this.timeout,
            tenantId: this.hubSpotConfig.tenantId,
            hasTokens: !!this.tokens?.accessToken,
            tokenExpiry: this.tokens?.expiresAt ? new Date(this.tokens.expiresAt).toISOString() : null,
        };
    }
}

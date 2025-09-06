import type { SecurityConfig, BFFConfig } from '@aibos/bff-types';
import { logInfo, logWarn, logError } from '../observability/logger';

export interface TenantConfig {
    id: string;
    name: string;
    domains: string[];
    erpConfig: {
        baseUrl: string;
        apiKey: string;
        apiSecret: string;
    };
    security: Partial<SecurityConfig>;
    rateLimits: {
        [endpoint: string]: {
            capacity: number;
            refillRate: number;
        };
    };
    features: {
        uploadEnabled: boolean;
        maxUploadSize: number;
        allowedFileTypes: string[];
    };
}

export interface TenantContext {
    tenantId: string;
    config: TenantConfig;
}

export class TenantManager {
    private tenants: Map<string, TenantConfig> = new Map();
    private domainMap: Map<string, string> = new Map();

    constructor() {
        this.loadTenantConfigs();
    }

    private loadTenantConfigs(): void {
        // In production, this would load from a configuration service or database
        const defaultTenants: TenantConfig[] = [
            {
                id: 'default',
                name: 'Default Tenant',
                domains: ['localhost', '127.0.0.1'],
                erpConfig: {
                    baseUrl: process.env['ERP_BASE_URL'] || 'http://localhost:8000',
                    apiKey: process.env['ERP_API_KEY'] || '',
                    apiSecret: process.env['ERP_API_SECRET'] || ''
                },
                security: {
                    allowedResources: new Set(['Customer', 'Item', 'Sales Order']),
                    allowedMethods: new Set(['frappe.client.get_value', 'frappe.client.get_list'])
                },
                rateLimits: {
                    'api/erp/resource': { capacity: 100, refillRate: 10 },
                    'api/erp/method': { capacity: 50, refillRate: 5 }
                },
                features: {
                    uploadEnabled: true,
                    maxUploadSize: 10 * 1024 * 1024, // 10MB
                    allowedFileTypes: ['image/jpeg', 'image/png', 'application/pdf']
                }
            }
        ];

        for (const tenant of defaultTenants) {
            this.registerTenant(tenant);
        }
    }

    registerTenant(config: TenantConfig): void {
        this.tenants.set(config.id, config);

        // Map domains to tenant ID
        for (const domain of config.domains) {
            this.domainMap.set(domain, config.id);
        }

        logInfo('Tenant registered', {
            requestId: 'tenant-manager',
            operation: 'register_tenant',
            tenantId: config.id,
            domains: config.domains
        });
    }

    getTenantByDomain(domain: string): TenantContext | null {
        const tenantId = this.domainMap.get(domain);
        if (!tenantId) {
            return null;
        }

        const config = this.tenants.get(tenantId);
        if (!config) {
            return null;
        }

        return { tenantId, config };
    }

    getTenantById(tenantId: string): TenantContext | null {
        const config = this.tenants.get(tenantId);
        if (!config) {
            return null;
        }

        return { tenantId, config };
    }

    resolveTenant(request: Request): TenantContext {
        // Try explicit tenant header first
        const explicitTenantId = request.headers.get('X-Tenant-ID');
        if (explicitTenantId) {
            const tenant = this.getTenantById(explicitTenantId);
            if (tenant) {
                return tenant;
            }
        }

        // Fall back to domain-based resolution
        const url = new URL(request.url);
        const domain = url.hostname;

        const tenant = this.getTenantByDomain(domain);
        if (tenant) {
            return tenant;
        }

        // Default fallback
        const defaultTenant = this.getTenantById('default');
        if (!defaultTenant) {
            throw new Error('No default tenant configured');
        }

        return defaultTenant;
    }

    createTenantAwareConfig(baseConfig: BFFConfig, tenantContext: TenantContext): BFFConfig {
        const { config: tenantConfig } = tenantContext;

        return {
            ...baseConfig,
            security: {
                ...baseConfig.security,
                ...tenantConfig.security,
                // Merge allowed resources and methods
                allowedResources: tenantConfig.security.allowedResources || baseConfig.security.allowedResources,
                allowedMethods: tenantConfig.security.allowedMethods || baseConfig.security.allowedMethods
            },
            integrations: {
                ...baseConfig.integrations,
                erp: {
                    ...baseConfig.integrations.erp,
                    ...tenantConfig.erpConfig
                }
            },
            resilience: {
                ...baseConfig.resilience,
                rateLimit: {
                    ...baseConfig.resilience.rateLimit,
                    // Apply tenant-specific rate limits
                    ...Object.fromEntries(
                        Object.entries(tenantConfig.rateLimits).map(([endpoint, limits]) => [
                            endpoint,
                            {
                                ...baseConfig.resilience.rateLimit[endpoint],
                                capacity: limits.capacity,
                                refillRate: limits.refillRate,
                                keyGenerator: (req: Request) =>
                                    `${tenantContext.tenantId}:${req.headers.get('x-user-id') || req.headers.get('x-forwarded-for') || 'anonymous'}`
                            }
                        ])
                    )
                }
            }
        };
    }

    listTenants(): TenantConfig[] {
        return Array.from(this.tenants.values());
    }

    updateTenant(tenantId: string, updates: Partial<TenantConfig>): boolean {
        const existing = this.tenants.get(tenantId);
        if (!existing) {
            return false;
        }

        const updated = { ...existing, ...updates };
        this.tenants.set(tenantId, updated);

        logInfo('Tenant updated', {
            requestId: 'tenant-manager',
            operation: 'update_tenant',
            tenantId,
            updates: Object.keys(updates)
        });

        return true;
    }
}

import { describe, it, expect, beforeEach } from 'vitest';
import { TenantManager } from '../multitenancy/tenantManager';

describe('TenantManager', () => {
    let tenantManager: TenantManager;

    beforeEach(() => {
        tenantManager = new TenantManager();
    });

    describe('Tenant Registration', () => {
        it('should register a new tenant', () => {
            const tenantConfig = {
                id: 'test-tenant',
                name: 'Test Tenant',
                domains: ['test.example.com'],
                erpConfig: {
                    baseUrl: 'http://test-erp.com',
                    apiKey: 'test-key',
                    apiSecret: 'test-secret'
                },
                security: {
                    allowedResources: new Set(['Customer']),
                    allowedMethods: new Set(['frappe.client.get_value'])
                },
                rateLimits: {
                    'api/resource': {
                        capacity: 100,
                        refillRate: 10
                    }
                },
                features: {
                    uploadEnabled: true,
                    maxUploadSize: 10 * 1024 * 1024,
                    allowedFileTypes: ['image/png', 'image/jpeg']
                }
            };

            expect(() => {
                tenantManager.registerTenant(tenantConfig);
            }).not.toThrow();
        });

        it('should list registered tenants', () => {
            const tenants = tenantManager.listTenants();
            
            expect(Array.isArray(tenants)).toBe(true);
            expect(tenants.length).toBeGreaterThanOrEqual(0);
        });
    });

    describe('Tenant Resolution', () => {
        beforeEach(() => {
            const testTenant = {
                id: 'test-tenant',
                name: 'Test Tenant',
                domains: ['test.example.com'],
                erpConfig: {
                    baseUrl: 'http://test-erp.com',
                    apiKey: 'test-key',
                    apiSecret: 'test-secret'
                },
                security: {},
                rateLimits: {},
                features: {
                    uploadEnabled: true,
                    maxUploadSize: 10 * 1024 * 1024,
                    allowedFileTypes: ['image/png']
                }
            };
            
            tenantManager.registerTenant(testTenant);
        });

        it('should resolve tenant by domain', () => {
            const request = new Request('http://test.example.com/api/test');
            
            const tenantContext = tenantManager.resolveTenant(request);
            
            expect(tenantContext).toBeTruthy();
            expect(tenantContext.tenantId).toBe('test-tenant');
        });

        it('should get tenant by domain', () => {
            const tenantContext = tenantManager.getTenantByDomain('test.example.com');
            
            expect(tenantContext).toBeTruthy();
            expect(tenantContext!.tenantId).toBe('test-tenant');
            expect(tenantContext!.config.name).toBe('Test Tenant');
        });

        it('should get tenant by ID', () => {
            const tenantContext = tenantManager.getTenantById('test-tenant');
            
            expect(tenantContext).toBeTruthy();
            expect(tenantContext!.tenantId).toBe('test-tenant');
            expect(tenantContext!.config.name).toBe('Test Tenant');
        });

        it('should return null for unknown domain', () => {
            const tenantContext = tenantManager.getTenantByDomain('unknown.example.com');
            
            expect(tenantContext).toBeNull();
        });

        it('should return null for unknown tenant ID', () => {
            const tenantContext = tenantManager.getTenantById('unknown-tenant');
            
            expect(tenantContext).toBeNull();
        });
    });

    describe('Tenant Configuration', () => {
        beforeEach(() => {
            const testTenant = {
                id: 'config-tenant',
                name: 'Config Test Tenant',
                domains: ['config.example.com'],
                erpConfig: {
                    baseUrl: 'http://config-erp.com',
                    apiKey: 'config-key',
                    apiSecret: 'config-secret'
                },
                security: {
                    allowedResources: new Set(['Customer', 'Item']),
                    allowedMethods: new Set(['frappe.client.get_value'])
                },
                rateLimits: {
                    'api/resource': {
                        capacity: 50,
                        refillRate: 5
                    }
                },
                features: {
                    uploadEnabled: false,
                    maxUploadSize: 5 * 1024 * 1024,
                    allowedFileTypes: ['image/png']
                }
            };
            
            tenantManager.registerTenant(testTenant);
        });

        it('should create tenant-aware config', () => {
            const baseConfig = {
                server: {
                    port: 3000,
                    host: '0.0.0.0',
                    cors: { origins: ['*'], credentials: false },
                    compression: true,
                    requestTimeout: 30000
                },
                security: {
                    allowedResources: new Set(['Customer']),
                    allowedMethods: new Set(['frappe.client.get_value']),
                    maxQueryParams: 20,
                    maxPayloadSize: 10 * 1024 * 1024,
                    trustedOrigins: ['*']
                },
                resilience: {
                    circuitBreaker: {},
                    rateLimit: {},
                    bulkhead: {},
                    retry: { maxAttempts: 3, baseDelay: 1000, maxDelay: 10000, jitter: true }
                },
                observability: {
                    logging: { level: 'info', format: 'json' as const },
                    metrics: { enabled: true, path: '/metrics', defaultLabels: {} },
                    tracing: { enabled: false, serviceName: 'test' }
                },
                integrations: {
                    erp: {
                        baseUrl: 'http://default-erp.com',
                        apiKey: 'default-key',
                        apiSecret: 'default-secret',
                        timeout: 5000
                    },
                    redis: {}
                }
            };

            const tenantContext = tenantManager.getTenantById('config-tenant')!;
            const tenantConfig = tenantManager.createTenantAwareConfig(baseConfig, tenantContext);
            
            expect(tenantConfig).toBeTruthy();
            expect(tenantConfig.integrations.erp.baseUrl).toBe('http://config-erp.com');
            expect(tenantConfig.integrations.erp.apiKey).toBe('config-key');
        });

        it('should update tenant configuration', () => {
            const updates = {
                name: 'Updated Config Tenant',
                features: {
                    uploadEnabled: true,
                    maxUploadSize: 20 * 1024 * 1024,
                    allowedFileTypes: ['image/png', 'image/jpeg']
                }
            };

            const success = tenantManager.updateTenant('config-tenant', updates);
            
            expect(success).toBe(true);
            
            const updatedTenant = tenantManager.getTenantById('config-tenant');
            expect(updatedTenant!.config.name).toBe('Updated Config Tenant');
            expect(updatedTenant!.config.features.uploadEnabled).toBe(true);
        });

        it('should return false when updating non-existent tenant', () => {
            const updates = { name: 'Non-existent' };
            const success = tenantManager.updateTenant('non-existent', updates);
            
            expect(success).toBe(false);
        });
    });

    describe('Default Tenant Behavior', () => {
        it('should handle requests without specific tenant', () => {
            const request = new Request('http://localhost:3000/api/test');
            
            const tenantContext = tenantManager.resolveTenant(request);
            
            expect(tenantContext).toBeTruthy();
            expect(tenantContext.tenantId).toBe('default');
        });

        it('should have default tenant in list', () => {
            const tenants = tenantManager.listTenants();
            const defaultTenant = tenants.find(t => t.id === 'default');
            
            expect(defaultTenant).toBeTruthy();
            expect(defaultTenant!.name).toBe('Default Tenant');
        });
    });
});
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ERPClient } from '../integrations/erpClient';
import { createKVMock } from '../../../../tests/utils/kvMock';
import type { BFFConfig, KVStore } from '@aibos/bff-types';
import { server } from '../../../../tests/setup-msw';
import { http, HttpResponse } from 'msw';

describe('ERPClient', () => {
    let client: ERPClient;
    let kv: KVStore;

    const testConfig: BFFConfig = {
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
            circuitBreaker: {
                erp: {
                    failureThreshold: 5,
                    recoveryTimeout: 30000,
                    monitoringPeriod: 60000,
                    minimumRequestThreshold: 1
                }
            },
            rateLimit: {
                'api/erp/resource': {
                    capacity: 100,
                    refillRate: 10,
                    keyGenerator: (req) => 'test'
                }
            },
            bulkhead: {
                erp: { maxConcurrent: 50, maxQueue: 100, timeout: 10000 }
            },
            retry: { maxAttempts: 3, baseDelay: 1000, maxDelay: 10000, jitter: true }
        },
        observability: {
            logging: { level: 'info', format: 'json' },
            metrics: { enabled: true, path: '/metrics', defaultLabels: {} },
            tracing: { enabled: false, serviceName: 'test' }
        },
        integrations: {
            erp: {
                baseUrl: 'http://localhost:8001',
                apiKey: 'test-key',
                apiSecret: 'test-secret',
                timeout: 5000
            },
            redis: {}
        }
    };

    beforeEach(() => {
        kv = createKVMock();
        client = new ERPClient(testConfig.integrations.erp, kv);
    });

    describe('getResourceList', () => {
        it('should make successful ERP request', async () => {
            const result = await client.getResourceList({ doctype: 'Customer' });

            expect(result).toMatchObject({
                data: expect.arrayContaining([
                    expect.objectContaining({
                        name: expect.stringContaining('CUSTOMER-'),
                        customer_name: expect.any(String)
                    })
                ])
            });
        });

        it('should handle network timeouts', async () => {
            server.use(
                http.get('**/api/resource/Customer', () => {
                    return HttpResponse.json({ message: 'Request timeout' }, { status: 504 });
                })
            );

            await expect(client.getResourceList({ doctype: 'Customer' }))
                .rejects.toThrow('Request timeout');
        });

        it('should handle ERP exception in response body', async () => {
            server.use(
                http.get('**/api/resource/NonExistent', () => {
                    return HttpResponse.json(
                        { exc: 'Frappe error: Document not found' },
                        { status: 404 }
                    );
                })
            );

            await expect(client.getResourceList({ doctype: 'NonExistent' }))
                .rejects.toThrow('Document not found');
        });

        it('should build correct query parameters', async () => {
            let capturedUrl: string | undefined;

            server.use(
                http.get('**/api/resource/Customer', ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [] });
                })
            );

            await client.getResourceList({
                doctype: 'Customer',
                limit: 10,
                fields: ['name', 'customer_name'],
                filters: [['status', '=', 'Active']]
            });

            expect(capturedUrl).toContain('limit_page_length=10');
            expect(capturedUrl).toContain('fields=');
            expect(capturedUrl).toContain('filters=');
        });
    });

    describe('callMethod', () => {
        it('should make successful method call', async () => {
            const result = await client.callMethod({
                method: 'frappe.client.get_value',
                args: { doctype: 'Customer', name: 'CUST-001', fieldname: 'customer_name' }
            });

            expect(result).toMatchObject({
                message: expect.any(String),
                data: expect.any(Object)
            });
        });

        it('should handle method call errors', async () => {
            server.use(
                http.post('**/api/method/frappe.client.get_value', () => {
                    return HttpResponse.json(
                        { message: 'Method not allowed' },
                        { status: 405 }
                    );
                })
            );

            await expect(client.callMethod({
                method: 'frappe.client.get_value',
                args: { doctype: 'Customer', name: 'CUST-001' }
            })).rejects.toThrow();
        });

        it('should include proper headers', async () => {
            let capturedHeaders: Headers | undefined;

            server.use(
                http.post('**/api/method/frappe.client.get_value', ({ request }) => {
                    capturedHeaders = request.headers;
                    return HttpResponse.json({ message: 'success' });
                })
            );

            await client.callMethod({
                method: 'frappe.client.get_value',
                args: { doctype: 'Customer', name: 'CUST-001' }
            });

            expect(capturedHeaders?.get('Authorization')).toContain('token');
            expect(capturedHeaders?.get('Content-Type')).toBe('application/json');
        });
    });

    describe('ping', () => {
        it('should return true for successful ping', async () => {
            const result = await client.ping();
            expect(result).toBe(true);
        });

        it('should return false for failed ping', async () => {
            server.use(
                http.get('**/api/method/ping', () => {
                    return HttpResponse.json({ message: 'Server Error' }, { status: 500 });
                })
            );

            const result = await client.ping();
            expect(result).toBe(false);
        });

        it('should handle network errors during ping', async () => {
            server.use(
                http.get('**/api/method/ping', () => {
                    return HttpResponse.error();
                })
            );

            const result = await client.ping();
            expect(result).toBe(false);
        });
    });

    describe('Circuit Breaker Integration', () => {
        it('should use circuit breaker for resilience', async () => {
            // Configure a circuit breaker with low threshold for testing
            const fragileClient = new ERPClient({
                ...testConfig,
                resilience: {
                    ...testConfig.resilience,
                    circuitBreaker: {
                        erp: {
                            failureThreshold: 2,
                            recoveryTimeout: 1000,
                            monitoringPeriod: 60000,
                            minimumRequestThreshold: 1
                        }
                    }
                }
            }, kv);

            // Mock failures
            server.use(
                http.get('**/api/resource/Customer', () => {
                    return HttpResponse.json({ message: 'Server Error' }, { status: 500 });
                })
            );

            // First two requests should fail and trip the circuit
            await expect(fragileClient.getResourceList({ doctype: 'Customer' })).rejects.toThrow();
            await expect(fragileClient.getResourceList({ doctype: 'Customer' })).rejects.toThrow();

            // Third request should be rejected by circuit breaker
            await expect(fragileClient.getResourceList({ doctype: 'Customer' })).rejects.toThrow();
        });
    });

    describe('Error Handling', () => {
        it('should handle malformed JSON responses', async () => {
            server.use(
                http.get('**/api/resource/Customer', () => {
                    return new Response('invalid json', {
                        status: 200,
                        headers: { 'Content-Type': 'application/json' }
                    });
                })
            );

            await expect(client.getResourceList({ doctype: 'Customer' }))
                .rejects.toThrow();
        });

        it('should handle network connectivity issues', async () => {
            server.use(
                http.get('**/api/resource/Customer', () => {
                    return HttpResponse.error();
                })
            );

            await expect(client.getResourceList({ doctype: 'Customer' }))
                .rejects.toThrow();
        });

        it('should respect timeout configuration', async () => {
            const timeoutClient = new ERPClient({
                ...testConfig,
                integrations: {
                    ...testConfig.integrations,
                    erp: {
                        ...testConfig.integrations.erp,
                        timeout: 100 // Very short timeout
                    }
                }
            }, kv);

            server.use(
                http.get('**/api/resource/Customer', async () => {
                    // Delay response longer than timeout
                    await new Promise(resolve => setTimeout(resolve, 200));
                    return HttpResponse.json({ data: [] });
                })
            );

            await expect(timeoutClient.getResourceList({ doctype: 'Customer' }))
                .rejects.toThrow();
        });
    });
});
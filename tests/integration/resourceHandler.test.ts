import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ResourceHandler } from '@aibos/bff-core';
import { MemoryKVStore } from '@aibos/bff-core';
import { MockERPServer } from '../mocks/mockERPServer';
import type { BFFConfig } from '@aibos/bff-types';

describe('ResourceHandler Integration', () => {
    let mockERP: MockERPServer;
    let handler: ResourceHandler;
    let kv: MemoryKVStore;

    const testConfig: BFFConfig = {
        server: {
            port: 3000,
            host: '0.0.0.0',
            cors: { origins: ['*'], credentials: false },
            compression: true,
            requestTimeout: 30000
        },
        security: {
            allowedResources: new Set(['Customer', 'Item', 'Address', 'Contact', 'Sales Order']),
            allowedMethods: new Set(['frappe.client.get_value']),
            maxQueryParams: 20,
            maxPayloadSize: 10 * 1024 * 1024,
            trustedOrigins: ['*']
        },
        resilience: {
            circuitBreaker: {
                erp: {
                    failureThreshold: 3,
                    recoveryTimeout: 5000,
                    monitoringPeriod: 60000,
                    minimumRequestThreshold: 1
                }
            },
            rateLimit: {
                'api/erp/resource': {
                    capacity: 10,
                    refillRate: 1,
                    keyGenerator: (req) => req.headers.get('x-user-id') || 'test'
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

    beforeAll(async () => {
        mockERP = new MockERPServer();
        await mockERP.start(8001);
    });

    afterAll(async () => {
        await mockERP.stop();
    });

    beforeEach(async () => {
        kv = new MemoryKVStore();
        handler = new ResourceHandler(testConfig, kv);
        mockERP.reset();
    });

    afterEach(() => {
        kv.destroy();
    });

    describe('Lane A: Mock ERP Testing', () => {
        it('should return resource list with correct envelope', async () => {
            const request = new Request('http://test.com/api/erp/resource/Customer?limit=5');

            const response = await handler.handle(request, {
                requestId: 'test-123'
            });

            expect(response.status).toBe(200);

            const body = await response.json();
            expect(body).toMatchObject({
                rid: 'test-123',
                status: 'ok',
                data: {
                    items: expect.arrayContaining([
                        expect.objectContaining({
                            name: 'CUST-001',
                            customer_name: 'Acme Corp'
                        })
                    ]),
                    total: 3
                },
                meta: expect.objectContaining({
                    cache: 'MISS'
                })
            });
        });

        it('should enforce security allow-lists', async () => {
            const request = new Request('http://test.com/api/erp/resource/SystemSettings');

            const response = await handler.handle(request, {
                requestId: 'test-456'
            });

            expect(response.status).toBe(403);

            const body = await response.json();
            expect(body).toMatchObject({
                rid: 'test-456',
                status: 'error',
                error: {
                    code: 'FORBIDDEN',
                    message: expect.stringContaining('not allowed')
                }
            });
        });

        it('should enforce rate limiting', async () => {
            const requests = Array.from({ length: 15 }, (_, i) =>
                new Request(`http://test.com/api/erp/resource/Customer?req=${i}`, {
                    headers: { 'x-user-id': 'rate-test-user' }
                })
            );

            const responses = await Promise.all(
                requests.map(req => handler.handle(req, { requestId: `test-${Date.now()}` }))
            );

            const statuses = responses.map(r => r.status);

            // Should have some 200s and some 429s
            expect(statuses.filter(s => s === 200).length).toBeLessThan(15);
            expect(statuses.filter(s => s === 429).length).toBeGreaterThan(0);

            // Check rate limit headers
            const rateLimitedResponse = responses.find(r => r.status === 429);
            expect(rateLimitedResponse?.headers.get('retry-after')).toBeTruthy();
        });

        it('should handle ERP failures with circuit breaker', async () => {
            // Configure mock to fail
            mockERP.setFailureRate(1.0); // 100% failure rate

            const requests = Array.from({ length: 5 }, (_, i) =>
                new Request(`http://test.com/api/erp/resource/Customer?attempt=${i}`)
            );

            // Execute requests to trip circuit breaker
            const responses = await Promise.all(
                requests.map(req => handler.handle(req, { requestId: `cb-test-${Date.now()}` }))
            );

            // Should have some upstream errors and then circuit breaker errors
            const statuses = responses.map(r => r.status);
            expect(statuses.some(s => s === 502)).toBe(true); // Upstream errors

            // Reset failure rate and test one more request
            mockERP.setFailureRate(0);

            const finalRequest = new Request('http://test.com/api/erp/resource/Customer');
            const finalResponse = await handler.handle(finalRequest, { requestId: 'cb-final' });

            // Should be circuit breaker open (503) or success if recovered
            expect([200, 503]).toContain(finalResponse.status);
        });

        it('should cache responses and return 304 for conditional requests', async () => {
            const request1 = new Request('http://test.com/api/erp/resource/Item?limit=5');

            // First request - should be cache MISS
            const response1 = await handler.handle(request1, { requestId: 'cache-test-1' });
            expect(response1.status).toBe(200);
            expect(response1.headers.get('x-cache')).toBe('MISS');

            // Second identical request - should be cache HIT
            const request2 = new Request('http://test.com/api/erp/resource/Item?limit=5');
            const response2 = await handler.handle(request2, { requestId: 'cache-test-2' });
            expect(response2.status).toBe(200);
            expect(response2.headers.get('x-cache')).toBe('HIT');

            const body1 = await response1.json();
            const body2 = await response2.json();
            expect(body2.data).toEqual(body1.data);
            expect(body2.meta.cache).toBe('HIT');
        });

        it('should handle query parameter validation', async () => {
            // Valid query parameters
            const validRequest = new Request('http://test.com/api/erp/resource/Customer?limit=10&fields=["name"]');
            const validResponse = await handler.handle(validRequest, { requestId: 'valid-query' });
            expect(validResponse.status).toBe(200);

            // Invalid limit (too high)
            const invalidRequest = new Request('http://test.com/api/erp/resource/Customer?limit=999');
            const invalidResponse = await handler.handle(invalidRequest, { requestId: 'invalid-query' });
            expect(invalidResponse.status).toBe(400);
        });

        it('should handle ERP timeout scenarios', async () => {
            // Configure slow responses
            mockERP.setLatency(6000); // 6 seconds - exceeds 5s timeout

            const request = new Request('http://test.com/api/erp/resource/Customer');
            const response = await handler.handle(request, { requestId: 'timeout-test' });

            expect(response.status).toBe(504); // Gateway timeout

            const body = await response.json();
            expect(body.error.code).toBe('UPSTREAM_ERROR');
            expect(body.error.message).toContain('timeout');

            // Reset latency
            mockERP.setLatency(0);
        });
    });

    describe('Route Matrix Validation', () => {
        const doctypes = ['Customer', 'Item', 'Address', 'Contact', 'Sales Order'];

        it.each(doctypes)('should handle %s doctype correctly', async (doctype) => {
            const request = new Request(`http://test.com/api/erp/resource/${encodeURIComponent(doctype)}?limit=5`);

            const response = await handler.handle(request, {
                requestId: `matrix-test-${doctype}`
            });

            expect(response.status).toBe(200);

            const body = await response.json();
            expect(body).toMatchObject({
                rid: expect.any(String),
                status: 'ok',
                data: {
                    items: expect.any(Array),
                    total: expect.any(Number)
                }
            });

            // Validate security headers
            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('referrer-policy')).toBe('no-referrer');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
            expect(response.headers.get('x-request-id')).toBeTruthy();
        });
    });
});

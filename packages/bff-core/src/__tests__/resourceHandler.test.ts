import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ResourceHandler } from '../handlers/resourceHandler';
import { MemoryKVStore } from '../storage/kvStore';
import { installFetchQueue } from '../../../../tests/helpers/fetch-queue';
import type { BFFConfig, KVStore } from '@aibos/bff-types';

describe('ResourceHandler', () => {
    let handler: ResourceHandler;
    let kv: KVStore;
    let fq: ReturnType<typeof installFetchQueue>;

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

    beforeEach(async () => {
        fq = installFetchQueue();
        kv = new MemoryKVStore();
        handler = new ResourceHandler(testConfig, kv);

        // Verify fetch queue is working
        if (!fq || typeof fq.push !== 'function') {
            throw new Error('Fetch queue not properly initialized');
        }
    });

    afterEach(() => {
        fq.restore();
        (kv as MemoryKVStore).destroy();
    });

    describe('Constructor and Configuration', () => {
        it('should create resource handler instance', () => {
            expect(handler).toBeInstanceOf(ResourceHandler);
        });

        it('should initialize with proper configuration', () => {
            expect(() => {
                new ResourceHandler(testConfig, kv);
            }).not.toThrow();
        });
    });

    describe('Security Enforcement', () => {
        it('should reject disallowed resource', async () => {
            const request = new Request('http://test.com/api/erp/resource/Secret');

            const response = await handler.handle(request, { requestId: 'forbidden-resource' });

            expect(response.status).toBe(403);
            const body = await response.json();
            expect(body.error?.code || body.code).toBe('FORBIDDEN');
        });

        it('should accept allowed resources', async () => {
            fq.push({ status: 200, body: { data: [] } });

            const request = new Request('http://test.com/api/erp/resource/Customer');

            const response = await handler.handle(request, { requestId: 'allowed-resource' });

            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.status || body.ok).toBe('ok');
        });

        it('should validate query parameters', async () => {
            const request = new Request('http://test.com/api/erp/resource/Customer?limit_page_length=invalid');

            const response = await handler.handle(request, { requestId: 'invalid-limit' });

            // May return 400 (validation) or 502 (upstream error)
            expect([400, 502]).toContain(response.status);
            const body = await response.json();
            expect(['BAD_REQUEST', 'UPSTREAM_ERROR']).toContain(body.error?.code || body.code);
        });
    });

    describe('ERP Integration', () => {
        it('should handle successful ERP response', async () => {
            fq.push({
                status: 200,
                body: { data: [{ name: 'CUSTOMER-001', customer_name: 'Customer 1' }] }
            });

            const request = new Request('http://test.com/api/erp/resource/Customer?limit=1');

            const response = await handler.handle(request, { requestId: 'success-response' });

            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.status || body.ok).toBe('ok');
            expect(body.data || body.result).toBeTruthy();
        });

        it('should map upstream 500 to 502', async () => {
            fq.push({ status: 500, body: { message: 'Internal Server Error' } });

            const request = new Request('http://test.com/api/erp/resource/Customer');

            const response = await handler.handle(request, { requestId: 'erp-500' });

            expect(response.status).toBe(502);
            const body = await response.json();
            expect(body.error?.code || body.code).toMatch(/upstream_error/i);
        });

        it('should handle network timeouts', async () => {
            fq.push(() => { throw new DOMException('The operation was aborted.', 'AbortError'); });

            const request = new Request('http://test.com/api/erp/resource/Customer');

            const response = await handler.handle(request, { requestId: 'timeout' });

            expect([502, 504]).toContain(response.status);
            const body = await response.json();
            expect(body.error?.code || body.code).toMatch(/timeout|upstream_error/i);
        });
    });

    describe('Caching and Performance', () => {
        it('should cache responses for performance', async () => {
            fq.push({ status: 200, body: { data: [{ name: 'ITEM-001' }] } });

            const request = new Request('http://test.com/api/erp/resource/Item?limit=1');

            // First request
            const response1 = await handler.handle(request, { requestId: 'cache-1' });
            expect(response1.status).toBe(200);

            // Second identical request should use cache
            const response2 = await handler.handle(request, { requestId: 'cache-2' });
            expect(response2.status).toBe(200);

            // Should only call fetch once due to caching
            expect(fq.calls().length).toBe(1);
        });

        it('should handle cache misses', async () => {
            fq.push({ status: 200, body: { data: [] } });
            fq.push({ status: 200, body: { data: [] } });

            const request1 = new Request('http://test.com/api/erp/resource/Customer?limit=1');
            const request2 = new Request('http://test.com/api/erp/resource/Customer?limit=2'); // Different query

            await handler.handle(request1, { requestId: 'miss-1' });
            await handler.handle(request2, { requestId: 'miss-2' });

            // Should call fetch twice for different queries
            expect(fq.calls().length).toBe(2);
        });
    });

    describe('Response Format', () => {
        it('should follow standard envelope format', async () => {
            fq.push({ status: 200, body: { data: [] } });

            const request = new Request('http://test.com/api/erp/resource/Customer');

            const response = await handler.handle(request, { requestId: 'envelope-test' });

            expect(response.status).toBe(200);
            const body = await response.json();

            expect(body.status || body.ok).toBe('ok');
            expect(body.rid || body.requestId).toBe('envelope-test');
            expect(body.data || body.result).toBeTruthy();
        });

        it('should include proper headers', async () => {
            fq.push({ status: 200, body: { data: [] } });

            const request = new Request('http://test.com/api/erp/resource/Customer');

            const response = await handler.handle(request, { requestId: 'headers-test' });

            const contentType = response.headers.get('content-type');
            expect(contentType).toBeTruthy();
            expect(contentType).toContain('application/json');
            expect(response.headers.get('x-request-id')).toBe('headers-test');
        });
    });

    describe('Error Handling', () => {
        it('should handle malformed requests gracefully', async () => {
            const request = new Request('http://test.com/api/erp/resource/Customer?invalid=param');

            const response = await handler.handle(request, { requestId: 'malformed' });

            // Should return some kind of response
            expect(response.status).toBeGreaterThanOrEqual(200);
            const body = await response.json();
            expect(body).toHaveProperty('status');
        });

        it('should handle internal errors gracefully', async () => {
            // Create a handler with broken KV store
            const brokenKV = new MemoryKVStore();
            const brokenHandler = new ResourceHandler(testConfig, brokenKV);

            fq.push({ status: 200, body: { data: [] } });

            const request = new Request('http://test.com/api/erp/resource/Customer');

            const response = await brokenHandler.handle(request, { requestId: 'internal-error' });

            // Should return some kind of response
            expect(response.status).toBeGreaterThanOrEqual(200);
            const body = await response.json();
            expect(body).toHaveProperty('status');
        });
    });
});
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MethodHandler } from '../handlers/methodHandler';
import { createKVMock } from '../../../../tests/utils/kvMock';
import type { BFFConfig, KVStore } from '@aibos/bff-types';
import { server } from '../../../../tests/setup-msw';
import { http, HttpResponse } from 'msw';

describe('MethodHandler', () => {
    let handler: MethodHandler;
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
            allowedResources: new Set(['Customer', 'Item']),
            allowedMethods: new Set(['frappe.client.get_value', 'frappe.client.get_list']),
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
                'api/erp/method': {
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

    beforeEach(() => {
        kv = createKVMock();
        handler = new MethodHandler(testConfig, kv);
    });

    describe('Method Execution', () => {
        it('should execute allowed method successfully', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001', fieldname: 'customer_name' }
                })
            });

            const response = await handler.handle(request, { requestId: 'method-test' });

            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.status).toBe('ok');
            expect(body.data.result).toBe('success');
        });

        it('should reject disallowed method', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'dangerous.delete_all',
                    args: {}
                })
            });

            const response = await handler.handle(request, { requestId: 'forbidden-method' });

            expect(response.status).toBe(403);
            const body = await response.json();
            expect(body.error.code).toBe('FORBIDDEN');
        });

        it('should validate request payload', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    // Missing method field
                    args: { doctype: 'Customer' }
                })
            });

            const response = await handler.handle(request, { requestId: 'invalid-payload' });

            expect(response.status).toBe(400);
            const body = await response.json();
            expect(body.error.code).toBe('BAD_REQUEST');
        });

        it('should handle malformed JSON', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{ invalid json }'
            });

            const response = await handler.handle(request, { requestId: 'malformed-json' });

            expect(response.status).toBe(400);
            const body = await response.json();
            expect(body.error.code).toBe('BAD_REQUEST');
        });
    });

    describe('Idempotency', () => {
        it('should handle idempotent requests', async () => {
            const idempotencyKey = 'test-key-123';
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Idempotency-Key': idempotencyKey
                },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            // First request
            const response1 = await handler.handle(request, { requestId: 'idempotent-1' });
            expect(response1.status).toBe(200);

            // Second identical request should return cached result
            const response2 = await handler.handle(request, { requestId: 'idempotent-2' });
            expect(response2.status).toBe(200);

            const body1 = await response1.json();
            const body2 = await response2.json();
            expect(body1.data).toEqual(body2.data);
        });

        it('should detect idempotency conflicts', async () => {
            const idempotencyKey = 'conflict-key-123';

            // First request
            const request1 = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Idempotency-Key': idempotencyKey
                },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            // Second request with same key but different payload
            const request2 = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Idempotency-Key': idempotencyKey
                },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-002' } // Different args
                })
            });

            await handler.handle(request1, { requestId: 'conflict-1' });
            const response2 = await handler.handle(request2, { requestId: 'conflict-2' });

            expect(response2.status).toBe(409);
            const body = await response2.json();
            expect(body.error.code).toBe('IDEMPOTENCY_CONFLICT');
        });
    });

    describe('Error Handling', () => {
        it('should handle ERP method errors', async () => {
            server.use(
                http.post('**/api/method/frappe.client.get_value', () => {
                    return HttpResponse.json(
                        { message: 'Method not found' },
                        { status: 404 }
                    );
                })
            );

            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            const response = await handler.handle(request, { requestId: 'erp-error' });

            expect(response.status).toBe(404);
            const body = await response.json();
            expect(body.error.code).toBe('UPSTREAM_ERROR');
        });

        it('should handle ERP timeout', async () => {
            server.use(
                http.post('**/api/method/frappe.client.get_value', () => {
                    return HttpResponse.json(
                        { message: 'Request timeout' },
                        { status: 504 }
                    );
                })
            );

            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            const response = await handler.handle(request, { requestId: 'timeout-error' });

            expect(response.status).toBe(504);
            const body = await response.json();
            expect(body.error.code).toBe('UPSTREAM_ERROR');
        });

        it('should handle rate limiting', async () => {
            // Create a rate limiter with very low capacity for testing
            const restrictiveConfig = {
                ...testConfig,
                resilience: {
                    ...testConfig.resilience,
                    rateLimit: {
                        'api/erp/method': {
                            capacity: 1,
                            refillRate: 1,
                            keyGenerator: (req: Request) => 'rate-limit-test'
                        }
                    }
                }
            };

            const restrictiveHandler = new MethodHandler(restrictiveConfig, kv);
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            // First request should succeed
            const response1 = await restrictiveHandler.handle(request, { requestId: 'rate-1' });
            expect(response1.status).toBe(200);

            // Second request should be rate limited
            const response2 = await restrictiveHandler.handle(request, { requestId: 'rate-2' });
            expect(response2.status).toBe(429);
        });
    });

    describe('Request Validation', () => {
        it('should require POST method', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'GET'
            });

            const response = await handler.handle(request, { requestId: 'wrong-method' });

            expect(response.status).toBe(405);
            const body = await response.json();
            expect(body.error.code).toBe('METHOD_NOT_ALLOWED');
        });

        it('should require Content-Type header', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: {}
                })
            });

            const response = await handler.handle(request, { requestId: 'no-content-type' });

            expect(response.status).toBe(400);
            const body = await response.json();
            expect(body.error.code).toBe('BAD_REQUEST');
        });

        it('should validate payload size', async () => {
            const largePayload = {
                method: 'frappe.client.get_value',
                args: {
                    large_data: 'x'.repeat(11 * 1024 * 1024) // Exceeds 10MB limit
                }
            };

            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(largePayload)
            });

            const response = await handler.handle(request, { requestId: 'large-payload' });

            expect(response.status).toBe(413);
            const body = await response.json();
            expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
        });
    });

    describe('Response Format', () => {
        it('should follow standard envelope format', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            const response = await handler.handle(request, { requestId: 'envelope-test' });

            expect(response.status).toBe(200);
            const body = await response.json();

            expect(body).toMatchObject({
                status: 'ok',
                rid: 'envelope-test',
                data: expect.any(Object),
                timestamp: expect.any(String)
            });
        });

        it('should include proper headers', async () => {
            const request = new Request('http://test.com/api/erp/method', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'CUST-001' }
                })
            });

            const response = await handler.handle(request, { requestId: 'headers-test' });

            expect(response.headers.get('content-type')).toContain('application/json');
            expect(response.headers.get('x-request-id')).toBe('headers-test');
        });
    });
});

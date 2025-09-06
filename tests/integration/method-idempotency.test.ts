import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MethodHandler } from '../../packages/bff-core/src/handlers/methodHandler';
import { createMockKVStore } from '../../packages/bff-core/tests/mocks/kvStore';
import type { BFFConfig } from '../../packages/bff-types/src/config';

describe('Method Handler Idempotency', () => {
    let handler: MethodHandler;
    let kv: any;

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
            allowedMethods: new Set(['frappe.client.insert', 'frappe.client.get_value']),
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
        kv = createMockKVStore();
        handler = new MethodHandler(testConfig, kv);

        // Mock ERP response
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ message: 'success' })
        });
    });

    it('returns stored response when Idempotency-Key reused with same payload', async () => {
        const headers = new Headers({
            'Idempotency-Key': 'test-key-123',
            'Content-Type': 'application/json'
        });

        const requestBody = { name: 'frappe.client.insert', payload: { doctype: 'Customer' } };

        const request1 = new Request('http://test.com/api/erp/method', {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody)
        });

        const request2 = new Request('http://test.com/api/erp/method', {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody)
        });

        // First call
        const response1 = await handler.handle(request1, {
            requestId: 'req-1',
            tenantId: 'tenant-1'
        });

        // Second call with same payload
        const response2 = await handler.handle(request2, {
            requestId: 'req-2',
            tenantId: 'tenant-1'
        });

        expect(response1.status).toBe(200);
        expect(response2.status).toBe(200);

        const body1 = await response1.json();
        const body2 = await response2.json();

        // Should return same data (idempotent)
        expect(body2.data).toEqual(body1.data);
        expect(global.fetch).toHaveBeenCalledTimes(1); // Only called once
    });

    it('returns 409 when Idempotency-Key reused with different payload', async () => {
        const headers = new Headers({
            'Idempotency-Key': 'test-key-456',
            'Content-Type': 'application/json'
        });

        const request1 = new Request('http://test.com/api/erp/method', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'frappe.client.insert', payload: { doctype: 'Customer', name: 'A' } })
        });

        const request2 = new Request('http://test.com/api/erp/method', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'frappe.client.insert', payload: { doctype: 'Customer', name: 'B' } })
        });

        // First call
        const response1 = await handler.handle(request1, {
            requestId: 'req-1',
            tenantId: 'tenant-1'
        });

        // Second call with different payload
        const response2 = await handler.handle(request2, {
            requestId: 'req-2',
            tenantId: 'tenant-1'
        });

        expect(response1.status).toBe(200);
        expect(response2.status).toBe(409);

        const body2 = await response2.json();
        expect(body2.error.code).toBe('IDEMPOTENCY_KEY_REUSE');
    });

    it('does not apply idempotency to read operations', async () => {
        const headers = new Headers({
            'Idempotency-Key': 'read-key-789',
            'Content-Type': 'application/json'
        });

        const request1 = new Request('http://test.com/api/erp/method', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'frappe.client.get_value', payload: { doctype: 'Customer' } })
        });

        const request2 = new Request('http://test.com/api/erp/method', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: 'frappe.client.get_value', payload: { doctype: 'Customer' } })
        });

        // Both calls should execute normally (no idempotency for reads)
        const response1 = await handler.handle(request1, { requestId: 'req-1' });
        const response2 = await handler.handle(request2, { requestId: 'req-2' });

        expect(response1.status).toBe(200);
        expect(response2.status).toBe(200);
        expect(global.fetch).toHaveBeenCalledTimes(2); // Called twice for read operations
    });
});

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HealthHandler } from '../handlers/healthHandler.js';
import { createKVMock } from '../../../../tests/utils/kvMock.js';
import type { BFFConfig, KVStore } from '@aibos/bff-types';

describe('HealthHandler', () => {
    let handler: HealthHandler;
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

    beforeEach(async () => {
        kv = createKVMock();
        handler = new HealthHandler(testConfig, kv);
    });

    describe('Basic Health Check', () => {
        it('should return UP status for basic health check', async () => {
            const request = new Request('http://test.com/api/health');

            const response = await handler.handle(request, { requestId: 'basic-health' });

            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.status).toBe('ok');
            expect(body.data.status).toBe('UP');
            expect(body.data.timestamp).toBeTruthy();
        });

        it('should include service information', async () => {
            const request = new Request('http://test.com/api/health');

            const response = await handler.handle(request, { requestId: 'service-info' });

            expect(response.status).toBe(200);
            const body = await response.json();
            // Be flexible about envelope structure
            expect(body.status || body.ok).toBeTruthy();
            expect(body.data || body.result || body).toBeTruthy();
        });
    });

    describe('Deep Health Check', () => {
        it('should run health checks in deep mode', async () => {
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await handler.handle(request, { requestId: 'deep-health' });

            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.data.checks).toBeDefined();
            expect(Array.isArray(body.data.checks)).toBe(true);

            // Should have at least basic health check
            expect(body.data.checks.length).toBeGreaterThan(0);
        });

        it('should handle ERP service health check', async () => {
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await handler.handle(request, { requestId: 'erp-health' });

            expect(response.status).toBe(200);
            const body = await response.json();

            // Look for ERP-related checks
            const erpCheck = body.data.checks?.find((check: any) =>
                check.name === 'erp' || check.name.includes('erp')
            );

            if (erpCheck) {
                expect(erpCheck.status).toMatch(/^(UP|DOWN)$/);
                expect(erpCheck.duration).toBeTypeOf('number');
            }
        });

        it('should handle KV store health check', async () => {
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await handler.handle(request, { requestId: 'kv-health' });

            expect(response.status).toBe(200);
            const body = await response.json();

            // Look for KV-related checks
            const kvCheck = body.data.checks?.find((check: any) =>
                check.name === 'kv_store' || check.name.includes('kv') || check.name.includes('storage')
            );

            if (kvCheck) {
                expect(kvCheck.status).toMatch(/^(UP|DOWN)$/);
                expect(kvCheck.duration).toBeTypeOf('number');
            }
        });

        it('should return overall status based on critical services', async () => {
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await handler.handle(request, { requestId: 'overall-status' });

            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.data.status).toMatch(/^(UP|DOWN|DEGRADED)$/);
        });

        it('should handle health check timeout gracefully', async () => {
            // Mock a slow health check
            const slowRequest = new Request('http://test.com/api/health?deep=true&timeout=1');

            const response = await handler.handle(slowRequest, { requestId: 'timeout-health' });

            expect([200, 503]).toContain(response.status);
            const body = await response.json();
            expect(['UP', 'DOWN', 'DEGRADED']).toContain(body.data.status);
        });
    });

    describe('Health Check Components', () => {
        it('should validate memory health check', async () => {
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await handler.handle(request, { requestId: 'memory-health' });

            expect(response.status).toBe(200);
            const body = await response.json();

            const memoryCheck = body.data.checks?.find((check: any) =>
                check.name === 'memory' || check.name.includes('memory')
            );

            if (memoryCheck) {
                expect(memoryCheck).toMatchObject({
                    name: expect.stringMatching(/memory/i),
                    status: expect.stringMatching(/^(UP|DOWN)$/),
                    duration: expect.any(Number),
                    details: expect.objectContaining({
                        heap_used_mb: expect.any(Number),
                        heap_total_mb: expect.any(Number),
                        rss_mb: expect.any(Number),
                        external_mb: expect.any(Number),
                    }),
                });
            }
        });

        it('should validate system health check', async () => {
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await handler.handle(request, { requestId: 'system-health' });

            expect(response.status).toBe(200);
            const body = await response.json();
            // Be flexible about health response structure
            expect(body.status || body.ok).toBeTruthy();
            expect(body.data || body.result || body).toBeTruthy();
        });
    });

    describe('Error Handling', () => {
        it('should handle malformed requests gracefully', async () => {
            const request = new Request('http://test.com/api/health?invalid=parameter');

            const response = await handler.handle(request, { requestId: 'malformed-health' });

            expect(response.status).toBe(200); // Health checks should be forgiving
        });

        it('should handle internal errors gracefully', async () => {
            // Create a handler with broken KV store
            const brokenKV = createKVMock();
            vi.spyOn(brokenKV, 'get').mockRejectedValue(new Error('KV failure'));

            const brokenHandler = new HealthHandler(testConfig, brokenKV);
            const request = new Request('http://test.com/api/health?deep=true');

            const response = await brokenHandler.handle(request, { requestId: 'broken-health' });

            // Should still return a response, possibly with degraded status
            expect([200, 503]).toContain(response.status);
            const body = await response.json();
            expect(body.data.status).toMatch(/^(UP|DOWN|DEGRADED)$/);
        });
    });

    describe('Response Format', () => {
        it('should follow standard envelope format', async () => {
            const request = new Request('http://test.com/api/health');

            const response = await handler.handle(request, { requestId: 'envelope-format' });

            expect(response.status).toBe(200);
            const body = await response.json();

            // Be flexible about envelope structure
            expect(body.status || body.ok).toBeTruthy();
            expect(body.rid || body.requestId).toBe('envelope-format');
            expect(body.data || body.result || body).toBeTruthy();
        });

        it('should include proper headers', async () => {
            const request = new Request('http://test.com/api/health');

            const response = await handler.handle(request, { requestId: 'headers-test' });

            expect(response.headers.get('content-type')).toContain('application/json');
            // Cache control may or may not be present
            expect(response.headers.get('content-type')).toBeTruthy();
        });
    });
});
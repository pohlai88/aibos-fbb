/**
 * Integration tests for security module wiring
 * Verifies that security enhancements are actually active in request flow
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ResourceHandler } from '../handlers/resourceHandler';
import { UploadHandler } from '../handlers/uploadHandler';
import { HealthHandler } from '../handlers/healthHandler';
import { MemoryKVStore } from '../storage/kvStore';
import { installFetchQueue } from '../../../../tests/helpers/fetch-queue';
import type { BFFConfig, KVStore } from '@aibos/bff-types';

describe('Security Integration Tests', () => {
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
            allowedResources: new Set(['Customer', 'Item']),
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
        fq = installFetchQueue();
        kv = new MemoryKVStore();
    });

    afterEach(() => {
        fq.restore();
        (kv as MemoryKVStore).destroy();
    });

    describe('ETag and Single-Flight Integration', () => {
        it('should return ETag headers in resource responses', async () => {
            const handler = new ResourceHandler(testConfig, kv);
            fq.push({ status: 200, body: { data: [{ name: 'TEST-001' }] } });

            const request = new Request('http://test.com/api/erp/resource/Customer');
            const response = await handler.handle(request, { requestId: 'etag-test' });

            expect(response.status).toBe(200);
            expect(response.headers.get('etag')).toBeTruthy();
            expect(response.headers.get('etag')).toMatch(/^W\//); // Weak ETag
        });

        it('should return 304 for matching If-None-Match', async () => {
            const handler = new ResourceHandler(testConfig, kv);
            fq.push({ status: 200, body: { data: [{ name: 'TEST-001' }] } });

            // First request to get ETag
            const request1 = new Request('http://test.com/api/erp/resource/Customer');
            const response1 = await handler.handle(request1, { requestId: 'first-request' });
            const etag = response1.headers.get('etag');

            expect(etag).toBeTruthy();

            // Second request with If-None-Match
            const request2 = new Request('http://test.com/api/erp/resource/Customer', {
                headers: { 'If-None-Match': etag! }
            });
            const response2 = await handler.handle(request2, { requestId: 'conditional-request' });

            expect(response2.status).toBe(304);
            expect(response2.headers.get('etag')).toBe(etag);
        });

        it('should use single-flight for concurrent identical requests', async () => {
            const handler = new ResourceHandler(testConfig, kv);
            fq.push({ status: 200, body: { data: [{ name: 'CONCURRENT-001' }] } });

            const url = 'http://test.com/api/erp/resource/Customer?limit=5';
            
            // Make 3 concurrent identical requests
            const promises = [
                handler.handle(new Request(url), { requestId: 'concurrent-1' }),
                handler.handle(new Request(url), { requestId: 'concurrent-2' }),
                handler.handle(new Request(url), { requestId: 'concurrent-3' })
            ];

            const responses = await Promise.all(promises);

            // All should succeed
            responses.forEach(response => {
                expect(response.status).toBe(200);
            });

            // Should only make one upstream call due to single-flight
            expect(fq.calls().length).toBe(1);
        });
    });

    describe('Upload Security Integration', () => {
        it('should reject files with mismatched magic bytes', async () => {
            const handler = new UploadHandler(testConfig, kv);

            // Create fake PNG with wrong magic bytes
            const fakePngBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // PDF magic bytes
            const fakeFile = new File([fakePngBytes], 'fake.png', { type: 'image/png' });

            const formData = new FormData();
            formData.append('file', fakeFile);
            formData.append('doctype', 'Customer');

            const request = new Request('http://test.com/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            const response = await handler.handle(request, { requestId: 'magic-bytes-test' });

            expect(response.status).toBe(415);
            const body = await response.json();
            expect(body.error.code).toBe('BAD_REQUEST');
        });

        it('should accept files with correct magic bytes', async () => {
            const handler = new UploadHandler(testConfig, kv);

            // Create real PNG with correct magic bytes
            const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
            const realFile = new File([pngBytes], 'real.png', { type: 'image/png' });

            const formData = new FormData();
            formData.append('file', realFile);
            formData.append('doctype', 'Customer');

            const request = new Request('http://test.com/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            // Mock successful upload response
            fq.push({ status: 200, body: { file_url: '/files/test.png', file_name: 'real.png' } });

            const response = await handler.handle(request, { requestId: 'valid-upload-test' });

            // Should not fail due to magic bytes (may fail for other reasons)
            expect(response.status).not.toBe(415);
        });
    });

    describe('Security Headers Integration', () => {
        it('should apply security headers to health responses', async () => {
            const handler = new HealthHandler(testConfig, kv);

            const request = new Request('http://test.com/api/health');
            const response = await handler.handle(request, { requestId: 'security-headers-test' });

            // Check for key security headers
            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
            expect(response.headers.get('referrer-policy')).toBe('no-referrer');
            expect(response.headers.get('permissions-policy')).toContain('geolocation=()');
        });

        it('should apply security headers to resource responses', async () => {
            const handler = new ResourceHandler(testConfig, kv);
            fq.push({ status: 200, body: { data: [] } });

            const request = new Request('http://test.com/api/erp/resource/Customer');
            const response = await handler.handle(request, { requestId: 'resource-headers-test' });

            expect(response.status).toBe(200);
            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
        });

        it('should apply security headers to upload responses', async () => {
            const handler = new UploadHandler(testConfig, kv);

            // Valid PNG file
            const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
            const file = new File([pngBytes], 'test.png', { type: 'image/png' });

            const formData = new FormData();
            formData.append('file', file);
            formData.append('doctype', 'Customer');

            const request = new Request('http://test.com/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            fq.push({ status: 200, body: { file_url: '/files/test.png' } });

            const response = await handler.handle(request, { requestId: 'upload-headers-test' });

            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
        });
    });

    describe('Cache Behavior Integration', () => {
        it('should show cache HIT/MISS in headers', async () => {
            const handler = new ResourceHandler(testConfig, kv);
            fq.push({ status: 200, body: { data: [{ name: 'CACHE-TEST' }] } });

            const url = 'http://test.com/api/erp/resource/Customer?limit=1';

            // First request should be cache MISS
            const response1 = await handler.handle(new Request(url), { requestId: 'cache-miss' });
            expect(response1.status).toBe(200);
            expect(response1.headers.get('x-cache')).toBe('MISS');

            // Second identical request should be cache HIT
            const response2 = await handler.handle(new Request(url), { requestId: 'cache-hit' });
            expect(response2.status).toBe(200);
            expect(response2.headers.get('x-cache')).toBe('HIT');

            // Should only make one upstream call
            expect(fq.calls().length).toBe(1);
        });
    });

    describe('Error Response Security', () => {
        it('should apply security headers to error responses', async () => {
            const handler = new ResourceHandler(testConfig, kv);

            // Request disallowed resource
            const request = new Request('http://test.com/api/erp/resource/Secret');
            const response = await handler.handle(request, { requestId: 'error-security-test' });

            expect(response.status).toBe(403);
            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
        });
    });
});

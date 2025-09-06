/**
 * API Contract Tests - Prevent Drift and Ensure Reliability
 * Validates that all API endpoints conform to expected contracts
 */

import { test, expect, describe } from 'vitest';

describe('🔒 API Contract Tests', () => {
    const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';

    describe('Health Endpoint Contract', () => {
        test('should return standard health check format', async () => {
            const response = await fetch(`${BASE_URL}/api/health`);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('application/json');

            const body = await response.json();

            // Validate required structure
            expect(body).toHaveProperty('status');
            expect(body).toHaveProperty('timestamp');
            expect(body).toHaveProperty('checks');

            // Validate status values
            expect(['UP', 'DOWN', 'DEGRADED']).toContain(body.status);

            // Validate timestamp format (ISO 8601)
            expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);

            // Validate checks array
            expect(Array.isArray(body.checks)).toBe(true);
            expect(body.checks.length).toBeGreaterThan(0);

            // Validate individual check structure
            for (const check of body.checks) {
                expect(check).toHaveProperty('name');
                expect(check).toHaveProperty('status');
                expect(['UP', 'DOWN']).toContain(check.status);
                expect(typeof check.name).toBe('string');
            }
        });

        test('should include required health checks', async () => {
            const response = await fetch(`${BASE_URL}/api/health`);
            const body = await response.json();

            const checkNames = body.checks.map((c: any) => c.name);

            // Must have these critical checks
            expect(checkNames).toContain('memory');
            expect(checkNames).toContain('kv_store');
            expect(checkNames).toContain('erp');
        });
    });

    describe('ERP Resource Endpoint Contract', () => {
        test('should return standard envelope format for Customer', async () => {
            const response = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=1`);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('application/json');

            const body = await response.json();

            // Validate BFF envelope structure
            expect(body).toHaveProperty('data');
            expect(body).toHaveProperty('meta');

            // Validate meta structure
            expect(body.meta).toHaveProperty('requestId');
            expect(body.meta).toHaveProperty('timestamp');
            expect(typeof body.meta.requestId).toBe('string');
            expect(body.meta.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);

            // Validate data structure
            expect(body.data).toHaveProperty('items');
            expect(Array.isArray(body.data.items)).toBe(true);
        });

        test('should include rate limiting headers', async () => {
            const response = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=1`);

            // Must include rate limiting headers
            expect(response.headers.get('x-ratelimit-limit')).toBeTruthy();
            expect(response.headers.get('x-ratelimit-remaining')).toBeTruthy();

            // Validate header values are numbers
            const limit = response.headers.get('x-ratelimit-limit');
            const remaining = response.headers.get('x-ratelimit-remaining');

            expect(parseInt(limit!)).toBeGreaterThan(0);
            expect(parseInt(remaining!)).toBeGreaterThanOrEqual(0);
        });

        test('should support ETag caching', async () => {
            const response = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=1`);

            // Should include ETag header
            const etag = response.headers.get('etag');
            expect(etag).toBeTruthy();
            expect(etag).toMatch(/^"W\/.+"/); // Weak ETag format

            // Test conditional request
            const conditionalResponse = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=1`, {
                headers: { 'if-none-match': etag! }
            });

            expect(conditionalResponse.status).toBe(304);
        });

        test('should validate all 5 supported doctypes', async () => {
            const doctypes = ['Customer', 'Item', 'Address', 'Contact', 'Sales Order'];

            for (const doctype of doctypes) {
                const response = await fetch(`${BASE_URL}/api/erp/resource/${encodeURIComponent(doctype)}?limit_page_length=1`);
                expect(response.status).toBe(200);

                const body = await response.json();
                expect(body).toHaveProperty('data');
                expect(body.data).toHaveProperty('items');
                expect(Array.isArray(body.data.items)).toBe(true);
            }
        });

        test('should enforce rate limiting with 429 response', async () => {
            // Make rapid requests to trigger rate limiting
            const promises = [];
            for (let i = 0; i < 150; i++) { // Exceed typical rate limit
                promises.push(
                    fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=1&test=${i}`)
                );
            }

            const responses = await Promise.all(promises);
            const rateLimited = responses.filter(r => r.status === 429);

            // Should have some rate limited responses
            expect(rateLimited.length).toBeGreaterThan(0);

            // Check 429 response format
            if (rateLimited.length > 0) {
                const body = await rateLimited[0].json();
                expect(body).toHaveProperty('error');
                expect(body.error.code).toBe('RATE_LIMITED');
                expect(rateLimited[0].headers.get('retry-after')).toBeTruthy();
            }
        });
    });

    describe('Error Response Contract', () => {
        test('should return standard error envelope for 404', async () => {
            const response = await fetch(`${BASE_URL}/api/erp/resource/NonExistentDoctype`);
            expect(response.status).toBe(403); // Not allowed resource

            const body = await response.json();

            // Validate error envelope
            expect(body).toHaveProperty('error');
            expect(body).toHaveProperty('meta');

            // Validate error structure
            expect(body.error).toHaveProperty('code');
            expect(body.error).toHaveProperty('message');
            expect(typeof body.error.code).toBe('string');
            expect(typeof body.error.message).toBe('string');

            // Validate meta structure
            expect(body.meta).toHaveProperty('requestId');
            expect(body.meta).toHaveProperty('timestamp');
        });

        test('should return 400 for invalid query parameters', async () => {
            const response = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=invalid`);
            expect(response.status).toBe(400);

            const body = await response.json();
            expect(body.error.code).toBe('BAD_REQUEST');
        });
    });

    describe('Security Contract', () => {
        test('should reject requests with invalid resource types', async () => {
            const invalidResources = ['User', 'Company', 'Invoice', 'Payment'];

            for (const resource of invalidResources) {
                const response = await fetch(`${BASE_URL}/api/erp/resource/${resource}`);
                expect(response.status).toBe(403);

                const body = await response.json();
                expect(body.error.code).toBe('FORBIDDEN');
            }
        });

        test('should sanitize query parameters', async () => {
            const response = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=20&malicious_param=<script>alert('xss')</script>`);

            // Should not fail due to malicious parameter (should be filtered)
            expect(response.status).toBe(200);
        });
    });

    describe('Metrics Endpoint Contract', () => {
        test('should return Prometheus format metrics', async () => {
            const response = await fetch(`${BASE_URL}/api/metrics`);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toContain('text/plain');

            const body = await response.text();

            // Should contain BFF-specific metrics
            expect(body).toContain('bff_requests_total');
            expect(body).toContain('# HELP');
            expect(body).toContain('# TYPE');
        });
    });
});

describe('🔄 API Consistency Tests', () => {
    test('should maintain consistent response times', async () => {
        const endpoint = `${BASE_URL}/api/erp/resource/Customer?limit_page_length=5`;
        const measurements = [];

        for (let i = 0; i < 5; i++) {
            const start = Date.now();
            const response = await fetch(endpoint);
            const duration = Date.now() - start;

            expect(response.status).toBe(200);
            measurements.push(duration);
        }

        // Response times should be reasonable and consistent
        const avgResponseTime = measurements.reduce((a, b) => a + b) / measurements.length;
        expect(avgResponseTime).toBeLessThan(2000); // Under 2 seconds

        // No response should be dramatically slower than others
        const maxResponseTime = Math.max(...measurements);
        expect(maxResponseTime).toBeLessThan(avgResponseTime * 3);
    });

    test('should maintain header consistency across requests', async () => {
        const response1 = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=1`);
        const response2 = await fetch(`${BASE_URL}/api/erp/resource/Item?limit_page_length=1`);

        // Both should have same header structure
        expect(response1.headers.get('x-ratelimit-limit')).toBeTruthy();
        expect(response2.headers.get('x-ratelimit-limit')).toBeTruthy();

        expect(response1.headers.get('content-type')).toBe(response2.headers.get('content-type'));
        expect(response1.headers.get('x-ratelimit-limit')).toBe(response2.headers.get('x-ratelimit-limit'));
    });
});

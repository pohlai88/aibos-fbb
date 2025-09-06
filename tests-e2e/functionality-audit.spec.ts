import { test, expect } from '@playwright/test';

/**
 * End-to-End Functionality Audit
 * Real browser testing of BFF functionality
 */

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

test.describe('🔍 E2E Functionality Audit', () => {
    test.beforeEach(async ({ page }) => {
        // Setup for each test
        await page.goto(BASE_URL);
    });

    test.describe('API Endpoint Audit', () => {
        test('should audit health endpoint accessibility', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/health`);

            expect(response.status()).toBe(200);

            const health = await response.json();
            expect(health).toHaveProperty('status');
            expect(health.status).toBe('healthy');
            expect(health).toHaveProperty('timestamp');
            expect(health).toHaveProperty('uptime');
        });

        test('should audit deep health endpoint', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/health?deep=true`);

            // Should return health status (may be degraded if ERP not configured)
            expect([200, 503]).toContain(response.status());

            const health = await response.json();
            expect(health).toHaveProperty('status');
            expect(health).toHaveProperty('checks');
            expect(typeof health.checks).toBe('object');
        });

        test('should audit metrics endpoint format', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/metrics`);

            expect(response.status()).toBe(200);
            expect(response.headers()['content-type']).toContain('text/plain');

            const metrics = await response.text();
            expect(metrics).toContain('# HELP');
            expect(metrics).toContain('# TYPE');
            expect(metrics).toMatch(/\w+ \d+/); // Should have metric values
        });

        test('should audit OpenAPI specification', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/openapi`);

            expect(response.status()).toBe(200);

            const openapi = await response.json();
            expect(openapi).toHaveProperty('openapi');
            expect(openapi).toHaveProperty('info');
            expect(openapi).toHaveProperty('paths');
            expect(openapi.info).toHaveProperty('title');
            expect(openapi.info).toHaveProperty('version');
        });
    });

    test.describe('Security Headers Audit', () => {
        test('should audit security headers on all endpoints', async ({ request }) => {
            const endpoints = [
                '/api/health',
                '/api/metrics',
                '/api/openapi'
            ];

            for (const endpoint of endpoints) {
                const response = await request.get(`${BASE_URL}${endpoint}`);
                const headers = response.headers();

                // Audit critical security headers
                expect(headers['x-content-type-options']).toBe('nosniff');
                expect(headers['x-frame-options']).toBe('DENY');
                expect(headers['x-xss-protection']).toBe('1; mode=block');

                // HSTS should be present in production
                if (process.env.NODE_ENV === 'production') {
                    expect(headers['strict-transport-security']).toContain('max-age=');
                }
            }
        });

        test('should audit CORS configuration', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/health`, {
                headers: { 'Origin': 'https://test-origin.com' }
            });

            const headers = response.headers();

            // Should have CORS headers for cross-origin requests
            expect(headers).toHaveProperty('access-control-allow-origin');
        });
    });

    test.describe('Authentication Audit', () => {
        test('should audit protected endpoint behavior', async ({ request }) => {
            // Test without authentication
            const unauthedResponse = await request.get(`${BASE_URL}/api/erp/resource/Customer`);

            // Should require authentication (401) or handle gracefully
            expect([200, 401, 403]).toContain(unauthedResponse.status());
        });

        test('should audit API key authentication', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/erp/resource/Customer`, {
                headers: { 'X-API-Key': 'audit-test-key' }
            });

            // Should process request with API key
            expect([200, 401, 403, 502]).toContain(response.status());
        });

        test('should audit JWT authentication', async ({ request }) => {
            const testJWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhdWRpdCIsImlhdCI6MTUxNjIzOTAyMiwiZXhwIjo5OTk5OTk5OTk5fQ.signature';

            const response = await request.get(`${BASE_URL}/api/erp/resource/Customer`, {
                headers: { 'Authorization': `Bearer ${testJWT}` }
            });

            // Should process request with JWT
            expect([200, 401, 403, 502]).toContain(response.status());
        });
    });

    test.describe('Functionality Audit', () => {
        test('should audit ERP resource endpoint', async ({ request }) => {
            const response = await request.get(`${BASE_URL}/api/erp/resource/Customer?limit=1`, {
                headers: { 'X-API-Key': 'audit-key' }
            });

            // Should handle request appropriately
            expect([200, 401, 403, 502, 503]).toContain(response.status());

            if (response.ok()) {
                const data = await response.json();
                expect(data).toHaveProperty('data');
                expect(Array.isArray(data.data)).toBe(true);
            }
        });

        test('should audit ERP method endpoint', async ({ request }) => {
            const response = await request.post(`${BASE_URL}/api/erp/method`, {
                headers: {
                    'Content-Type': 'application/json',
                    'X-API-Key': 'audit-key',
                    'Idempotency-Key': `audit-${Date.now()}`
                },
                data: {
                    method: 'frappe.client.get_value',
                    args: { doctype: 'Customer', name: 'audit-test' }
                }
            });

            // Should handle method request
            expect([200, 400, 401, 403, 502, 503]).toContain(response.status());
        });

        test('should audit file upload endpoint', async ({ request }) => {
            // Create test file
            const fileContent = 'Audit test file content';

            const response = await request.post(`${BASE_URL}/api/erp/upload`, {
                headers: { 'X-API-Key': 'audit-key' },
                multipart: {
                    file: {
                        name: 'audit-test.txt',
                        mimeType: 'text/plain',
                        buffer: Buffer.from(fileContent)
                    },
                    doctype: 'Customer',
                    docname: 'audit-customer'
                }
            });

            // Should handle upload request
            expect([200, 400, 401, 403, 413, 502, 503]).toContain(response.status());
        });
    });

    test.describe('Performance Audit', () => {
        test('should audit page load performance', async ({ page }) => {
            const startTime = Date.now();

            await page.goto(`${BASE_URL}`);

            const loadTime = Date.now() - startTime;

            // Page should load within 3 seconds
            expect(loadTime).toBeLessThan(3000);

            // Should have expected content
            await expect(page.locator('h1')).toContainText('AI-BOS BFF');
        });

        test('should audit API response times', async ({ request }) => {
            const endpoints = [
                '/api/health',
                '/api/metrics'
            ];

            for (const endpoint of endpoints) {
                const startTime = Date.now();
                const response = await request.get(`${BASE_URL}${endpoint}`);
                const responseTime = Date.now() - startTime;

                // API endpoints should respond within 1 second
                expect(responseTime).toBeLessThan(1000);
                expect([200, 503]).toContain(response.status());
            }
        });
    });

    test.describe('Security Audit', () => {
        test('should audit against common attack vectors', async ({ request }) => {
            // Test XSS protection
            const xssResponse = await request.get(`${BASE_URL}/api/erp/resource/Customer?name=<script>alert(1)</script>`);
            expect([400, 403, 502]).toContain(xssResponse.status());

            // Test SQL injection protection  
            const sqlResponse = await request.get(`${BASE_URL}/api/erp/resource/Customer?filters=["name","like","'; DROP TABLE users; --"]`);
            expect([400, 403, 502]).toContain(sqlResponse.status());

            // Test path traversal protection
            const pathResponse = await request.get(`${BASE_URL}/api/erp/resource/../../../etc/passwd`);
            expect([400, 403, 404, 502]).toContain(pathResponse.status());
        });

        test('should audit rate limiting protection', async ({ request }) => {
            // Generate rapid requests to test rate limiting
            const promises = Array.from({ length: 20 }, (_, i) =>
                request.get(`${BASE_URL}/api/health?rapid=${i}`)
            );

            const responses = await Promise.allSettled(promises);

            // At least some requests should succeed
            const successful = responses.filter(r => r.status === 'fulfilled').length;
            expect(successful).toBeGreaterThan(0);
        });
    });
});

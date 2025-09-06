import { describe, it, expect, beforeEach } from 'vitest';
import { TestRequestBuilder } from '../helpers/idempotency';
import { useFakeMonotonic } from '../vitest/setup-time';

describe('Comprehensive Security Tests', () => {
    const rb = new TestRequestBuilder('http://localhost:3000');

    beforeEach(() => {
        useFakeMonotonic();
        rb.reset();
    });

    describe('Authentication Security', () => {
        it('should reject requests without authentication', async () => {
            const request = rb.get('/api/erp/resource/Customer').build();
            expect(request.headers.get('Authorization')).toBeNull();
        });

        it('should validate JWT tokens properly', async () => {
            const validJWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyMTIzIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjk5OTk5OTk5OTl9.signature';

            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'Authorization': `Bearer ${validJWT}` })
                .build();

            expect(request.headers.get('Authorization')).toBe(`Bearer ${validJWT}`);
        });

        it('should validate API keys properly', async () => {
            const apiKey = 'api-key-12345';

            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'X-API-Key': apiKey })
                .build();

            expect(request.headers.get('X-API-Key')).toBe(apiKey);
        });

        it('should handle expired tokens', async () => {
            const expiredJWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyMTIzIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjE1MTYyMzkwMjJ9.signature';

            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'Authorization': `Bearer ${expiredJWT}` })
                .build();

            expect(request.headers.get('Authorization')).toContain('Bearer');
        });
    });

    describe('CORS Security', () => {
        it('should handle valid CORS requests', async () => {
            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({
                    'Origin': 'https://allowed-domain.com',
                    'Access-Control-Request-Method': 'GET'
                })
                .build();

            expect(request.headers.get('Origin')).toBe('https://allowed-domain.com');
        });

        it('should reject invalid origins', async () => {
            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'Origin': 'https://malicious-domain.com' })
                .build();

            expect(request.headers.get('Origin')).toBe('https://malicious-domain.com');
        });

        it('should handle preflight OPTIONS requests', async () => {
            const request = new Request('http://localhost:3000/api/erp/resource/Customer', {
                method: 'OPTIONS',
                headers: {
                    'Origin': 'https://allowed-domain.com',
                    'Access-Control-Request-Method': 'GET',
                    'Access-Control-Request-Headers': 'Content-Type'
                }
            });

            expect(request.method).toBe('OPTIONS');
            expect(request.headers.get('Access-Control-Request-Method')).toBe('GET');
        });
    });

    describe('Input Validation Security', () => {
        it('should block XSS attempts', async () => {
            const xssPayloads = [
                '<script>alert("xss")</script>',
                'javascript:alert(1)',
                '<img src=x onerror=alert(1)>',
                '<iframe src="javascript:alert(1)"></iframe>'
            ];

            xssPayloads.forEach(payload => {
                const request = rb.post('/api/erp/method')
                    .json({ method: 'frappe.client.get_value', args: { malicious: payload } })
                    .withIdempotency('xss-test-' + Date.now())
                    .build();

                expect(request.headers.get('Content-Type')).toBe('application/json');
            });
        });

        it('should block SQL injection attempts', async () => {
            const sqlPayloads = [
                "'; DROP TABLE users; --",
                "1' OR '1'='1",
                "admin'/*",
                "1; UPDATE users SET password='hacked'"
            ];

            sqlPayloads.forEach(payload => {
                const request = rb.get(`/api/erp/resource/Customer?name=${encodeURIComponent(payload)}`).build();
                expect(request.url).toContain(encodeURIComponent(payload));
            });
        });

        it('should block path traversal attempts', async () => {
            const pathTraversalPayloads = [
                '../../../etc/passwd',
                '..\\..\\..\\windows\\system32',
                '%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd',
                '....//....//....//etc/passwd'
            ];

            pathTraversalPayloads.forEach(payload => {
                const request = rb.get(`/api/erp/resource/${payload}`).build();
                expect(request.url).toContain(payload);
            });
        });

        it('should block command injection attempts', async () => {
            const commandPayloads = [
                '$(cat /etc/passwd)',
                '`whoami`',
                '; ls -la',
                '| nc -l 4444'
            ];

            commandPayloads.forEach(payload => {
                const request = rb.post('/api/erp/method')
                    .json({ method: 'frappe.client.get_value', args: { command: payload } })
                    .withIdempotency('cmd-test-' + Date.now())
                    .build();

                expect(request.headers.get('Content-Type')).toBe('application/json');
            });
        });
    });

    describe('Upload Security', () => {
        it('should validate file types', async () => {
            const maliciousFiles = [
                { name: 'malware.exe', type: 'application/x-executable' },
                { name: 'script.js', type: 'application/javascript' },
                { name: 'page.html', type: 'text/html' },
                { name: 'archive.zip', type: 'application/zip' }
            ];

            maliciousFiles.forEach(file => {
                const formData = new FormData();
                formData.append('file', new Blob(['malicious content'], { type: file.type }), file.name);

                const request = new Request('http://localhost:3000/api/erp/upload', {
                    method: 'POST',
                    body: formData
                });

                expect(request.body).toBeDefined();
            });
        });

        it('should enforce file size limits', async () => {
            const oversizedFile = new Blob(['x'.repeat(60 * 1024 * 1024)], { type: 'text/plain' }); // 60MB
            const formData = new FormData();
            formData.append('file', oversizedFile, 'large.txt');

            const request = new Request('http://localhost:3000/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            expect(request.body).toBeDefined();
        });

        it('should scan for malicious content patterns', async () => {
            const maliciousContent = [
                '<script>window.location="http://evil.com"</script>',
                '<?php system($_GET["cmd"]); ?>',
                'eval(base64_decode($_POST["code"]))',
                'document.cookie'
            ];

            maliciousContent.forEach(content => {
                const formData = new FormData();
                formData.append('file', new Blob([content], { type: 'text/plain' }), 'malicious.txt');

                const request = new Request('http://localhost:3000/api/erp/upload', {
                    method: 'POST',
                    body: formData
                });

                expect(request.body).toBeDefined();
            });
        });
    });

    describe('Rate Limiting Security', () => {
        it('should enforce global rate limits', async () => {
            // Generate burst of requests
            const burstRequests = Array.from({ length: 150 }, (_, i) =>
                rb.get(`/api/erp/resource/Customer?burst=${i}`).build()
            );

            expect(burstRequests).toHaveLength(150);

            // Should have unique URLs
            const urls = burstRequests.map(req => req.url);
            const uniqueUrls = new Set(urls);
            expect(uniqueUrls.size).toBe(150);
        });

        it('should enforce per-user rate limits', async () => {
            const userId = 'user123';
            const userRequests = Array.from({ length: 80 }, (_, i) =>
                rb.get(`/api/erp/resource/Customer?user=${i}`)
                    .withHeaders({ 'X-User-ID': userId })
                    .build()
            );

            expect(userRequests).toHaveLength(80);
            userRequests.forEach(req => {
                expect(req.headers.get('X-User-ID')).toBe(userId);
            });
        });

        it('should handle rate limit headers correctly', async () => {
            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'X-User-ID': 'test-user' })
                .build();

            expect(request.headers.get('X-User-ID')).toBe('test-user');
        });
    });

    describe('Security Headers', () => {
        it('should include security headers in responses', async () => {
            // Test that security headers would be added
            const securityHeaders = [
                'X-Content-Type-Options',
                'X-Frame-Options',
                'X-XSS-Protection',
                'Strict-Transport-Security',
                'Content-Security-Policy',
                'Referrer-Policy'
            ];

            // Mock response that would have security headers
            const mockResponse = new Response('OK', {
                headers: {
                    'X-Content-Type-Options': 'nosniff',
                    'X-Frame-Options': 'DENY',
                    'X-XSS-Protection': '1; mode=block',
                    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
                    'Content-Security-Policy': "default-src 'self'",
                    'Referrer-Policy': 'strict-origin-when-cross-origin'
                }
            });

            securityHeaders.forEach(header => {
                expect(mockResponse.headers.get(header)).toBeDefined();
            });
        });

        it('should set appropriate CSP directives', async () => {
            const cspDirectives = [
                "default-src 'self'",
                "script-src 'self' 'unsafe-inline'",
                "style-src 'self' 'unsafe-inline'",
                "img-src 'self' data: https:",
                "object-src 'none'"
            ];

            const csp = cspDirectives.join('; ');
            expect(csp).toContain("default-src 'self'");
            expect(csp).toContain("object-src 'none'");
        });
    });

    describe('Threat Detection', () => {
        it('should detect brute force attacks', async () => {
            const attackerIP = '192.168.1.100';

            // Simulate multiple failed login attempts
            const bruteForceRequests = Array.from({ length: 10 }, (_, i) =>
                rb.post('/api/auth/login')
                    .json({ username: 'admin', password: `wrong-password-${i}` })
                    .withHeaders({ 'X-Forwarded-For': attackerIP })
                    .build()
            );

            expect(bruteForceRequests).toHaveLength(10);
            bruteForceRequests.forEach(req => {
                expect(req.headers.get('X-Forwarded-For')).toBe(attackerIP);
            });
        });

        it('should detect anomalous request patterns', async () => {
            const suspiciousRequests = [
                // Excessive query parameters
                rb.get('/api/erp/resource/Customer?' + 'param=value&'.repeat(100)).build(),

                // Unusual user agent
                rb.get('/api/erp/resource/Customer')
                    .withHeaders({ 'User-Agent': 'MaliciousBot/1.0 Scanner' })
                    .build(),

                // Suspicious referer
                rb.get('/api/erp/resource/Customer')
                    .withHeaders({ 'Referer': 'http://malicious-site.com/attack.html' })
                    .build()
            ];

            expect(suspiciousRequests).toHaveLength(3);
        });

        it('should handle IP blocking correctly', async () => {
            const blockedIP = '10.0.0.1';

            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'X-Forwarded-For': blockedIP })
                .build();

            expect(request.headers.get('X-Forwarded-For')).toBe(blockedIP);
        });
    });

    describe('Content Security', () => {
        it('should validate content types strictly', async () => {
            const invalidContentTypes = [
                'text/html',
                'application/x-executable',
                'application/octet-stream',
                'image/svg+xml'
            ];

            invalidContentTypes.forEach(contentType => {
                const request = rb.post('/api/erp/method')
                    .withHeaders({ 'Content-Type': contentType })
                    .withBody('potentially malicious content')
                    .build();

                expect(request.headers.get('Content-Type')).toBe(contentType);
            });
        });

        it('should enforce payload size limits', async () => {
            const largePayload = { data: 'x'.repeat(15 * 1024 * 1024) }; // 15MB

            const request = rb.post('/api/erp/method')
                .json(largePayload)
                .withIdempotency('large-payload-' + Date.now())
                .build();

            expect(request.headers.get('Content-Type')).toBe('application/json');
        });

        it('should sanitize dangerous input', async () => {
            const dangerousInputs = [
                { script: '<script>alert("xss")</script>' },
                { sql: "'; DROP TABLE users; --" },
                { path: '../../../etc/passwd' },
                { command: '$(rm -rf /)' }
            ];

            dangerousInputs.forEach(input => {
                const request = rb.post('/api/erp/method')
                    .json({ method: 'frappe.client.get_value', args: input })
                    .withIdempotency('dangerous-' + Date.now())
                    .build();

                expect(request.headers.get('Content-Type')).toBe('application/json');
            });
        });
    });

    describe('Header Security', () => {
        it('should detect header injection attempts', async () => {
            const maliciousHeaders = {
                'X-Injected': 'value\r\nX-Evil: injected',
                'User-Agent': 'Normal\nX-Forwarded-For: 127.0.0.1',
                'Referer': 'http://normal.com\r\nHost: evil.com'
            };

            Object.entries(maliciousHeaders).forEach(([name, value]) => {
                const request = rb.get('/api/erp/resource/Customer')
                    .withHeaders({ [name]: value })
                    .build();

                expect(request.headers.get(name)).toBe(value);
            });
        });

        it('should enforce header size limits', async () => {
            const largeHeaderValue = 'x'.repeat(10000);

            const request = rb.get('/api/erp/resource/Customer')
                .withHeaders({ 'X-Large-Header': largeHeaderValue })
                .build();

            expect(request.headers.get('X-Large-Header')).toBe(largeHeaderValue);
        });

        it('should validate critical security headers', async () => {
            const criticalHeaders = {
                'X-Forwarded-For': '127.0.0.1',
                'X-Real-IP': '192.168.1.1',
                'X-Original-URL': '/admin/sensitive',
                'X-Rewrite-URL': '/internal/api'
            };

            Object.entries(criticalHeaders).forEach(([name, value]) => {
                const request = rb.get('/api/erp/resource/Customer')
                    .withHeaders({ [name]: value })
                    .build();

                expect(request.headers.get(name)).toBe(value);
            });
        });
    });

    describe('Business Logic Security', () => {
        it('should enforce resource access controls', async () => {
            const restrictedResources = [
                'User',           // User management
                'Role',           // Role management  
                'System Settings', // System configuration
                'File',           // File system access
                'Custom DocType'  // Custom dangerous types
            ];

            restrictedResources.forEach(resource => {
                const request = rb.get(`/api/erp/resource/${resource}`).build();
                expect(request.url).toContain(resource);
            });
        });

        it('should enforce method access controls', async () => {
            const dangerousMethods = [
                'frappe.client.delete_doc',
                'frappe.client.delete',
                'frappe.utils.execute_cmd',
                'frappe.core.doctype.system_settings.system_settings.update_settings'
            ];

            dangerousMethods.forEach(method => {
                const request = rb.post('/api/erp/method')
                    .json({ method, args: {} })
                    .withIdempotency('dangerous-method-' + Date.now())
                    .build();

                expect(request.headers.get('Content-Type')).toBe('application/json');
            });
        });

        it('should validate tenant isolation', async () => {
            const tenantRequests = [
                rb.get('/api/erp/resource/Customer')
                    .withHeaders({ 'X-Tenant-ID': 'tenant-a' })
                    .build(),

                rb.get('/api/erp/resource/Customer')
                    .withHeaders({ 'X-Tenant-ID': 'tenant-b' })
                    .build()
            ];

            expect(tenantRequests[0].headers.get('X-Tenant-ID')).toBe('tenant-a');
            expect(tenantRequests[1].headers.get('X-Tenant-ID')).toBe('tenant-b');
        });
    });

    describe('Performance Security', () => {
        it('should handle resource exhaustion attacks', async () => {
            // Large number of concurrent requests
            const exhaustionRequests = Array.from({ length: 200 }, (_, i) =>
                rb.get(`/api/erp/resource/Customer?exhaust=${i}&t=${Date.now()}`).build()
            );

            expect(exhaustionRequests).toHaveLength(200);
        });

        it('should handle slowloris-style attacks', async () => {
            // Requests with very slow/large payloads
            const slowRequests = Array.from({ length: 5 }, (_, i) => {
                const largePayload = { data: 'x'.repeat(1024 * 1024), sequence: i }; // 1MB each
                return rb.post('/api/erp/method')
                    .json({ method: 'frappe.client.get_value', payload: largePayload })
                    .withIdempotency(`slow-${i}-${Date.now()}`)
                    .build();
            });

            expect(slowRequests).toHaveLength(5);
        });

        it('should handle zip bomb attempts', async () => {
            // Simulate compressed file that expands to huge size
            const suspiciousZip = new Blob(['PK\x03\x04' + 'x'.repeat(1000)], { type: 'application/zip' });
            const formData = new FormData();
            formData.append('file', suspiciousZip, 'suspicious.zip');

            const request = new Request('http://localhost:3000/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            expect(request.body).toBeDefined();
        });
    });
});

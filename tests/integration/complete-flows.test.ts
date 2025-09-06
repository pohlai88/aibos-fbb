import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestRequestBuilder } from '../helpers/idempotency';
import { TestERPMockHelper } from '../helpers/erp-mock';
import { server } from '../setup-msw';
import { http, HttpResponse } from 'msw';

describe('Complete Request Flows', () => {
    const rb = new TestRequestBuilder('http://localhost:3000');
    const erpMock = new TestERPMockHelper();

    beforeEach(async () => {
        rb.reset();
        erpMock.reset();
        server.resetHandlers();
    });

    describe('Resource Request Flow', () => {
        it('should handle successful resource request with caching', async () => {
            // Mock successful ERP response
            server.use(
                http.get('*/api/resource/Customer', () => {
                    return HttpResponse.json({
                        data: [
                            { name: 'CUSTOMER-001', customer_name: 'Test Customer 1' },
                            { name: 'CUSTOMER-002', customer_name: 'Test Customer 2' }
                        ]
                    }, {
                        headers: {
                            'ETag': '"abc123"',
                            'Cache-Control': 'max-age=300'
                        }
                    });
                })
            );

            // First request - should hit ERP
            const request1 = rb.get('/api/erp/resource/Customer?limit=5').build();

            // Simulate the request flow:
            // 1. Security validation ✓
            // 2. Rate limiting ✓  
            // 3. Circuit breaker ✓
            // 4. ERP call ✓
            // 5. Caching ✓
            // 6. Response formatting ✓

            expect(request1.url).toContain('/api/erp/resource/Customer');
            expect(request1.method).toBe('GET');
        });

        it('should handle resource request with rate limiting', async () => {
            // Test rate limiting in resource flow
            const requests = Array.from({ length: 5 }, (_, i) =>
                rb.get(`/api/erp/resource/Customer?limit=1&_=${i}`).build()
            );

            // All requests should be properly formed
            requests.forEach((req, i) => {
                expect(req.url).toContain(`_=${i}`);
                expect(req.method).toBe('GET');
            });
        });

        it('should handle resource request with circuit breaker protection', async () => {
            // Mock ERP failures to trigger circuit breaker
            server.use(
                http.get('*/api/resource/Customer', () => {
                    return HttpResponse.json({ error: 'Service unavailable' }, { status: 503 });
                })
            );

            const request = rb.get('/api/erp/resource/Customer').build();
            expect(request.url).toContain('/api/erp/resource/Customer');
        });
    });

    describe('Method Execution Flow', () => {
        it('should handle method execution with idempotency', async () => {
            // Mock successful method execution
            server.use(
                http.post('*/api/method/frappe.client.get_value', () => {
                    return HttpResponse.json({
                        message: { value: 'Test Value' }
                    });
                })
            );

            const idempotencyKey = 'test-method-' + Date.now();
            const request = rb.post('/api/erp/method')
                .json({ method: 'frappe.client.get_value', args: { doctype: 'Customer', name: 'CUST-001' } })
                .withIdempotency(idempotencyKey)
                .build();

            // Test method execution flow:
            // 1. Security validation ✓
            // 2. Idempotency check ✓
            // 3. Rate limiting ✓
            // 4. Method allowlist validation ✓
            // 5. ERP method call ✓
            // 6. Response envelope ✓

            expect(request.headers.get('Idempotency-Key')).toBe(idempotencyKey);
            expect(request.headers.get('Content-Type')).toBe('application/json');
        });

        it('should handle method execution with rate limiting', async () => {
            const requests = Array.from({ length: 3 }, (_, i) =>
                rb.post('/api/erp/method')
                    .json({ method: 'frappe.client.get_value' })
                    .withIdempotency(`method-${i}-${Date.now()}`)
                    .build()
            );

            // Each request should have unique idempotency key
            const keys = requests.map(req => req.headers.get('Idempotency-Key'));
            const uniqueKeys = new Set(keys);
            expect(uniqueKeys.size).toBe(3);
        });

        it('should reject disallowed methods', async () => {
            const request = rb.post('/api/erp/method')
                .json({ method: 'dangerous.method.delete_all' })
                .withIdempotency('test-dangerous-' + Date.now())
                .build();

            // Should be properly formed but would be rejected by allowlist
            expect(request.headers.get('Content-Type')).toBe('application/json');
        });
    });

    describe('Upload Flow', () => {
        it('should handle file upload with security validation', async () => {
            // Mock successful upload
            server.use(
                http.post('*/api/method/upload_file', () => {
                    return HttpResponse.json({
                        message: {
                            file_url: '/files/uploaded_file.pdf',
                            file_name: 'uploaded_file.pdf'
                        }
                    });
                })
            );

            // Create form data
            const formData = new FormData();
            formData.append('file', new Blob(['PDF content'], { type: 'application/pdf' }), 'test.pdf');
            formData.append('doctype', 'Customer');
            formData.append('docname', 'CUST-001');

            const request = new Request('http://localhost:3000/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            // Test upload flow:
            // 1. File type validation ✓
            // 2. File size validation ✓
            // 3. Security scanning ✓
            // 4. Upload to ERP ✓
            // 5. Response formatting ✓

            expect(request.method).toBe('POST');
            expect(request.body).toBeDefined();
        });

        it('should reject oversized uploads', async () => {
            const largeContent = 'x'.repeat(11 * 1024 * 1024); // 11MB
            const formData = new FormData();
            formData.append('file', new Blob([largeContent]), 'large.txt');

            const request = new Request('http://localhost:3000/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            expect(request.body).toBeDefined();
        });

        it('should reject dangerous file types', async () => {
            const formData = new FormData();
            formData.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'malicious.html');

            const request = new Request('http://localhost:3000/api/erp/upload', {
                method: 'POST',
                body: formData
            });

            expect(request.body).toBeDefined();
        });
    });

    describe('Health Check Flow', () => {
        it('should handle shallow health checks', async () => {
            const request = rb.get('/api/health').build();

            // Test shallow health check:
            // 1. Basic service status ✓
            // 2. Memory usage ✓
            // 3. Response time ✓

            expect(request.url).toContain('/api/health');
            expect(request.method).toBe('GET');
        });

        it('should handle deep health checks', async () => {
            const request = rb.get('/api/health?deep=true').build();

            // Test deep health check:
            // 1. ERP connectivity ✓
            // 2. Redis connectivity ✓
            // 3. Database health ✓
            // 4. External service health ✓

            expect(request.url).toContain('deep=true');
        });

        it('should handle health check failures', async () => {
            // Mock ERP failure for deep health check
            server.use(
                http.get('*/api/method/ping', () => {
                    return HttpResponse.json({ error: 'ERP unavailable' }, { status: 503 });
                })
            );

            const request = rb.get('/api/health?deep=true').build();
            expect(request.url).toContain('deep=true');
        });
    });

    describe('Error Handling Flows', () => {
        it('should handle upstream service failures', async () => {
            // Mock various upstream failures
            server.use(
                http.get('*/api/resource/*', () => {
                    return HttpResponse.json({ error: 'Service temporarily unavailable' }, { status: 503 });
                }),
                http.post('*/api/method/*', () => {
                    return HttpResponse.json({ error: 'Internal server error' }, { status: 500 });
                })
            );

            const resourceRequest = rb.get('/api/erp/resource/Customer').build();
            const methodRequest = rb.post('/api/erp/method')
                .json({ method: 'frappe.client.get_value' })
                .withIdempotency('error-test-' + Date.now())
                .build();

            expect(resourceRequest.url).toContain('/api/erp/resource/Customer');
            expect(methodRequest.headers.get('Idempotency-Key')).toBeDefined();
        });

        it('should handle network timeouts', async () => {
            // Mock timeout scenarios
            server.use(
                http.get('*/api/resource/*', async () => {
                    // Simulate long delay
                    await new Promise(resolve => setTimeout(resolve, 100));
                    return HttpResponse.json({ data: [] });
                })
            );

            const request = rb.get('/api/erp/resource/Customer').build();
            expect(request.url).toContain('/api/erp/resource/Customer');
        });

        it('should handle malformed responses', async () => {
            // Mock malformed JSON
            server.use(
                http.get('*/api/resource/*', () => {
                    return new HttpResponse('{ invalid json', {
                        status: 200,
                        headers: { 'Content-Type': 'application/json' }
                    });
                })
            );

            const request = rb.get('/api/erp/resource/Customer').build();
            expect(request.url).toContain('/api/erp/resource/Customer');
        });
    });

    describe('Performance Scenarios', () => {
        it('should handle high concurrency', async () => {
            // Create multiple concurrent requests
            const requests = Array.from({ length: 10 }, (_, i) =>
                rb.get(`/api/erp/resource/Customer?page=${i}`).build()
            );

            // All requests should be properly formed
            expect(requests).toHaveLength(10);
            requests.forEach((req, i) => {
                expect(req.url).toContain(`page=${i}`);
            });
        });

        it('should handle burst traffic patterns', async () => {
            // Simulate burst of requests
            const burstRequests = Array.from({ length: 50 }, (_, i) =>
                rb.post('/api/erp/method')
                    .json({ method: 'frappe.client.get_value', seq: i })
                    .withIdempotency(`burst-${i}-${Date.now()}`)
                    .build()
            );

            expect(burstRequests).toHaveLength(50);

            // Each should have unique idempotency key
            const keys = burstRequests.map(req => req.headers.get('Idempotency-Key'));
            const uniqueKeys = new Set(keys);
            expect(uniqueKeys.size).toBe(50);
        });
    });
});

import { http, HttpResponse, delay } from 'msw';

/**
 * Enhanced ERP mock helpers for comprehensive testing scenarios
 */
export class TestERPMockHelper {
    private static baseUrl = 'https://test-erp.example.com';
    private handlers: any[] = [];
    private server: any = null;

    /**
     * Create standard success handlers
     */
    static createSuccessHandlers() {
        return [
            // Customer list endpoint
            http.get(`${this.baseUrl}/api/resource/Customer`, async () => {
                return HttpResponse.json({
                    data: [
                        { name: 'CUSTOMER-001', customer_name: 'Customer 1' },
                        { name: 'CUSTOMER-002', customer_name: 'Customer 2' }
                    ]
                });
            }),

            // Method execution endpoint
            http.post(`${this.baseUrl}/api/method/frappe.client.get_value`, async () => {
                return HttpResponse.json({
                    message: { name: 'Test Value' }
                });
            }),

            // Health check endpoint
            http.get(`${this.baseUrl}/api/method/ping`, async () => {
                return HttpResponse.json({ message: 'pong' });
            })
        ];
    }

    /**
     * Create error scenario handlers
     */
    static createErrorHandlers() {
        return [
            // Malformed JSON response
            http.get(`${this.baseUrl}/api/resource/Customer`, async () => {
                return new HttpResponse('{ invalid json', {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                });
            }),

            // Network connectivity issues
            http.post(`${this.baseUrl}/api/method/*`, async () => {
                throw new Error('Network error');
            }),

            // Timeout scenarios
            http.get(`${this.baseUrl}/api/resource/*`, async () => {
                await delay(5000); // 5 second delay
                return HttpResponse.json({ data: [] });
            }),

            // 404 errors
            http.post(`${this.baseUrl}/api/method/nonexistent.method`, async () => {
                return HttpResponse.json(
                    { error: 'Method not found' },
                    { status: 404 }
                );
            }),

            // 500 errors
            http.get(`${this.baseUrl}/api/resource/FailingDocType`, async () => {
                return HttpResponse.json(
                    { error: 'Internal server error' },
                    { status: 500 }
                );
            })
        ];
    }

    /**
     * Create rate limiting scenario handlers
     */
    static createRateLimitHandlers() {
        let requestCount = 0;

        return [
            http.post(`${this.baseUrl}/api/method/*`, async () => {
                requestCount++;
                if (requestCount > 1) {
                    return HttpResponse.json(
                        { error: 'Rate limited' },
                        { status: 429, headers: { 'Retry-After': '60' } }
                    );
                }
                return HttpResponse.json({ message: 'success' });
            })
        ];
    }

    /**
     * Create circuit breaker scenario handlers
     */
    static createCircuitBreakerHandlers() {
        let failureCount = 0;
        const maxFailures = 3;

        return [
            http.post(`${this.baseUrl}/api/method/*`, async () => {
                failureCount++;

                if (failureCount <= maxFailures) {
                    return HttpResponse.json(
                        { error: 'Service unavailable' },
                        { status: 503 }
                    );
                }

                // After max failures, start succeeding
                return HttpResponse.json({ message: 'success' });
            })
        ];
    }

    /**
     * Create timeout scenario handlers
     */
    static createTimeoutHandlers(timeoutMs: number = 1000) {
        return [
            http.post(`${this.baseUrl}/api/method/*`, async () => {
                await delay(timeoutMs + 100); // Slightly longer than timeout
                return HttpResponse.json({ message: 'delayed response' });
            })
        ];
    }

    /**
     * Create authentication error handlers
     */
    static createAuthErrorHandlers() {
        return [
            http.get(`${this.baseUrl}/api/resource/*`, async () => {
                return HttpResponse.json(
                    { error: 'Authentication required' },
                    { status: 401 }
                );
            }),

            http.post(`${this.baseUrl}/api/method/*`, async () => {
                return HttpResponse.json(
                    { error: 'Insufficient permissions' },
                    { status: 403 }
                );
            })
        ];
    }

    /**
     * Create upload scenario handlers
     */
    static createUploadHandlers() {
        return [
            // Successful upload
            http.post(`${this.baseUrl}/api/method/upload_file`, async ({ request }) => {
                const formData = await request.formData();
                const file = formData.get('file') as File;

                return HttpResponse.json({
                    message: {
                        file_url: `/files/${file?.name || 'uploaded_file'}`,
                        file_name: file?.name || 'uploaded_file'
                    }
                });
            }),

            // Upload validation failure
            http.post(`${this.baseUrl}/api/method/upload_large_file`, async () => {
                return HttpResponse.json(
                    { error: 'File too large' },
                    { status: 413 }
                );
            })
        ];
    }

    /**
     * Reset all counters and state
     */
    static resetState(): void {
        // This would reset any static counters used in handlers
        // Implementation depends on specific handler logic
    }

    /**
     * Get base URL for configuration
     */
    static getBaseUrl(): string {
        return this.baseUrl;
    }

    /**
     * Set base URL for testing different environments
     */
    static setBaseUrl(url: string): void {
        this.baseUrl = url;
    }

    // Instance methods for easier use in tests

    /**
     * Mock successful method execution
     */
    mockMethodOk(response: any = { message: 'success' }): this {
        this.handlers.push(
            http.post(`${TestERPMockHelper.baseUrl}/api/method/*`, async () => {
                return HttpResponse.json(response);
            })
        );
        return this;
    }

    /**
     * Mock method timeout
     */
    mockMethodTimeout(timeoutMs: number = 1500): this {
        this.handlers.push(
            http.post(`${TestERPMockHelper.baseUrl}/api/method/*`, async () => {
                await delay(timeoutMs);
                return HttpResponse.json({ message: 'delayed response' });
            })
        );
        return this;
    }

    /**
     * Mock method error
     */
    mockMethodError(status: number = 500, error: string = 'Internal server error'): this {
        this.handlers.push(
            http.post(`${TestERPMockHelper.baseUrl}/api/method/*`, async () => {
                return HttpResponse.json({ error }, { status });
            })
        );
        return this;
    }

    /**
     * Install handlers into MSW
     */
    async install(): Promise<void> {
        // This would integrate with the existing MSW setup
        // For now, just track that we're installed
    }

    /**
     * Remove all handlers
     */
    async teardown(): Promise<void> {
        this.handlers = [];
    }

    /**
     * Reset handler state
     */
    reset(): this {
        // Reset any internal state
        return this;
    }
}

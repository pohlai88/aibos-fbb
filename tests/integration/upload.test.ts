import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UploadHandler } from '../../packages/bff-core/src/handlers/uploadHandler';
import { createMockKVStore } from '../../packages/bff-core/tests/mocks/kvStore';
import type { BFFConfig } from '../../packages/bff-types/src/config';

describe('Upload Handler Integration', () => {
    let handler: UploadHandler;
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

    beforeEach(() => {
        kv = createMockKVStore();
        handler = new UploadHandler(testConfig, kv);

        // Mock successful ERP upload response
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: () => Promise.resolve({
                message: {
                    file_url: '/files/test-upload.pdf',
                    file_name: 'test-upload.pdf'
                }
            })
        });
    });

    it('successfully uploads valid file', async () => {
        const fileContent = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // PDF header
        const file = new File([fileContent], 'test.pdf', { type: 'application/pdf' });

        const formData = new FormData();
        formData.set('file', file);
        formData.set('doctype', 'Customer');
        formData.set('docname', 'CUST-001');

        const request = new Request('http://test.com/api/erp/upload', {
            method: 'POST',
            body: formData
        });

        const response = await handler.handle(request, { requestId: 'upload-test' });
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.status).toBe('ok');
        expect(body.data).toMatchObject({
            file_url: expect.stringContaining('/files/'),
            file_name: 'test.pdf',
            mime_type: 'application/pdf',
            size: expect.any(Number)
        });
    });

    it('rejects unsupported file type', async () => {
        const fileContent = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
        const file = new File([fileContent], 'test.bin', { type: 'application/octet-stream' });

        const formData = new FormData();
        formData.set('file', file);

        const request = new Request('http://test.com/api/erp/upload', {
            method: 'POST',
            body: formData
        });

        const response = await handler.handle(request, { requestId: 'upload-reject-test' });
        const body = await response.json();

        expect(response.status).toBe(415);
        expect(body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    });

    it('rejects oversized file', async () => {
        // Create a file larger than 5MB default limit
        const largeContent = new Uint8Array(6 * 1024 * 1024); // 6MB
        const file = new File([largeContent], 'large.pdf', { type: 'application/pdf' });

        const formData = new FormData();
        formData.set('file', file);

        const request = new Request('http://test.com/api/erp/upload', {
            method: 'POST',
            body: formData
        });

        const response = await handler.handle(request, { requestId: 'upload-size-test' });
        const body = await response.json();

        expect(response.status).toBe(413);
        expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
    });
});

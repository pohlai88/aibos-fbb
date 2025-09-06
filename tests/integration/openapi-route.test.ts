import { describe, it, expect } from 'vitest';
import { createOpenAPIHandler } from '../../packages/bff-core/src/openapi/handler';

describe('OpenAPI Route Integration', () => {
    it('serves OpenAPI JSON specification', async () => {
        const response = await createOpenAPIHandler('test-openapi-123');
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('application/json');

        // Validate OpenAPI structure
        expect(body.status).toBe('ok');
        expect(body.data.openapi).toBe('3.1.0');
        expect(body.data.info.title).toBe('AI-BOS BFF API');
        expect(body.data.paths).toBeDefined();

        // Verify key endpoints are documented
        const paths = Object.keys(body.data.paths);
        expect(paths).toContain('/api/health');
        expect(paths).toContain('/api/erp/method');
        expect(paths).toContain('/api/erp/upload');
        expect(paths).toContain('/api/erp/resource/{doctype}');
        expect(paths).toContain('/api/metrics');
    });

    it('includes proper response schemas', async () => {
        const response = await createOpenAPIHandler('test-openapi-456');
        const body = await response.json();

        const methodPath = body.data.paths['/api/erp/method'];
        expect(methodPath.post).toBeDefined();
        expect(methodPath.post.responses['200']).toBeDefined();
        expect(methodPath.post.responses['409']).toBeDefined(); // Idempotency conflict
        expect(methodPath.post.responses['403']).toBeDefined(); // Forbidden
    });

    it('includes upload endpoint with multipart schema', async () => {
        const response = await createOpenAPIHandler('test-openapi-789');
        const body = await response.json();

        const uploadPath = body.data.paths['/api/erp/upload'];
        expect(uploadPath.post).toBeDefined();
        expect(uploadPath.post.requestBody.content['multipart/form-data']).toBeDefined();
        expect(uploadPath.post.responses['413']).toBeDefined(); // Payload too large
        expect(uploadPath.post.responses['415']).toBeDefined(); // Unsupported media type
    });
});

/**
 * OpenAPI Contract Validation Tests
 * Ensures API implementation matches OpenAPI specification
 */

import { test, expect, describe } from 'vitest';

describe('📋 OpenAPI Contract Validation', () => {
    let openApiSpec: any;

    test('should load OpenAPI specification', async () => {
        try {
            const specPath = './acceptance/2025-09-05/openapi/openapi.json';
            const fs = await import('fs/promises');
            const specContent = await fs.readFile(specPath, 'utf8');
            openApiSpec = JSON.parse(specContent);

            expect(openApiSpec).toBeDefined();
            expect(openApiSpec.openapi).toBe('3.0.3');
            expect(openApiSpec.info.title).toBe('AI-BOS Backend for Frontend API');
        } catch (error) {
            // If spec doesn't exist, generate it first
            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            await execAsync('pnpm openapi:generate');

            // Try loading again
            const fs = await import('fs/promises');
            const specContent = await fs.readFile('./acceptance/2025-09-05/openapi/openapi.json', 'utf8');
            openApiSpec = JSON.parse(specContent);
        }
    });

    describe('Schema Validation', () => {
        test('should have required schemas defined', () => {
            expect(openApiSpec.components.schemas).toBeDefined();

            const requiredSchemas = [
                'SuccessEnvelope',
                'ErrorEnvelope',
                'ResourceListResponse',
                'HealthResponse'
            ];

            for (const schema of requiredSchemas) {
                expect(openApiSpec.components.schemas[schema]).toBeDefined();
            }
        });

        test('should have proper envelope schemas', () => {
            const successEnvelope = openApiSpec.components.schemas.SuccessEnvelope;
            expect(successEnvelope.type).toBe('object');
            expect(successEnvelope.required).toContain('data');
            expect(successEnvelope.required).toContain('meta');

            const errorEnvelope = openApiSpec.components.schemas.ErrorEnvelope;
            expect(errorEnvelope.type).toBe('object');
            expect(errorEnvelope.required).toContain('error');
        });
    });

    describe('Path Validation', () => {
        test('should have required API paths', () => {
            expect(openApiSpec.paths).toBeDefined();

            const requiredPaths = [
                '/api/health',
                '/api/erp/resource/{doctype}'
            ];

            for (const path of requiredPaths) {
                expect(openApiSpec.paths[path]).toBeDefined();
            }
        });

        test('should have proper HTTP methods for each path', () => {
            // Health endpoint should have GET
            expect(openApiSpec.paths['/api/health'].get).toBeDefined();

            // Resource endpoint should have GET
            expect(openApiSpec.paths['/api/erp/resource/{doctype}'].get).toBeDefined();
        });

        test('should have proper response codes defined', () => {
            const resourcePath = openApiSpec.paths['/api/erp/resource/{doctype}'].get;

            const requiredResponses = ['200', '400', '404', '429', '500'];

            for (const code of requiredResponses) {
                expect(resourcePath.responses[code]).toBeDefined();
            }
        });
    });

    describe('Parameter Validation', () => {
        test('should have required parameters defined', () => {
            expect(openApiSpec.components.parameters).toBeDefined();

            const requiredParams = [
                'RequestId',
                'ResourceDoctype',
                'LimitPageLength',
                'Fields',
                'Filters'
            ];

            for (const param of requiredParams) {
                expect(openApiSpec.components.parameters[param]).toBeDefined();
            }
        });

        test('should have proper parameter constraints', () => {
            const limitParam = openApiSpec.components.parameters.LimitPageLength;
            expect(limitParam.schema.type).toBe('integer');
            expect(limitParam.schema.minimum).toBe(1);
            expect(limitParam.schema.maximum).toBe(200);

            const doctypeParam = openApiSpec.components.parameters.ResourceDoctype;
            expect(doctypeParam.required).toBe(true);
            expect(doctypeParam.schema.enum).toContain('Customer');
            expect(doctypeParam.schema.enum).toContain('Item');
        });
    });

    describe('Security Schemes', () => {
        test('should have security schemes defined', () => {
            expect(openApiSpec.components.securitySchemes).toBeDefined();
            expect(openApiSpec.components.securitySchemes.ApiKeyAuth).toBeDefined();
            expect(openApiSpec.components.securitySchemes.BearerAuth).toBeDefined();
        });

        test('should have global security requirements', () => {
            expect(openApiSpec.security).toBeDefined();
            expect(Array.isArray(openApiSpec.security)).toBe(true);
            expect(openApiSpec.security.length).toBeGreaterThan(0);
        });
    });
});

describe('🔍 Contract Compliance Tests', () => {
    const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';

    test('should validate request/response against OpenAPI schema', async () => {
        // Test successful request matches schema
        const response = await fetch(`${BASE_URL}/api/erp/resource/Customer?limit_page_length=20&fields=["name","creation"]`);
        expect(response.status).toBe(200);

        const body = await response.json();

        // Validate against SuccessEnvelope schema
        expect(body).toHaveProperty('data');
        expect(body).toHaveProperty('meta');
        expect(body.meta).toHaveProperty('requestId');
        expect(body.meta).toHaveProperty('timestamp');

        // Validate against ResourceListResponse schema
        expect(body.data).toHaveProperty('items');
        expect(Array.isArray(body.data.items)).toBe(true);
    });

    test('should validate error responses against schema', async () => {
        const response = await fetch(`${BASE_URL}/api/erp/resource/InvalidDoctype`);
        expect(response.status).toBe(403);

        const body = await response.json();

        // Validate against ErrorEnvelope schema
        expect(body).toHaveProperty('error');
        expect(body.error).toHaveProperty('code');
        expect(body.error).toHaveProperty('message');
        expect(body).toHaveProperty('meta');
        expect(body.meta).toHaveProperty('requestId');
    });

    test('should maintain backward compatibility', async () => {
        // Test that existing clients can still parse responses
        const response = await fetch(`${BASE_URL}/api/health`);
        const body = await response.json();

        // Legacy format expectations
        expect(body).toHaveProperty('status');
        expect(typeof body.status).toBe('string');

        // New format should be additive, not breaking
        if (body.data) {
            expect(body.data).toHaveProperty('checks');
        }
    });
});

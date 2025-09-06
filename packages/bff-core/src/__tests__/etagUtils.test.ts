import { describe, it, expect } from 'vitest';
import { generateETag, checkConditionalRequest, createConditionalResponse } from '../utils/etag';

describe('ETag Utils', () => {
    describe('generateETag', () => {
        it('should generate ETag for string content', () => {
            const content = 'Hello, World!';
            const etag = generateETag(content);

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag.length).toBeGreaterThan(10);
        });

        it('should generate ETag for JSON content', () => {
            const content = JSON.stringify({ data: 'test', count: 42 });
            const etag = generateETag(content);

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag).toBeTruthy();
        });

        it('should generate consistent ETags for same content', () => {
            const content = 'Consistent content test';
            const etag1 = generateETag(content);
            const etag2 = generateETag(content);

            expect(etag1).toBe(etag2);
        });

        it('should generate different ETags for different content', () => {
            const content1 = 'First content';
            const content2 = 'Second content';
            const etag1 = generateETag(content1);
            const etag2 = generateETag(content2);

            expect(etag1).not.toBe(etag2);
        });

        it('should handle empty content', () => {
            const etag = generateETag('');

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag).toBeTruthy();
        });

        it('should handle large content efficiently', () => {
            const largeContent = 'x'.repeat(10000);
            const startTime = Date.now();
            const etag = generateETag(largeContent);
            const endTime = Date.now();

            expect(etag).toMatch(/^W\/".+"/);
            expect(endTime - startTime).toBeLessThan(100); // Should be fast
        });

        it('should handle unicode content', () => {
            const unicodeContent = '🚀 Hello, 世界! 🌍';
            const etag = generateETag(unicodeContent);

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag).toBeTruthy();
        });

        it('should handle binary-like content', () => {
            const binaryContent = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).toString();
            const etag = generateETag(binaryContent);

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag).toBeTruthy();
        });
    });

    describe('checkConditionalRequest', () => {
        const testContent = JSON.stringify({ data: 'test content' });
        const testETag = generateETag(testContent);

        it('should return true when If-None-Match matches ETag exactly', () => {
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': testETag }
            });

            const result = checkConditionalRequest(request, testETag);

            expect(result).toBe(true);
        });

        it('should return false when If-None-Match does not match ETag', () => {
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': '"different-etag"' }
            });

            const result = checkConditionalRequest(request, testETag);

            expect(result).toBe(false);
        });

        it('should return false when If-None-Match header is missing', () => {
            const request = new Request('http://test.com/api/test');

            const result = checkConditionalRequest(request, testETag);

            expect(result).toBe(false);
        });

        it('should handle exact ETag matching only', () => {
            const etag = '"exact-etag-value"';
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': etag }
            });

            const result = checkConditionalRequest(request, etag);

            expect(result).toBe(true);
        });

        it('should be case-sensitive', () => {
            const lowerETag = '"lowercase-etag"';
            const upperETag = '"LOWERCASE-ETAG"';
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': lowerETag }
            });

            const result = checkConditionalRequest(request, upperETag);

            expect(result).toBe(false);
        });

        it('should handle weak ETags', () => {
            const weakETag = 'W/"weak-etag-value"';
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': weakETag }
            });

            const result = checkConditionalRequest(request, weakETag);

            expect(result).toBe(true);
        });

        it('should handle empty If-None-Match header', () => {
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': '' }
            });

            const result = checkConditionalRequest(request, testETag);

            expect(result).toBe(false);
        });

        it('should not match partial ETags', () => {
            const fullETag = '"full-etag-value"';
            const partialETag = '"full-etag"';
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': partialETag }
            });

            const result = checkConditionalRequest(request, fullETag);

            expect(result).toBe(false);
        });
    });

    describe('createConditionalResponse', () => {
        it('should create 304 response when ETag matches', () => {
            const content = JSON.stringify({ data: 'test' });
            const etag = generateETag(content);
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': etag }
            });

            const response = createConditionalResponse(content, request);

            expect(response.status).toBe(304);
            expect(response.headers.get('etag')).toBe(etag);
        });

        it('should create full response when ETag does not match', () => {
            const content = JSON.stringify({ data: 'test' });
            const etag = generateETag(content);
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': '"different-etag"' }
            });

            const response = createConditionalResponse(content, request);

            expect(response.status).toBe(200);
            expect(response.headers.get('etag')).toBe(etag);
            expect(response.headers.get('content-type')).toBe('application/json');
            expect(response.headers.get('cache-control')).toContain('public');
        });

        it('should create full response when no If-None-Match header', () => {
            const content = JSON.stringify({ data: 'test' });
            const request = new Request('http://test.com/api/test');

            const response = createConditionalResponse(content, request);

            expect(response.status).toBe(200);
            expect(response.headers.get('etag')).toBeTruthy();
            expect(response.headers.get('content-type')).toBe('application/json');
        });

        it('should use custom status code', () => {
            const content = JSON.stringify({ data: 'test' });
            const request = new Request('http://test.com/api/test');

            const response = createConditionalResponse(content, request, 201);

            expect(response.status).toBe(201);
        });

        it('should include additional headers', () => {
            const content = JSON.stringify({ data: 'test' });
            const request = new Request('http://test.com/api/test');
            const additionalHeaders = {
                'x-custom-header': 'custom-value',
                'x-api-version': 'v1'
            };

            const response = createConditionalResponse(content, request, 200, additionalHeaders);

            expect(response.headers.get('x-custom-header')).toBe('custom-value');
            expect(response.headers.get('x-api-version')).toBe('v1');
        });

        it('should preserve additional headers in 304 response', () => {
            const content = JSON.stringify({ data: 'test' });
            const etag = generateETag(content);
            const request = new Request('http://test.com/api/test', {
                headers: { 'If-None-Match': etag }
            });
            const additionalHeaders = {
                'x-custom-header': 'custom-value'
            };

            const response = createConditionalResponse(content, request, 200, additionalHeaders);

            expect(response.status).toBe(304);
            expect(response.headers.get('etag')).toBe(etag);
            expect(response.headers.get('x-custom-header')).toBe('custom-value');
        });
    });

    describe('Integration Tests', () => {
        it('should work with typical HTTP caching workflow', () => {
            const originalContent = JSON.stringify({ data: 'original', timestamp: Date.now() });
            const originalETag = generateETag(originalContent);

            // First request - no conditional headers
            const firstRequest = new Request('http://test.com/api/data');
            const shouldReturn304First = checkConditionalRequest(firstRequest, originalETag);
            expect(shouldReturn304First).toBe(false);

            // Second request - with If-None-Match from first response
            const secondRequest = new Request('http://test.com/api/data', {
                headers: { 'If-None-Match': originalETag }
            });
            const shouldReturn304Second = checkConditionalRequest(secondRequest, originalETag);
            expect(shouldReturn304Second).toBe(true);

            // Third request - content has changed
            const updatedContent = JSON.stringify({ data: 'updated', timestamp: Date.now() + 1000 });
            const updatedETag = generateETag(updatedContent);
            const shouldReturn304Third = checkConditionalRequest(secondRequest, updatedETag);
            expect(shouldReturn304Third).toBe(false);
        });

        it('should handle content variations correctly', () => {
            const variations = [
                { data: 'test', version: 1 },
                { data: 'test', version: 2 },
                { data: 'different', version: 1 },
                { data: 'test', version: 1, extra: 'field' }
            ];

            const etags = variations.map(v => generateETag(JSON.stringify(v)));

            // All ETags should be different
            const uniqueETags = new Set(etags);
            expect(uniqueETags.size).toBe(variations.length);

            // Test conditional requests for each
            variations.forEach((variation, index) => {
                const etag = etags[index];

                const request = new Request('http://test.com/api/test', {
                    headers: { 'If-None-Match': etag }
                });

                expect(checkConditionalRequest(request, etag)).toBe(true);

                // Should not match other ETags
                const otherETags = etags.filter((_, i) => i !== index);
                otherETags.forEach(otherETag => {
                    expect(checkConditionalRequest(request, otherETag)).toBe(false);
                });
            });
        });

        it('should work with createConditionalResponse', () => {
            const content = JSON.stringify({ users: [], count: 0 });
            const request1 = new Request('http://test.com/api/users');

            // First request should return full response
            const response1 = createConditionalResponse(content, request1);
            expect(response1.status).toBe(200);

            const etag = response1.headers.get('etag')!;
            expect(etag).toBeTruthy();

            // Second request with ETag should return 304
            const request2 = new Request('http://test.com/api/users', {
                headers: { 'If-None-Match': etag }
            });
            const response2 = createConditionalResponse(content, request2);
            expect(response2.status).toBe(304);
        });
    });

    describe('Performance Tests', () => {
        it('should generate ETags quickly for various content sizes', () => {
            const contentSizes = [10, 100, 1000, 10000, 100000];

            contentSizes.forEach(size => {
                const content = 'x'.repeat(size);
                const startTime = Date.now();

                const etag = generateETag(content);

                const endTime = Date.now();
                const duration = endTime - startTime;

                expect(etag).toMatch(/^W\/".+"/);
                expect(duration).toBeLessThan(100); // Should be fast
            });
        });

        it('should handle many conditional request checks efficiently', () => {
            const testETag = generateETag('test content');
            const startTime = Date.now();

            // Perform 1000 conditional checks
            for (let i = 0; i < 1000; i++) {
                const request = new Request(`http://test.com/api/test?i=${i}`, {
                    headers: { 'If-None-Match': testETag }
                });

                checkConditionalRequest(request, testETag);
            }

            const endTime = Date.now();
            const duration = endTime - startTime;

            expect(duration).toBeLessThan(100); // Should handle 1000 checks quickly
        });
    });

    describe('Edge Cases', () => {
        it('should handle very long content', () => {
            const veryLongContent = 'x'.repeat(1000000); // 1MB of content
            const etag = generateETag(veryLongContent);

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag.length).toBeLessThan(100); // ETag should be short regardless of content size
        });

        it('should handle special characters in content', () => {
            const specialContent = '"\n\r\t\\/"\'<>&{}[]()';
            const etag = generateETag(specialContent);

            expect(etag).toMatch(/^W\/".+"/);
            expect(etag).toBeTruthy();
        });

        it('should handle requests with malformed headers gracefully', () => {
            const testETag = generateETag('test');

            // Test various malformed header scenarios
            const malformedRequests = [
                new Request('http://test.com', { headers: { 'If-None-Match': '"unclosed-quote' } }),
                new Request('http://test.com', { headers: { 'If-None-Match': 'no-quotes-at-all' } }),
                new Request('http://test.com', { headers: { 'If-None-Match': '""' } }),
                new Request('http://test.com', { headers: { 'If-None-Match': '   ' } })
            ];

            malformedRequests.forEach(request => {
                expect(() => {
                    checkConditionalRequest(request, testETag);
                }).not.toThrow();
            });
        });

        it('should require string input for generateETag', () => {
            // The actual implementation requires string input
            expect(() => generateETag('valid string')).not.toThrow();

            // These would throw in the actual implementation
            expect(() => generateETag(null as any)).toThrow();
            expect(() => generateETag(undefined as any)).toThrow();
            expect(() => generateETag(123 as any)).toThrow();
        });
    });

    describe('Header Handling', () => {
        it('should handle case-insensitive header lookup', () => {
            const testETag = generateETag('test');

            const requests = [
                new Request('http://test.com', { headers: { 'If-None-Match': testETag } }),
                new Request('http://test.com', { headers: { 'if-none-match': testETag } }),
                new Request('http://test.com', { headers: { 'IF-NONE-MATCH': testETag } })
            ];

            requests.forEach(request => {
                const result = checkConditionalRequest(request, testETag);
                expect(result).toBe(true);
            });
        });

        it('should handle missing header gracefully', () => {
            const testETag = generateETag('test');
            const request = new Request('http://test.com');

            const result = checkConditionalRequest(request, testETag);
            expect(result).toBe(false);
        });

        it('should handle null header values', () => {
            const testETag = generateETag('test');
            const request = new Request('http://test.com', {
                headers: { 'If-None-Match': null as any }
            });

            const result = checkConditionalRequest(request, testETag);
            expect(result).toBe(false);
        });
    });
});
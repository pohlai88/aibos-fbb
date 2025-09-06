import { describe, it, expect } from 'vitest';
import { generateRequestId, extractRequestId } from '../utils/requestId';
import { createJSONResponse, getHttpStatusFromErrorCode } from '../utils/http';
import { createSuccessEnvelope, createErrorEnvelope } from '../contracts/envelope';

describe('Utility Functions', () => {
    describe('Request ID utilities', () => {
        it('should generate valid UUIDs', () => {
            const id1 = generateRequestId();
            const id2 = generateRequestId();

            expect(id1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
            expect(id2).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
            expect(id1).not.toBe(id2);
        });

        it('should extract request ID from headers', () => {
            const headers = new Headers();
            headers.set('x-request-id', 'test-request-id');

            const result = extractRequestId(headers);
            expect(result).toBe('test-request-id');
        });

        it('should generate new ID when header missing', () => {
            const headers = new Headers();

            const result = extractRequestId(headers);
            expect(result).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        });
    });

    describe('HTTP utilities', () => {
        it('should create JSON response with success envelope', () => {
            const envelope = createSuccessEnvelope('test-123', { message: 'success' });
            const response = createJSONResponse(envelope, 200);

            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toBe('application/json');
            expect(response.headers.get('x-request-id')).toBe('test-123');
            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('referrer-policy')).toBe('no-referrer');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
        });

        it('should create JSON response with error envelope', () => {
            const envelope = createErrorEnvelope('test-456', 'BAD_REQUEST', 'Invalid input');
            const response = createJSONResponse(envelope, 400);

            expect(response.status).toBe(400);
            expect(response.headers.get('content-type')).toBe('application/json');
            expect(response.headers.get('x-request-id')).toBe('test-456');
        });

        it('should include custom headers', () => {
            const envelope = createSuccessEnvelope('test-789', { data: 'test' });
            const response = createJSONResponse(envelope, 200, {
                'x-cache': 'HIT',
                'x-custom': 'value'
            });

            expect(response.headers.get('x-cache')).toBe('HIT');
            expect(response.headers.get('x-custom')).toBe('value');
        });

        it('should map error codes to HTTP status correctly', () => {
            expect(getHttpStatusFromErrorCode('BAD_REQUEST')).toBe(400);
            expect(getHttpStatusFromErrorCode('UNAUTHORIZED')).toBe(401);
            expect(getHttpStatusFromErrorCode('FORBIDDEN')).toBe(403);
            expect(getHttpStatusFromErrorCode('NOT_FOUND')).toBe(404);
            expect(getHttpStatusFromErrorCode('RATE_LIMITED')).toBe(429);
            expect(getHttpStatusFromErrorCode('INTERNAL_ERROR')).toBe(500);
            expect(getHttpStatusFromErrorCode('BAD_GATEWAY')).toBe(502);
            expect(getHttpStatusFromErrorCode('SERVICE_UNAVAILABLE')).toBe(503);
            expect(getHttpStatusFromErrorCode('CIRCUIT_BREAKER_OPEN')).toBe(503);
            expect(getHttpStatusFromErrorCode('UNKNOWN_CODE')).toBe(500); // fallback
        });
    });
});

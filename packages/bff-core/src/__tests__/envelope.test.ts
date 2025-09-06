import { describe, it, expect } from 'vitest';
import { createSuccessEnvelope, createErrorEnvelope, isSuccessEnvelope, isErrorEnvelope } from '../contracts/envelope';

describe('Envelope Functions', () => {
    describe('createSuccessEnvelope', () => {
        it('should create a success envelope with data', () => {
            const result = createSuccessEnvelope('test-123', { items: [] });

            expect(result).toEqual({
                rid: 'test-123',
                status: 'ok',
                data: { items: [] }
            });
        });

        it('should create a success envelope with meta', () => {
            const result = createSuccessEnvelope('test-456', { count: 5 }, { cache: 'HIT' });

            expect(result).toEqual({
                rid: 'test-456',
                status: 'ok',
                data: { count: 5 },
                meta: { cache: 'HIT' }
            });
        });
    });

    describe('createErrorEnvelope', () => {
        it('should create an error envelope with basic error', () => {
            const result = createErrorEnvelope('test-789', 'BAD_REQUEST', 'Invalid input');

            expect(result).toEqual({
                rid: 'test-789',
                status: 'error',
                error: {
                    code: 'BAD_REQUEST',
                    message: 'Invalid input'
                }
            });
        });

        it('should create an error envelope with details and retry after', () => {
            const result = createErrorEnvelope(
                'test-999',
                'RATE_LIMITED',
                'Too many requests',
                { limit: 100 },
                60
            );

            expect(result).toEqual({
                rid: 'test-999',
                status: 'error',
                error: {
                    code: 'RATE_LIMITED',
                    message: 'Too many requests',
                    details: { limit: 100 },
                    retryAfter: 60
                }
            });
        });
    });

    describe('type guards', () => {
        it('should identify success envelopes correctly', () => {
            const success = createSuccessEnvelope('test', { data: 'test' });
            const error = createErrorEnvelope('test', 'INTERNAL_ERROR', 'Error');

            expect(isSuccessEnvelope(success)).toBe(true);
            expect(isSuccessEnvelope(error)).toBe(false);
        });

        it('should identify error envelopes correctly', () => {
            const success = createSuccessEnvelope('test', { data: 'test' });
            const error = createErrorEnvelope('test', 'INTERNAL_ERROR', 'Error');

            expect(isErrorEnvelope(error)).toBe(true);
            expect(isErrorEnvelope(success)).toBe(false);
        });
    });
});

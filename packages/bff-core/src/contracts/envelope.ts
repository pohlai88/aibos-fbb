import type { Envelope, SuccessEnvelope, ErrorEnvelope, ERROR_CODES } from '@aibos/bff-types';

// Envelope factory functions - SSOT implementation
export function createSuccessEnvelope<T>(
    rid: string,
    data: T,
    meta?: SuccessEnvelope<T>['meta']
): SuccessEnvelope<T> {
    const envelope: SuccessEnvelope<T> = {
        rid,
        status: 'ok',
        data,
    };

    if (meta !== undefined) {
        envelope.meta = meta;
    }

    return envelope;
}

export function createErrorEnvelope(
    rid: string,
    code: keyof typeof ERROR_CODES,
    message: string,
    details?: unknown,
    retryAfter?: number,
    meta?: ErrorEnvelope['meta']
): ErrorEnvelope {
    const error: ErrorEnvelope['error'] = {
        code,
        message,
    };

    if (details !== undefined) {
        error.details = details;
    }

    if (retryAfter !== undefined) {
        error.retryAfter = retryAfter;
    }

    const envelope: ErrorEnvelope = {
        rid,
        status: 'error',
        error,
    };

    if (meta !== undefined) {
        envelope.meta = meta;
    }

    return envelope;
}

export function isSuccessEnvelope<T>(envelope: Envelope<T>): envelope is SuccessEnvelope<T> {
    return envelope.status === 'ok';
}

export function isErrorEnvelope(envelope: Envelope): envelope is ErrorEnvelope {
    return envelope.status === 'error';
}

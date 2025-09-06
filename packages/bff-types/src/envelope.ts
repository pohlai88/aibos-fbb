// Canonical envelope - NEVER modify without version bump (SSOT)
export interface SuccessEnvelope<T = unknown> {
    rid: string;                    // Request ID for tracing
    status: 'ok';                   // Success indicator
    data: T;                        // Response payload
    meta?: {
        cache?: 'HIT' | 'MISS' | 'STALE';
        pagination?: {
            total?: number;
            nextOffset?: string;
            hasMore?: boolean;
        };
        performance?: {
            duration: number;           // Total request duration in ms
            upstream: number;           // Upstream request duration in ms
        };
    };
}

export interface ErrorEnvelope {
    rid: string;                    // Request ID for tracing
    status: 'error';               // Error indicator
    error: {
        code: string;                // Machine-readable error code
        message: string;             // Human-readable message
        details?: unknown;           // Additional error context
        retryAfter?: number;         // Retry delay in seconds
    };
    meta?: {
        performance?: {
            duration: number;           // Total request duration in ms
            upstream: number;           // Upstream request duration in ms
        };
    };
}

export type Envelope<T = unknown> = SuccessEnvelope<T> | ErrorEnvelope;

// Error codes taxonomy - Single Source of Truth
export const ERROR_CODES = {
    // Client errors (4xx)
    BAD_REQUEST: 'BAD_REQUEST',
    UNAUTHORIZED: 'UNAUTHORIZED',
    FORBIDDEN: 'FORBIDDEN',
    NOT_FOUND: 'NOT_FOUND',
    METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
    RATE_LIMITED: 'RATE_LIMITED',
    PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',

    // Server errors (5xx)
    INTERNAL_ERROR: 'INTERNAL_ERROR',
    BAD_GATEWAY: 'BAD_GATEWAY',
    SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
    GATEWAY_TIMEOUT: 'GATEWAY_TIMEOUT',

    // BFF specific errors
    UPSTREAM_ERROR: 'UPSTREAM_ERROR',
    CIRCUIT_BREAKER_OPEN: 'CIRCUIT_BREAKER_OPEN',
    BULKHEAD_FULL: 'BULKHEAD_FULL',
    CONTRACT_VIOLATION: 'CONTRACT_VIOLATION',
    IDEMPOTENCY_KEY_REUSE: 'IDEMPOTENCY_KEY_REUSE'
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

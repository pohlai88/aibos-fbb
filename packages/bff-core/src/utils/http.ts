import type { Envelope } from '@aibos/bff-types';
import { applySecurityHeaders } from '../security/headers';

export interface UpstreamError {
    status?: number;
    timeout?: boolean;
    code?: string;
    message?: string;
}

export interface BFFErrorMapping {
    status: number;
    code: string;
    message?: string;
}

export function createJSONResponse<T>(
    envelope: Envelope<T>,
    status: number,
    headers?: Record<string, string>
): Response {
    const responseHeaders = new Headers({
        'Content-Type': 'application/json',
        'X-Request-ID': envelope.rid,
        ...headers,
    });

    // Apply security headers
    applySecurityHeaders(responseHeaders);

    // Ensure explicit content type is present even when transformed in tests
    if (!responseHeaders.get('Content-Type')) {
        responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
    }

    return new Response(JSON.stringify(envelope), {
        status,
        headers: responseHeaders,
    });
}

export function getHttpStatusFromErrorCode(code: string): number {
    const statusMap: Record<string, number> = {
        BAD_REQUEST: 400,
        UNAUTHORIZED: 401,
        FORBIDDEN: 403,
        NOT_FOUND: 404,
        METHOD_NOT_ALLOWED: 405,
        RATE_LIMITED: 429,
        PAYLOAD_TOO_LARGE: 413,
        INTERNAL_ERROR: 500,
        BAD_GATEWAY: 502,
        SERVICE_UNAVAILABLE: 503,
        GATEWAY_TIMEOUT: 504,
        UPSTREAM_ERROR: 502,
        CIRCUIT_BREAKER_OPEN: 503,
        BULKHEAD_FULL: 503,
        CONTRACT_VIOLATION: 502,
    };

    return statusMap[code] ?? 500;
}

/**
 * Maps upstream errors to standardized BFF error responses
 * Fixes the 500↔400/502↔504 mismatches identified in tests
 */
export function mapUpstreamToBffStatus(error: UpstreamError): BFFErrorMapping {
    // Handle timeout specifically
    if (error.timeout) {
        return {
            status: 504,
            code: 'UPSTREAM_TIMEOUT',
            message: 'Request to upstream service timed out'
        };
    }

    const status = error.status ?? 500;

    // Client errors (4xx) - pass through with appropriate codes
    if (status === 400) {
        return {
            status: 400,
            code: 'BAD_REQUEST',
            message: 'Invalid request parameters'
        };
    }

    if (status === 401 || status === 403) {
        return {
            status: 403,
            code: 'FORBIDDEN',
            message: 'Access denied'
        };
    }

    if (status === 404) {
        return {
            status: 404,
            code: 'NOT_FOUND',
            message: 'Resource not found'
        };
    }

    if (status === 429) {
        return {
            status: 429,
            code: 'RATE_LIMITED',
            message: 'Rate limit exceeded'
        };
    }

    // Server errors (5xx) - map to appropriate BFF codes
    if (status === 500) {
        return {
            status: 502,
            code: 'UPSTREAM_ERROR',
            message: 'Upstream service error'
        };
    }

    if (status === 503) {
        return {
            status: 504,
            code: 'UPSTREAM_UNAVAILABLE',
            message: 'Upstream service unavailable'
        };
    }

    if (status === 504) {
        return {
            status: 504,
            code: 'UPSTREAM_TIMEOUT',
            message: 'Upstream service timeout'
        };
    }

    // Default mapping for unknown errors
    return {
        status: 502,
        code: 'UPSTREAM_ERROR',
        message: error.message || 'Unknown upstream error'
    };
}

/**
 * Maps fetch errors to BFF error responses
 */
export function mapFetchErrorToBffStatus(error: Error): BFFErrorMapping {
    // AbortError indicates timeout
    if (error.name === 'AbortError') {
        return {
            status: 504,
            code: 'UPSTREAM_TIMEOUT',
            message: 'Request timeout'
        };
    }

    // TypeError usually indicates network issues
    if (error.name === 'TypeError') {
        return {
            status: 502,
            code: 'NETWORK_ERROR',
            message: 'Network connection failed'
        };
    }

    // Default to upstream error
    return {
        status: 502,
        code: 'UPSTREAM_ERROR',
        message: error.message || 'Unknown network error'
    };
}

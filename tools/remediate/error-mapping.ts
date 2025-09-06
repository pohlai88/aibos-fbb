/**
 * Upstream to BFF Error Mapping
 * Standardizes error status codes and messages across the BFF
 */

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

    if (status === 401) {
        return {
            status: 403,
            code: 'FORBIDDEN',
            message: 'Authentication required'
        };
    }

    if (status === 403) {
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

    if (status === 409) {
        return {
            status: 409,
            code: 'CONFLICT',
            message: 'Resource conflict'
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

    if (status === 502) {
        return {
            status: 502,
            code: 'UPSTREAM_ERROR',
            message: 'Bad gateway'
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

/**
 * Creates standardized error response for JSON APIs
 */
export function createBFFErrorResponse(
    requestId: string,
    error: UpstreamError | Error,
    additionalDetails?: Record<string, unknown>
): { status: number; body: any } {
    let mapping: BFFErrorMapping;

    if (error instanceof Error) {
        mapping = mapFetchErrorToBffStatus(error);
    } else {
        mapping = mapUpstreamToBffStatus(error);
    }

    const body = {
        error: {
            code: mapping.code,
            message: mapping.message || 'An error occurred',
            ...(additionalDetails && { details: additionalDetails })
        },
        meta: {
            requestId,
            timestamp: new Date().toISOString()
        }
    };

    return {
        status: mapping.status,
        body
    };
}

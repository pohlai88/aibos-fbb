/**
 * Result Pattern Implementation
 * Consistent error handling without exceptions
 */

/**
 * Result type for operations that can succeed or fail
 */
export type Result<T, E = Error> =
    | { success: true; data: T }
    | { success: false; error: E };

/**
 * Structured service error with code and context
 */
export class ServiceError extends Error {
    public readonly code: string;
    public readonly context?: Record<string, unknown>;
    public readonly statusCode?: number;

    constructor(
        code: string,
        message: string,
        context?: Record<string, unknown>,
        statusCode?: number
    ) {
        super(message);
        this.name = 'ServiceError';
        this.code = code;
        this.context = context;
        this.statusCode = statusCode;
    }
}

/**
 * Create a successful result
 */
export function success<T>(data: T): Result<T, never> {
    return { success: true, data };
}

/**
 * Create a failed result
 */
export function failure<E>(error: E): Result<never, E> {
    return { success: false, error };
}

/**
 * Create a failed result from an error
 */
export function fromError(error: unknown, code: string = 'UNKNOWN_ERROR'): Result<never, ServiceError> {
    if (error instanceof ServiceError) {
        return failure(error);
    }

    if (error instanceof Error) {
        return failure(new ServiceError(code, error.message, { originalError: error.name }));
    }

    return failure(new ServiceError(code, 'Unknown error occurred', { error }));
}

/**
 * Wrap a promise to return a Result instead of throwing
 */
export async function wrapAsync<T>(
    promise: Promise<T>,
    errorCode: string = 'ASYNC_ERROR'
): Promise<Result<T, ServiceError>> {
    try {
        const data = await promise;
        return success(data);
    } catch (error) {
        return fromError(error, errorCode);
    }
}

/**
 * Wrap a synchronous function to return a Result instead of throwing
 */
export function wrapSync<T>(
    fn: () => T,
    errorCode: string = 'SYNC_ERROR'
): Result<T, ServiceError> {
    try {
        const data = fn();
        return success(data);
    } catch (error) {
        return fromError(error, errorCode);
    }
}

/**
 * Chain operations on Results (flatMap/bind)
 */
export function chain<T, U, E>(
    result: Result<T, E>,
    fn: (data: T) => Result<U, E>
): Result<U, E> {
    if (!result.success) {
        return result;
    }
    return fn(result.data);
}

/**
 * Map over the success value of a Result
 */
export function map<T, U, E>(
    result: Result<T, E>,
    fn: (data: T) => U
): Result<U, E> {
    if (!result.success) {
        return result;
    }
    return success(fn(result.data));
}

/**
 * Map over the error value of a Result
 */
export function mapError<T, E, F>(
    result: Result<T, E>,
    fn: (error: E) => F
): Result<T, F> {
    if (result.success) {
        return result;
    }
    return failure(fn(result.error));
}

/**
 * Combine multiple Results - all must succeed
 */
export function combine<T extends readonly unknown[], E>(
    results: { [K in keyof T]: Result<T[K], E> }
): Result<T, E> {
    const values: unknown[] = [];

    for (const result of results) {
        if (!result.success) {
            return result;
        }
        values.push(result.data);
    }

    return success(values as unknown as T);
}

/**
 * Get the value from a Result or throw if it failed
 */
export function unwrap<T, E>(result: Result<T, E>): T {
    if (!result.success) {
        if (result.error instanceof Error) {
            throw result.error;
        }
        throw new Error(`Result failed: ${result.error}`);
    }
    return result.data;
}

/**
 * Get the value from a Result or return a default
 */
export function unwrapOr<T, E>(result: Result<T, E>, defaultValue: T): T {
    if (!result.success) {
        return defaultValue;
    }
    return result.data;
}

/**
 * Check if a Result is successful
 */
export function isSuccess<T, E>(result: Result<T, E>): result is { success: true; data: T } {
    return result.success;
}

/**
 * Check if a Result is a failure
 */
export function isFailure<T, E>(result: Result<T, E>): result is { success: false; error: E } {
    return !result.success;
}

/**
 * HTTP status code mapping for ServiceErrors
 */
export function getHttpStatusCode(error: ServiceError): number {
    if (error.statusCode) {
        return error.statusCode;
    }

    // Default mappings based on error codes
    switch (error.code) {
        case 'VALIDATION_ERROR':
        case 'INVALID_INPUT':
            return 400;
        case 'UNAUTHORIZED':
        case 'AUTH_FAILED':
            return 401;
        case 'FORBIDDEN':
        case 'ACCESS_DENIED':
            return 403;
        case 'NOT_FOUND':
        case 'RESOURCE_NOT_FOUND':
            return 404;
        case 'CONFLICT':
        case 'DUPLICATE_RESOURCE':
            return 409;
        case 'RATE_LIMITED':
            return 429;
        case 'TIMEOUT':
        case 'CIRCUIT_BREAKER_OPEN':
            return 504;
        case 'SERVICE_UNAVAILABLE':
        case 'UPSTREAM_ERROR':
            return 503;
        default:
            return 500;
    }
}

/**
 * Convert ServiceError to HTTP response data
 */
export function errorToHttpResponse(error: ServiceError, requestId: string) {
    return {
        status: getHttpStatusCode(error),
        body: {
            rid: requestId,
            status: 'error' as const,
            error: {
                code: error.code,
                message: error.message,
                ...(error.context && { details: error.context })
            },
            timestamp: new Date().toISOString()
        }
    };
}

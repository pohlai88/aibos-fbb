/**
 * HTTP Protocol Security and Normalization
 * Handles edge cases in HTTP/1.1 and HTTP/2 protocol semantics
 */

const COMMA_SEPARATED_HEADERS = new Set([
    "accept",
    "accept-charset",
    "accept-encoding",
    "accept-language",
    "cache-control",
    "connection",
    "cookie",
    "pragma",
    "upgrade",
    "via",
    "warning",
    // Note: x-custom is NOT comma-separated
]);

const MAX_HEADER_COUNT = 100;
const MAX_HEADER_SIZE = 8192; // 8KB per header
const MAX_TOTAL_HEADER_SIZE = 65536; // 64KB total

export class HTTPProtocolSecurity {
    /**
     * Normalize and merge duplicate headers deterministically
     * Handles HTTP/2 to HTTP/1.1 downgrade scenarios
     */
    static normalizeHeaders(headers: Headers): Headers {
        const normalized = new Headers();
        const merged = new Map<string, string[]>();
        let totalSize = 0;
        let headerCount = 0;

        // Group duplicate headers
        for (const [name, value] of headers.entries()) {
            headerCount++;

            // Enforce limits
            if (headerCount > MAX_HEADER_COUNT) {
                throw new HTTPProtocolError("TOO_MANY_HEADERS", {
                    limit: MAX_HEADER_COUNT,
                    actual: headerCount,
                });
            }

            if (value.length > MAX_HEADER_SIZE) {
                throw new HTTPProtocolError("HEADER_TOO_LARGE", {
                    header: name,
                    limit: MAX_HEADER_SIZE,
                    actual: value.length,
                });
            }

            totalSize += name.length + value.length + 4; // +4 for ": \r\n"
            if (totalSize > MAX_TOTAL_HEADER_SIZE) {
                throw new HTTPProtocolError("HEADERS_TOO_LARGE", {
                    limit: MAX_TOTAL_HEADER_SIZE,
                    actual: totalSize,
                });
            }

            const key = name.toLowerCase();
            if (!merged.has(key)) merged.set(key, []);
            const values = merged.get(key);
            if (values) {
                values.push(value);
            }
        }

        // Merge according to HTTP spec
        for (const [name, values] of merged.entries()) {
            if (COMMA_SEPARATED_HEADERS.has(name)) {
                // Headers that can be comma-separated
                normalized.set(name, values.join(", "));
            } else {
                // Headers that cannot be merged - use first value
                const firstValue = values[0];
                if (firstValue) {
                    normalized.set(name, firstValue);
                }

                // Log warning for multiple values (but only in development)
                if (values.length > 1 && process.env['NODE_ENV'] !== 'test') {
                    console.warn(`Duplicate header '${name}' found, using first value`, {
                        values,
                        action: "using_first_value",
                    });
                }
            }
        }

        return normalized;
    }

    /**
     * Validate HTTP method and return safe handling strategy
     */
    static validateMethod(method: string): MethodValidationResult {
        const upperMethod = method.toUpperCase();

        switch (upperMethod) {
            case "GET":
            case "POST":
            case "PUT":
            case "DELETE":
                return { allowed: true, method: upperMethod };

            case "HEAD":
                return {
                    allowed: true,
                    method: "GET", // Treat HEAD as GET, strip body in response
                    stripBody: true,
                };

            case "OPTIONS":
                return {
                    allowed: true,
                    method: "OPTIONS",
                    corsPreflightOnly: true,
                };

            case "TRACE":
                // TRACE is dangerous - always reject
                return {
                    allowed: false,
                    error: "METHOD_NOT_ALLOWED",
                    safeResponse: this.createMethodNotAllowedResponse([
                        "GET",
                        "POST",
                        "PUT",
                        "DELETE",
                        "HEAD",
                        "OPTIONS",
                    ]),
                };

            default:
                // Unknown methods - reject safely
                return {
                    allowed: false,
                    error: "METHOD_NOT_ALLOWED",
                    safeResponse: this.createMethodNotAllowedResponse([
                        "GET",
                        "POST",
                        "PUT",
                        "DELETE",
                        "HEAD",
                        "OPTIONS",
                    ]),
                };
        }
    }

    private static createMethodNotAllowedResponse(
        allowedMethods: string[]
    ): Response {
        return new Response(
            JSON.stringify({
                error: {
                    code: "METHOD_NOT_ALLOWED",
                    message: "HTTP method not allowed",
                    details: {
                        allowedMethods,
                    },
                },
            }),
            {
                status: 405,
                headers: {
                    "Content-Type": "application/json",
                    Allow: allowedMethods.join(", "),
                    "X-Content-Type-Options": "nosniff",
                },
            }
        );
    }

    /**
     * Protect against chunked body parsing attacks
     */
    static validateChunkedBody(request: Request): void {
        const transferEncoding = request.headers.get("transfer-encoding");
        const contentLength = request.headers.get("content-length");

        // Reject conflicting Transfer-Encoding and Content-Length
        if (transferEncoding && contentLength) {
            throw new HTTPProtocolError("CONFLICTING_BODY_HEADERS", {
                transferEncoding,
                contentLength,
                message: "Cannot have both Transfer-Encoding and Content-Length",
            });
        }

        // If chunked, validate no Content-Length
        if (transferEncoding?.toLowerCase().includes("chunked") && contentLength) {
            throw new HTTPProtocolError("CHUNKED_WITH_CONTENT_LENGTH", {
                message: "Chunked encoding cannot have Content-Length header",
            });
        }
    }

    /**
     * Validate request against protocol security requirements
     */
    static validateRequest(request: Request): {
        normalizedHeaders: Headers;
        validatedMethod: MethodValidationResult;
    } {
        // Validate and normalize headers
        const normalizedHeaders = this.normalizeHeaders(request.headers);

        // Validate HTTP method
        const validatedMethod = this.validateMethod(request.method);

        // Validate body headers if present
        this.validateChunkedBody(request);

        return {
            normalizedHeaders,
            validatedMethod
        };
    }
}

interface MethodValidationResult {
    allowed: boolean;
    method?: string;
    stripBody?: boolean;
    corsPreflightOnly?: boolean;
    error?: string;
    safeResponse?: Response;
}

export class HTTPProtocolError extends Error {
    constructor(
        public code: string,
        public details: Record<string, unknown>
    ) {
        super(`HTTP Protocol Error: ${code}`);
        this.name = "HTTPProtocolError";
    }
}

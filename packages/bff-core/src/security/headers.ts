/**
 * Header injection protection and safe header utilities
 * Prevents CRLF injection and other header-based attacks
 */

/**
 * Detect and prevent header injection attacks
 */
export function sanitizeHeaderValue(value: string): string {
    // Check for CRLF injection attempts
    if (/[\r\n]/.test(value)) {
        throw new Error('HEADER_INJECTION: CRLF characters detected in header value');
    }

    // Check for null bytes
    if (value.includes('\0')) {
        throw new Error('HEADER_INJECTION: Null byte detected in header value');
    }

    // Trim whitespace and return
    return value.trim();
}

/**
 * Safely set a header with validation
 */
export function setSafeHeader(headers: Headers, name: string, value: string): void {
    const sanitizedValue = sanitizeHeaderValue(value);
    headers.set(name, sanitizedValue);
}

/**
 * Safely append a header with validation
 */
export function appendSafeHeader(headers: Headers, name: string, value: string): void {
    const sanitizedValue = sanitizeHeaderValue(value);
    headers.append(name, sanitizedValue);
}

/**
 * Apply comprehensive security headers
 */
export function applySecurityHeaders(headers: Headers): Headers {
  // Prevent MIME type sniffing
  headers.set('X-Content-Type-Options', 'nosniff');
  
  // Prevent clickjacking
  headers.set('X-Frame-Options', 'DENY');
  
  // Control referrer information
  headers.set('Referrer-Policy', 'no-referrer');
  
  // Disable dangerous browser features
  headers.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=()');
  
  // Content Security Policy (adjust as needed)
  headers.set(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none';"
  );
  
  // Prevent XSS (for HTML responses)
  headers.set('X-XSS-Protection', '1; mode=block');
  
  // Force HTTPS (if serving over HTTPS)
  if (process.env['NODE_ENV'] === 'production') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  
  return headers;
}

/**
 * Sanitize inbound headers from requests
 */
export function sanitizeInboundHeaders(headers: Headers): Headers {
  const sanitized = new Headers();
  
  // Only allow safe headers through
  const allowedHeaders = [
    'content-type', 'authorization', 'accept', 'accept-language',
    'cache-control', 'if-none-match', 'if-match', 'idempotency-key'
  ];
  
  for (const [name, value] of headers.entries()) {
    if (allowedHeaders.includes(name.toLowerCase())) {
      try {
        setSafeHeader(sanitized, name, value);
      } catch {
        // Skip invalid headers
      }
    }
  }
  
  return sanitized;
}

/**
 * Sanitize outbound headers for upstream requests
 */
export function sanitizeOutboundHeaders(headers: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  
  for (const [name, value] of Object.entries(headers)) {
    try {
      const safeName = validateHeaderName(name);
      const safeValue = sanitizeHeaderValue(value);
      sanitized[safeName] = safeValue;
    } catch {
      // Skip invalid headers
    }
  }
  
  return sanitized;
}

/**
 * Apply CORS headers safely
 */
export function applyCORSHeaders(
    headers: Headers,
    origin?: string,
    allowedOrigins: string[] = ['*']
): void {
    if (allowedOrigins.includes('*')) {
        headers.set('Access-Control-Allow-Origin', '*');
    } else if (origin && allowedOrigins.includes(origin)) {
        setSafeHeader(headers, 'Access-Control-Allow-Origin', origin);
        headers.set('Vary', 'Origin');
    }

    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Idempotency-Key');
    headers.set('Access-Control-Max-Age', '86400'); // 24 hours
}

/**
 * Validate header name to prevent injection
 */
export function validateHeaderName(name: string): string {
    // Header names should only contain ASCII letters, digits, and hyphens
    if (!/^[a-zA-Z0-9\-]+$/.test(name)) {
        throw new Error(`INVALID_HEADER_NAME: ${name}`);
    }

    return name.toLowerCase();
}

/**
 * Safe header builder class
 */
export class SafeHeaders {
    private headers = new Headers();

    set(name: string, value: string): this {
        const safeName = validateHeaderName(name);
        const safeValue = sanitizeHeaderValue(value);
        this.headers.set(safeName, safeValue);
        return this;
    }

    append(name: string, value: string): this {
        const safeName = validateHeaderName(name);
        const safeValue = sanitizeHeaderValue(value);
        this.headers.append(safeName, safeValue);
        return this;
    }

    applySecurity(): this {
        applySecurityHeaders(this.headers);
        return this;
    }

    applyCORS(origin?: string, allowedOrigins?: string[]): this {
        applyCORSHeaders(this.headers, origin, allowedOrigins);
        return this;
    }

    build(): Headers {
        return new Headers(this.headers);
    }
}

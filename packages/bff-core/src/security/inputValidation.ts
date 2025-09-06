/**
 * Enhanced Input Validation and Security Scanning
 * Comprehensive input validation for production security
 */

export interface ValidationConfig {
    maxPayloadSize: number;
    maxQueryParams: number;
    maxHeaderSize: number;
    enableXSSProtection: boolean;
    enableSQLInjectionProtection: boolean;
    enablePathTraversalProtection: boolean;
    enableCommandInjectionProtection: boolean;
}

export interface ValidationResult {
    isValid: boolean;
    errors: string[];
    warnings: string[];
    sanitized?: any;
}

/**
 * Input Validator
 */
export class InputValidator {
    private config: ValidationConfig;

    constructor(config: ValidationConfig) {
        this.config = config;
    }

    /**
     * Validate request payload
     */
    async validatePayload(request: Request): Promise<ValidationResult> {
        const errors: string[] = [];
        const warnings: string[] = [];

        try {
            // Check content length
            const contentLength = request.headers.get('Content-Length');
            if (contentLength && parseInt(contentLength, 10) > this.config.maxPayloadSize) {
                errors.push(`Payload size ${contentLength} exceeds maximum ${this.config.maxPayloadSize}`);
                return { isValid: false, errors, warnings };
            }

            // Check content type
            const contentType = request.headers.get('Content-Type') || '';
            if (!this.isValidContentType(contentType)) {
                errors.push(`Invalid content type: ${contentType}`);
                return { isValid: false, errors, warnings };
            }

            // Parse and validate body
            let body: any = null;
            if (request.body && contentType.includes('application/json')) {
                try {
                    const text = await request.text();
                    body = JSON.parse(text);

                    // Validate JSON structure
                    const jsonValidation = this.validateJSONStructure(body);
                    errors.push(...jsonValidation.errors);
                    warnings.push(...jsonValidation.warnings);

                } catch (error) {
                    errors.push('Invalid JSON payload');
                    return { isValid: false, errors, warnings };
                }
            }

            return {
                isValid: errors.length === 0,
                errors,
                warnings,
                sanitized: body
            };
        } catch (error) {
            errors.push(`Payload validation failed: ${error}`);
            return { isValid: false, errors, warnings };
        }
    }

    /**
     * Validate URL parameters
     */
    validateURLParams(url: URL): ValidationResult {
        const errors: string[] = [];
        const warnings: string[] = [];

        // Check parameter count
        const paramCount = Array.from(url.searchParams.keys()).length;
        if (paramCount > this.config.maxQueryParams) {
            errors.push(`Too many query parameters: ${paramCount} exceeds maximum ${this.config.maxQueryParams}`);
        }

        // Validate each parameter
        for (const [key, value] of url.searchParams.entries()) {
            // Check for path traversal
            if (this.config.enablePathTraversalProtection && this.containsPathTraversal(value)) {
                errors.push(`Path traversal detected in parameter '${key}': ${value}`);
            }

            // Check for XSS
            if (this.config.enableXSSProtection && this.containsXSS(value)) {
                warnings.push(`Potential XSS in parameter '${key}': ${value}`);
            }

            // Check for SQL injection
            if (this.config.enableSQLInjectionProtection && this.containsSQLInjection(value)) {
                errors.push(`SQL injection detected in parameter '${key}': ${value}`);
            }

            // Check for command injection
            if (this.config.enableCommandInjectionProtection && this.containsCommandInjection(value)) {
                errors.push(`Command injection detected in parameter '${key}': ${value}`);
            }
        }

        return {
            isValid: errors.length === 0,
            errors,
            warnings
        };
    }

    /**
     * Validate request headers
     */
    validateHeaders(request: Request): ValidationResult {
        const errors: string[] = [];
        const warnings: string[] = [];

        // Check header size
        let totalHeaderSize = 0;
        for (const [name, value] of request.headers.entries()) {
            totalHeaderSize += name.length + value.length + 4; // +4 for ": " and "\r\n"

            // Check for header injection
            if (value.includes('\n') || value.includes('\r')) {
                errors.push(`Header injection detected in '${name}': contains newline characters`);
            }

            // Check for suspicious headers
            if (this.isSuspiciousHeader(name, value)) {
                warnings.push(`Suspicious header detected: ${name}: ${value}`);
            }
        }

        if (totalHeaderSize > this.config.maxHeaderSize) {
            errors.push(`Total header size ${totalHeaderSize} exceeds maximum ${this.config.maxHeaderSize}`);
        }

        return {
            isValid: errors.length === 0,
            errors,
            warnings
        };
    }

    /**
     * Check if content type is valid
     */
    private isValidContentType(contentType: string): boolean {
        const allowedTypes = [
            'application/json',
            'application/x-www-form-urlencoded',
            'multipart/form-data',
            'text/plain'
        ];

        return allowedTypes.some(type => contentType.startsWith(type)) || contentType === '';
    }

    /**
     * Validate JSON structure
     */
    private validateJSONStructure(obj: any): ValidationResult {
        const errors: string[] = [];
        const warnings: string[] = [];

        // Check for dangerous properties
        if (this.containsDangerousProperties(obj)) {
            errors.push('JSON contains dangerous properties');
        }

        // Check for prototype pollution
        if (this.containsPrototypePollution(obj)) {
            errors.push('JSON contains prototype pollution attempt');
        }

        // Check for excessive nesting
        if (this.getNestedDepth(obj) > 10) {
            warnings.push('JSON has excessive nesting depth');
        }

        return { isValid: errors.length === 0, errors, warnings };
    }

    /**
     * Check for path traversal patterns
     */
    private containsPathTraversal(value: string): boolean {
        const patterns = [
            /\.\.\//,
            /\.\.\\/,
            /%2e%2e%2f/i,
            /%2e%2e%5c/i,
            /\.\.%2f/i,
            /\.\.%5c/i
        ];

        return patterns.some(pattern => pattern.test(value));
    }

    /**
     * Check for XSS patterns
     */
    private containsXSS(value: string): boolean {
        const patterns = [
            /<script/i,
            /javascript:/i,
            /on\w+\s*=/i,
            /<iframe/i,
            /<object/i,
            /<embed/i,
            /expression\s*\(/i
        ];

        return patterns.some(pattern => pattern.test(value));
    }

    /**
     * Check for SQL injection patterns
     */
    private containsSQLInjection(value: string): boolean {
        const patterns = [
            /('|(\\')|(;)|(\\)|(\-\-)|(%27)|(%3B)|(%3D))/i,
            /(union|select|insert|delete|update|drop|create|alter|exec|execute)/i,
            /(\s|%20)+(or|and)(\s|%20)+/i,
            /\/\*.*\*\//,
            /xp_cmdshell/i
        ];

        return patterns.some(pattern => pattern.test(value));
    }

    /**
     * Check for command injection patterns
     */
    private containsCommandInjection(value: string): boolean {
        const patterns = [
            /[;&|`$(){}[\]]/,
            /(^|\s)(cat|ls|pwd|whoami|id|uname|wget|curl|nc|telnet|ssh)/i,
            /\$\{.*\}/,
            /`.*`/,
            /\$\(.*\)/
        ];

        return patterns.some(pattern => pattern.test(value));
    }

    /**
     * Check for suspicious headers
     */
    private isSuspiciousHeader(name: string, value: string): boolean {
        // Check for suspicious header names
        const suspiciousNames = ['x-forwarded-host', 'x-original-url', 'x-rewrite-url'];
        if (suspiciousNames.includes(name.toLowerCase())) {
            return true;
        }

        // Check for suspicious values
        if (value.length > 8192) return true; // Very long header values
        if (this.containsXSS(value)) return true;
        if (this.containsCommandInjection(value)) return true;

        return false;
    }

    /**
     * Check for dangerous JSON properties
     */
    private containsDangerousProperties(obj: any): boolean {
        if (typeof obj !== 'object' || obj === null) return false;

        const dangerousKeys = ['__proto__', 'constructor', 'prototype'];

        for (const key in obj) {
            if (dangerousKeys.includes(key)) return true;

            if (typeof obj[key] === 'object' && obj[key] !== null) {
                if (this.containsDangerousProperties(obj[key])) return true;
            }
        }

        return false;
    }

    /**
     * Check for prototype pollution
     */
    private containsPrototypePollution(obj: any): boolean {
        const jsonString = JSON.stringify(obj);
        const pollutionPatterns = [
            /"__proto__"/,
            /"constructor"/,
            /"prototype"/
        ];

        return pollutionPatterns.some(pattern => pattern.test(jsonString));
    }

    /**
     * Get nested depth of object
     */
    private getNestedDepth(obj: any, depth = 0): number {
        if (depth > 20) return depth; // Prevent stack overflow
        if (typeof obj !== 'object' || obj === null) return depth;

        let maxDepth = depth;
        for (const key in obj) {
            if (typeof obj[key] === 'object' && obj[key] !== null) {
                maxDepth = Math.max(maxDepth, this.getNestedDepth(obj[key], depth + 1));
            }
        }

        return maxDepth;
    }

    /**
     * Sanitize input string
     */
    sanitizeInput(input: string): string {
        return input
            .replace(/[<>'"&]/g, (match) => {
                const entities: Record<string, string> = {
                    '<': '&lt;',
                    '>': '&gt;',
                    '"': '&quot;',
                    "'": '&#x27;',
                    '&': '&amp;'
                };
                return entities[match] || match;
            })
            .replace(/javascript:/gi, 'javascript-blocked:')
            .replace(/data:/gi, 'data-blocked:');
    }
}

/**
 * Create input validator from environment
 */
export function createInputValidator(): InputValidator {
    const config: ValidationConfig = {
        maxPayloadSize: parseInt(process.env['MAX_PAYLOAD_SIZE'] || '10485760', 10), // 10MB
        maxQueryParams: parseInt(process.env['MAX_QUERY_PARAMS'] || '50', 10),
        maxHeaderSize: parseInt(process.env['MAX_HEADER_SIZE'] || '8192', 10), // 8KB
        enableXSSProtection: process.env['ENABLE_XSS_PROTECTION'] !== 'false',
        enableSQLInjectionProtection: process.env['ENABLE_SQL_INJECTION_PROTECTION'] !== 'false',
        enablePathTraversalProtection: process.env['ENABLE_PATH_TRAVERSAL_PROTECTION'] !== 'false',
        enableCommandInjectionProtection: process.env['ENABLE_COMMAND_INJECTION_PROTECTION'] !== 'false'
    };

    return new InputValidator(config);
}

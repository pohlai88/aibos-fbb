/**
 * PII and sensitive data redaction for logs and responses
 * Prevents accidental exposure of sensitive information
 */

/**
 * Common email pattern (RFC 5322 compliant)
 */
const EMAIL_PATTERN = /\b[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\b/gi;

/**
 * Phone number patterns (various formats)
 */
const PHONE_PATTERNS = [
    /\b(?:\+?1[-.\s]?)?(?:\([0-9]{3}\)|[0-9]{3})[-.\s]?[0-9]{3}[-.\s]?[0-9]{4}\b/g, // US format
    /\b(?:\+?[1-9]\d{0,3}[-.\s]?)?(?:\([0-9]{1,4}\)|[0-9]{1,4})[-.\s]?[0-9]{3,4}[-.\s]?[0-9]{3,4}\b/g, // International
    /\b\+?[0-9]{7,15}\b/g // Simple numeric
];

/**
 * Credit card patterns (basic detection)
 */
const CREDIT_CARD_PATTERNS = [
    /\b4[0-9]{12}(?:[0-9]{3})?\b/g, // Visa
    /\b5[1-5][0-9]{14}\b/g, // MasterCard
    /\b3[47][0-9]{13}\b/g, // American Express
    /\b3[0-9]{4}[\s-]?[0-9]{6}[\s-]?[0-9]{5}\b/g, // Diners Club
    /\b6(?:011|5[0-9]{2})[0-9]{12}\b/g // Discover
];

/**
 * Token and API key patterns
 */
const TOKEN_PATTERNS = [
    /(authorization|api[-_]?key|token|secret|password|passwd|pwd)["']?\s*[:=]\s*["']?([A-Za-z0-9\-\._~:/?#[\]@!$&'()*+,;=%]+)/gi,
    /Bearer\s+([A-Za-z0-9\-\._~:/?#[\]@!$&'()*+,;=%]+)/gi,
    /Basic\s+([A-Za-z0-9+/=]+)/gi
];

/**
 * Social Security Number (US)
 */
const SSN_PATTERN = /\b(?!000|666|9\d{2})\d{3}[-.\s]?(?!00)\d{2}[-.\s]?(?!0000)\d{4}\b/g;

/**
 * IP address patterns
 */
const IP_PATTERNS = [
    /\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b/g, // IPv4
    /\b(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\b/g // IPv6 (simplified)
];

/**
 * Redact email addresses
 */
export function redactEmails(text: string, replacement = '[REDACTED_EMAIL]'): string {
    return text.replace(EMAIL_PATTERN, replacement);
}

/**
 * Redact phone numbers
 */
export function redactPhones(text: string, replacement = '[REDACTED_PHONE]'): string {
    let result = text;
    for (const pattern of PHONE_PATTERNS) {
        result = result.replace(pattern, replacement);
    }
    return result;
}

/**
 * Redact credit card numbers
 */
export function redactCreditCards(text: string, replacement = '[REDACTED_CC]'): string {
    let result = text;
    for (const pattern of CREDIT_CARD_PATTERNS) {
        result = result.replace(pattern, replacement);
    }
    return result;
}

/**
 * Redact tokens and API keys
 */
export function redactTokens(text: string): string {
    let result = text;
    for (const pattern of TOKEN_PATTERNS) {
        result = result.replace(pattern, (match, key) => {
            return `${key}: [REDACTED_SECRET]`;
        });
    }
    return result;
}

/**
 * Redact SSN
 */
export function redactSSN(text: string, replacement = '[REDACTED_SSN]'): string {
    return text.replace(SSN_PATTERN, replacement);
}

/**
 * Redact IP addresses (optional - may be needed for debugging)
 */
export function redactIPs(text: string, replacement = '[REDACTED_IP]'): string {
    let result = text;
    for (const pattern of IP_PATTERNS) {
        result = result.replace(pattern, replacement);
    }
    return result;
}

/**
 * Comprehensive PII redaction
 */
export function redactPII(
    text: string,
    options: {
        emails?: boolean;
        phones?: boolean;
        creditCards?: boolean;
        tokens?: boolean;
        ssn?: boolean;
        ips?: boolean;
    } = {}
): string {
    const {
        emails = true,
        phones = true,
        creditCards = true,
        tokens = true,
        ssn = true,
        ips = false // IPs might be needed for debugging
    } = options;

    let result = text;

    if (emails) result = redactEmails(result);
    if (phones) result = redactPhones(result);
    if (creditCards) result = redactCreditCards(result);
    if (tokens) result = redactTokens(result);
    if (ssn) result = redactSSN(result);
    if (ips) result = redactIPs(result);

    return result;
}

/**
 * Safe logging utility that redacts PII from objects
 */
export function safeLog(data: unknown, options?: Parameters<typeof redactPII>[1]): unknown {
    try {
        const jsonString = JSON.stringify(data, null, 2);
        const redacted = redactPII(jsonString, options);
        return JSON.parse(redacted);
    } catch {
        return '[UNSERIALIZABLE_DATA]';
    }
}

/**
 * Redact sensitive fields from objects by key name
 */
export function redactSensitiveFields<T extends Record<string, any>>(
    obj: T,
    sensitiveFields: string[] = [
        'password', 'passwd', 'pwd', 'secret', 'token', 'key', 'auth',
        'authorization', 'cookie', 'session', 'csrf', 'api_key', 'apikey'
    ]
): T {
    const result = { ...obj } as any;

    for (const field of sensitiveFields) {
        if (field in result) {
            result[field] = '[REDACTED]';
        }

        // Check for case-insensitive matches
        const lowerField = field.toLowerCase();
        for (const key of Object.keys(result)) {
            if (key.toLowerCase().includes(lowerField)) {
                result[key] = '[REDACTED]';
            }
        }
    }

    return result as T;
}

/**
 * Create a logger wrapper that automatically redacts PII
 */
export function createSafeLogger(logger: { log: (level: string, message: string, data?: any) => void }) {
    return {
        info: (message: string, data?: any) =>
            logger.log('info', message, data ? safeLog(data) : undefined),
        warn: (message: string, data?: any) =>
            logger.log('warn', message, data ? safeLog(data) : undefined),
        error: (message: string, data?: any) =>
            logger.log('error', message, data ? safeLog(data) : undefined),
        debug: (message: string, data?: any) =>
            logger.log('debug', message, data ? safeLog(data) : undefined)
    };
}

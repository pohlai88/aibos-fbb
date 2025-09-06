/**
 * Unicode normalization and confusable character protection
 * Prevents Unicode-based attacks and ensures consistent text handling
 */

/**
 * Normalize string to NFC form (Canonical Decomposition, followed by Canonical Composition)
 */
export function normalizeNFC(input: string): string {
    return input.normalize('NFC');
}

/**
 * Normalize string to NFD form (Canonical Decomposition)
 */
export function normalizeNFD(input: string): string {
    return input.normalize('NFD');
}

/**
 * Common zero-width and invisible characters that can be used for attacks
 */
const ZERO_WIDTH_CHARS = /[\u200B-\u200D\u2060\uFEFF\u061C\u180E]/g;

/**
 * Homograph/confusable characters that look similar to ASCII
 */
const CONFUSABLE_PATTERNS = [
    // Cyrillic that looks like Latin
    /[а-я]/gi,  // Cyrillic letters that may look like Latin
    // Greek letters
    /[α-ω]/gi,
    // Mathematical symbols that look like letters
    /[∀-⋿]/g,
    // Fullwidth characters
    /[！-～]/g
];

/**
 * Remove zero-width and invisible characters
 */
export function removeInvisibleChars(input: string): string {
    return input.replace(ZERO_WIDTH_CHARS, '');
}

/**
 * Detect potentially confusable characters
 */
export function hasConfusableChars(input: string): boolean {
    return CONFUSABLE_PATTERNS.some(pattern => pattern.test(input));
}

/**
 * Scrub confusable characters (replace with underscore)
 */
export function scrubConfusables(input: string): string {
    let result = normalizeNFC(input);
    result = removeInvisibleChars(result);

    // Replace confusable patterns with underscores
    for (const pattern of CONFUSABLE_PATTERNS) {
        result = result.replace(pattern, '_');
    }

    return result;
}

/**
 * Safe string for use in identifiers (resource names, method names, etc.)
 */
export function makeSafeIdentifier(input: string): string {
    let safe = scrubConfusables(input);

    // Only allow alphanumeric, underscore, hyphen, dot, and space
    safe = safe.replace(/[^a-zA-Z0-9_\-. ]/g, '_');

    // Collapse multiple underscores
    safe = safe.replace(/_+/g, '_');

    // Trim underscores from start/end
    safe = safe.replace(/^_+|_+$/g, '');

    return safe;
}

/**
 * Validate that a string contains only safe ASCII characters
 */
export function isASCIISafe(input: string): boolean {
    // Only printable ASCII characters (32-126) plus common whitespace
    return /^[\x20-\x7E\t\n\r]*$/.test(input);
}

/**
 * Convert string to safe ASCII, replacing non-ASCII with placeholders
 */
export function toSafeASCII(input: string, placeholder = '?'): string {
    return input.replace(/[^\x20-\x7E\t\n\r]/g, placeholder);
}

/**
 * Comprehensive Unicode safety check and normalization
 */
export function sanitizeUnicode(
    input: string,
    options: {
        allowNonASCII?: boolean;
        removeInvisible?: boolean;
        scrubConfusables?: boolean;
        maxLength?: number;
    } = {}
): string {
    const {
        allowNonASCII = true,
        removeInvisible = true,
        scrubConfusables: shouldScrub = true,
        maxLength = 1000
    } = options;

    let result = normalizeNFC(input);

    // Truncate if too long
    if (result.length > maxLength) {
        result = result.slice(0, maxLength);
    }

    // Remove invisible characters
    if (removeInvisible) {
        result = removeInvisibleChars(result);
    }

    // Scrub confusables
    if (shouldScrub) {
        result = scrubConfusables(result);
    }

    // Convert to ASCII if required
    if (!allowNonASCII) {
        result = toSafeASCII(result);
    }

    return result;
}

/**
 * Validate input for security-sensitive contexts (resource names, etc.)
 */
export function validateSecureInput(input: string): { valid: boolean; reason?: string } {
    // Check for invisible characters
    if (ZERO_WIDTH_CHARS.test(input)) {
        return { valid: false, reason: 'Contains invisible characters' };
    }

    // Check for confusable characters
    if (hasConfusableChars(input)) {
        return { valid: false, reason: 'Contains potentially confusable characters' };
    }

    // Check for excessive length
    if (input.length > 200) {
        return { valid: false, reason: 'Input too long' };
    }

    // Check for control characters (except common whitespace)
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(input)) {
        return { valid: false, reason: 'Contains control characters' };
    }

    return { valid: true };
}

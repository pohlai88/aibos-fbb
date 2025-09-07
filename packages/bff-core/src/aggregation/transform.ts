/**
 * Data Transformation and Sanitization Helpers
 * Common transforms for aggregated data processing
 */

/**
 * Pick only specified fields from a row object
 */
export function pickFields<T extends Record<string, unknown>>(row: T, allowedFields: string[]): Partial<T> {
    const result: Partial<T> = {};

    for (const field of allowedFields) {
        if (field in row) {
            (result as any)[field] = row[field];
        }
    }

    return result;
}

/**
 * Sanitize a row by redacting sensitive fields and cleaning data
 */
export function sanitizeRow(row: Record<string, unknown>): Record<string, unknown> {
    const sanitized = { ...row };

    // Redact PII tokens if present
    for (const key of Object.keys(sanitized)) {
        if (/token|secret|password|key|auth|credential/i.test(key)) {
            sanitized[key] = '[REDACTED]';
        }
    }

    // Clean up null/undefined values
    for (const [key, value] of Object.entries(sanitized)) {
        if (value === null || value === undefined || value === '') {
            delete sanitized[key];
        }
    }

    return sanitized;
}

/**
 * Format data array according to specified format
 */
export function toFormat(data: any[], format: "table" | "nested" | "flat" | "groupBySource"): any {
    switch (format) {
        case "table":
            return data;

        case "flat":
            return data.flat?.() ?? data;

        case "groupBySource": {
            const grouped: Record<string, any[]> = {};
            for (const item of data) {
                const source = item._source || 'unknown';
                if (!grouped[source]) {
                    grouped[source] = [];
                }
                grouped[source].push(item);
            }
            return grouped;
        }

        case "nested":
        default:
            // Default nested structure - group by source if _source field exists
            const hasSource = data.some(item => item._source);
            if (hasSource) {
                return toFormat(data, "groupBySource");
            }
            return data;
    }
}

/**
 * Normalize field names to a canonical format
 */
export function normalizeFieldNames(row: Record<string, unknown>): Record<string, unknown> {
    const normalized: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(row)) {
        // Convert camelCase and PascalCase to snake_case
        const normalizedKey = key
            .replace(/([A-Z])/g, '_$1')
            .toLowerCase()
            .replace(/^_/, ''); // Remove leading underscore

        normalized[normalizedKey] = value;
    }

    return normalized;
}

/**
 * Deduplicate rows based on specified key fields
 */
export function deduplicateRows(rows: any[], keyFields: string[] = ['id', 'email']): any[] {
    const seen = new Set<string>();
    const deduplicated: any[] = [];

    for (const row of rows) {
        // Create a composite key from the specified fields
        const keyParts = keyFields
            .map(field => String(row[field] || ''))
            .filter(part => part.length > 0);

        if (keyParts.length === 0) {
            // If no key fields are present, keep the row
            deduplicated.push(row);
            continue;
        }

        const compositeKey = keyParts.join('|').toLowerCase();

        if (!seen.has(compositeKey)) {
            seen.add(compositeKey);
            deduplicated.push(row);
        }
    }

    return deduplicated;
}

/**
 * Validate and clean phone numbers
 */
export function normalizePhoneNumber(phone: string | null | undefined): string | null {
    if (!phone) return null;

    // Remove all non-digit characters
    const cleaned = String(phone).replace(/\D/g, '');

    // Return null for invalid lengths
    if (cleaned.length < 7 || cleaned.length > 15) {
        return null;
    }

    return cleaned;
}

/**
 * Validate and normalize email addresses
 */
export function normalizeEmail(email: string | null | undefined): string | null {
    if (!email) return null;

    const cleanEmail = String(email).trim().toLowerCase();

    // Basic email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
        return null;
    }

    return cleanEmail;
}

/**
 * Add computed fields to a row
 */
export function addComputedFields(row: Record<string, unknown>): Record<string, unknown> {
    const enhanced = { ...row };

    // Add full name if first_name and last_name exist
    if (row['first_name'] && row['last_name']) {
        enhanced['full_name'] = `${row['first_name']} ${row['last_name']}`;
    }

    // Add domain from email
    if (row['email'] && typeof row['email'] === 'string') {
        const emailParts = (row['email'] as string).split('@');
        if (emailParts.length === 2) {
            enhanced['email_domain'] = emailParts[1];
        }
    }

    // Add data freshness indicator
    if (row['updated_at'] || row['modified_date'] || row['last_modified']) {
        const dateValue = row['updated_at'] || row['modified_date'] || row['last_modified'];
        const lastModified = new Date(dateValue as string);
        const daysSinceUpdate = Math.floor((Date.now() - lastModified.getTime()) / (1000 * 60 * 60 * 24));
        enhanced['days_since_update'] = daysSinceUpdate;
        enhanced['data_freshness'] = daysSinceUpdate < 7 ? 'fresh' : daysSinceUpdate < 30 ? 'stale' : 'old';
    }

    return enhanced;
}

/**
 * Apply common data cleaning transformations
 */
export function cleanAndTransform(rows: any[]): any[] {
    return rows.map(row => {
        let cleaned = sanitizeRow(row);
        cleaned = normalizeFieldNames(cleaned);
        cleaned = addComputedFields(cleaned);

        // Normalize specific fields
        if (cleaned['phone']) {
            cleaned['phone'] = normalizePhoneNumber(cleaned['phone'] as string);
        }

        if (cleaned['email']) {
            cleaned['email'] = normalizeEmail(cleaned['email'] as string);
        }

        return cleaned;
    });
}

/**
 * Runtime configuration utilities
 */

export function getERPBaseUrl(): string {
    return process.env['ERP_BASE_URL'] ?? 'http://localhost:8000';
}

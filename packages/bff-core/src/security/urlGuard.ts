/**
 * SSRF protection and upstream URL validation
 * Prevents requests to private networks and unauthorized hosts
 */

import { URL } from 'node:url';
import { getERPBaseUrl } from '../utils/runtimeConfig';

// Private network ranges and localhost patterns
const PRIVATE_NETWORKS = [
    /^localhost$/i,
    /^127\./,                    // 127.0.0.0/8
    /^10\./,                     // 10.0.0.0/8
    /^172\.(1[6-9]|2\d|3[0-1])\./, // 172.16.0.0/12
    /^192\.168\./,               // 192.168.0.0/16
    /^169\.254\./,               // Link-local (AWS metadata)
    /^::1$/,                     // IPv6 localhost
    /^fc00:/,                    // IPv6 unique local
    /^fe80:/                     // IPv6 link-local
];

// Well-known dangerous ports
const DANGEROUS_PORTS = new Set([
    22,    // SSH
    23,    // Telnet
    25,    // SMTP
    53,    // DNS
    110,   // POP3
    143,   // IMAP
    993,   // IMAPS
    995,   // POP3S
    1433,  // SQL Server
    3306,  // MySQL
    5432,  // PostgreSQL
    6379,  // Redis
    27017  // MongoDB
]);

export interface URLGuardConfig {
    allowedHosts?: string[];
    allowedPorts?: number[];
    allowPrivateNetworks?: boolean;
    allowDangerousPorts?: boolean;
}

/**
 * Check if a URL is safe for upstream requests
 */
export function isSafeUpstream(
    target: string,
    config: URLGuardConfig = {}
): boolean {
    const {
        allowedHosts = [],
        allowedPorts = [80, 443, 8000, 8080, 8443],
        allowPrivateNetworks = false,
        allowDangerousPorts = false
    } = config;

    let url: URL;
    try {
        url = new URL(target);
    } catch {
        return false; // Invalid URL
    }

    // Only allow HTTP/HTTPS
    if (!['http:', 'https:'].includes(url.protocol)) {
        return false;
    }

    const hostname = url.hostname.toLowerCase();
    const port = url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 80);

    // Always allow the configured ERP base host
    try {
        const base = new URL(getERPBaseUrl());
        if (hostname === base.hostname) return true;
    } catch { }

    // Test/env convenience (only for local runs)
    if (process.env['NODE_ENV'] === 'test') {
        if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
    }

    // Check private networks
    if (!allowPrivateNetworks && PRIVATE_NETWORKS.some(pattern => pattern.test(hostname))) {
        return false;
    }

    // Check allowed hosts (if specified)
    if (allowedHosts.length > 0 && !allowedHosts.includes(hostname)) {
        return false;
    }

    // Check dangerous ports
    if (!allowDangerousPorts && DANGEROUS_PORTS.has(port)) {
        return false;
    }

    // Check allowed ports
    if (!allowedPorts.includes(port)) {
        return false;
    }

    return true;
}

/**
 * Validate and sanitize upstream URL
 */
export function validateUpstreamURL(
    target: string,
    config: URLGuardConfig = {}
): string {
    if (!isSafeUpstream(target, config)) {
        throw new Error(`SSRF_BLOCKED: URL not allowed: ${target}`);
    }

    // Return the URL (could add additional sanitization here)
    return target;
}

/**
 * Create a URL guard middleware for ERP client
 */
export function createURLGuard(config: URLGuardConfig = {}) {
    return {
        validate: (url: string) => validateUpstreamURL(url, config),
        isSafe: (url: string) => isSafeUpstream(url, config)
    };
}

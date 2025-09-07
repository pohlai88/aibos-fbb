/**
 * Base Service Adapter
 * Abstract base class providing common functionality for service adapters
 */

import type { ServiceAdapter, AdapterHealth } from './types.js';

export abstract class BaseServiceAdapter implements ServiceAdapter {
    constructor(
        public readonly id: string,
        public readonly displayName: string,
        protected readonly cfg: Record<string, unknown>
    ) { }

    /**
     * Initialize the adapter - override for specific setup needs
     */
    async init(): Promise<void> {
        // Default implementation - override in subclasses
    }

    /**
     * Health check - must be implemented by subclasses
     */
    abstract health(): Promise<AdapterHealth>;

    /**
     * Fetch data from the service - must be implemented by subclasses
     */
    abstract fetch<T>(resource: string, params?: Record<string, unknown>): Promise<T>;

    /**
     * Get adapter configuration (filtered for logging/debugging)
     */
    protected getConfig(): Record<string, unknown> {
        // Filter out sensitive data for logging
        const filtered = { ...this.cfg };
        const sensitiveKeys = ['clientSecret', 'apiKey', 'token', 'password', 'secret'];

        for (const key of sensitiveKeys) {
            if (key in filtered) {
                filtered[key] = '[REDACTED]';
            }
        }

        return filtered;
    }

    /**
     * Log adapter events (can be overridden for custom logging)
     */
    protected log(level: 'info' | 'warn' | 'error', message: string, details?: Record<string, unknown>): void {
        const logEntry = {
            level,
            msg: message,
            adapter: this.id,
            displayName: this.displayName,
            ...details
        };

        console[level](JSON.stringify(logEntry));
    }
}

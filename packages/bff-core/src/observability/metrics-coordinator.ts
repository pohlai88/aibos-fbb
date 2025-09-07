/**
 * Metrics Coordinator
 * Centralized coordination to prevent duplicate metric registrations
 */

import { register, collectDefaultMetrics } from 'prom-client';

let defaultMetricsInitialized = false;

/**
 * Initialize default Node.js metrics only once globally
 */
export function initializeDefaultMetricsOnce(prefix: string = 'bff_'): void {
    if (defaultMetricsInitialized) {
        return;
    }

    try {
        collectDefaultMetrics({
            register,
            prefix,
            gcDurationBuckets: [0.001, 0.01, 0.1, 1, 2, 5],
            eventLoopMonitoringPrecision: 10
        });

        defaultMetricsInitialized = true;
        console.debug('Default Node.js metrics initialized with prefix:', prefix);
    } catch (error) {
        console.debug('Default metrics already initialized, skipping...');
        defaultMetricsInitialized = true;
    }
}

/**
 * Check if default metrics are already initialized
 */
export function areDefaultMetricsInitialized(): boolean {
    return defaultMetricsInitialized;
}

/**
 * Reset metrics initialization state (for testing)
 */
export function resetMetricsInitialization(): void {
    defaultMetricsInitialized = false;
}

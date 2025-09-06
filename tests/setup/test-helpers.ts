import { beforeEach, afterEach, vi } from 'vitest';
import { TestIdempotencyHelper } from '../helpers/idempotency';
import { TestMetricsHelper } from '../helpers/metrics';
import { TestERPMockHelper } from '../helpers/erp-mock';

/**
 * Global test setup for consistent test environment
 * This replaces the need for test helpers in API routes
 */

// Global test state management
let testCleanupCallbacks: Array<() => Promise<void> | void> = [];

/**
 * Register a cleanup callback to run after each test
 */
export function registerTestCleanup(callback: () => Promise<void> | void): void {
    testCleanupCallbacks.push(callback);
}

/**
 * Setup function to run before each test
 */
export async function setupTest(): Promise<void> {
    // Reset all idempotency stores
    await TestIdempotencyHelper.resetAllStores();

    // Initialize clean metrics registry
    TestMetricsHelper.initializeTestRegistry();

    // Reset ERP mock state
    TestERPMockHelper.resetState();

    // Clear any existing timers
    vi.clearAllTimers();

    // Reset all mocks
    vi.clearAllMocks();
}

/**
 * Cleanup function to run after each test
 */
export async function cleanupTest(): Promise<void> {
    // Run all registered cleanup callbacks
    for (const callback of testCleanupCallbacks) {
        await callback();
    }
    testCleanupCallbacks = [];

    // Clean up metrics registry
    TestMetricsHelper.cleanupTestRegistry();

    // Reset idempotency stores
    await TestIdempotencyHelper.resetAllStores();

    // Clear timers and mocks
    vi.clearAllTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
}

/**
 * Global test hooks - automatically applied to all tests
 */
beforeEach(async () => {
    await setupTest();
});

afterEach(async () => {
    await cleanupTest();
});

/**
 * Test utilities for common patterns
 */
export const TestUtils = {
    /**
     * Create a test timeout with proper cleanup
     */
    withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
        return Promise.race([
            promise,
            new Promise<never>((_, reject) => {
                const timeout = setTimeout(() => {
                    reject(new Error(`Test timed out after ${timeoutMs}ms`));
                }, timeoutMs);

                registerTestCleanup(() => {
                    clearTimeout(timeout);
                });
            })
        ]);
    },

    /**
     * Wait for a condition with timeout
     */
    async waitFor(
        condition: () => boolean | Promise<boolean>,
        timeoutMs: number = 5000,
        intervalMs: number = 100
    ): Promise<void> {
        const startTime = Date.now();

        while (Date.now() - startTime < timeoutMs) {
            if (await condition()) {
                return;
            }
            await new Promise(resolve => setTimeout(resolve, intervalMs));
        }

        throw new Error(`Condition not met within ${timeoutMs}ms`);
    },

    /**
     * Create a mock function with automatic cleanup
     */
    createMockFunction<T extends (...args: any[]) => any>(implementation?: T): ReturnType<typeof vi.fn> {
        const mockFn = implementation ? vi.fn(implementation) : vi.fn();
        registerTestCleanup(() => {
            mockFn.mockRestore();
        });
        return mockFn;
    },

    /**
     * Mock environment variables for test duration
     */
    mockEnvVars(vars: Record<string, string>): void {
        const originalVars: Record<string, string | undefined> = {};

        // Save original values and set new ones
        for (const [key, value] of Object.entries(vars)) {
            originalVars[key] = process.env[key];
            process.env[key] = value;
        }

        // Register cleanup to restore original values
        registerTestCleanup(() => {
            for (const [key, originalValue] of Object.entries(originalVars)) {
                if (originalValue === undefined) {
                    delete process.env[key];
                } else {
                    process.env[key] = originalValue;
                }
            }
        });
    }
};

/**
 * Export helpers for direct use in tests
 */
export {
    TestIdempotencyHelper,
    TestMetricsHelper,
    TestERPMockHelper
};

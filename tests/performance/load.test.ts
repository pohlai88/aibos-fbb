import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { BenchmarkRunner } from './benchmark';

describe('BFF Load Testing', () => {
    let benchmarkRunner: BenchmarkRunner;

    beforeAll(async () => {
        benchmarkRunner = new BenchmarkRunner();
    });

    it('should handle concurrent requests efficiently', async () => {
        // Arrange
        const concurrentUsers = 10;
        const requestsPerUser = 5;
        const totalRequests = concurrentUsers * requestsPerUser;

        // Mock successful API call
        const mockApiCall = async (): Promise<{ success: boolean; duration: number }> => {
            const start = performance.now();

            // Simulate API call with variable latency
            const latency = Math.random() * 100 + 50; // 50-150ms
            await new Promise(resolve => setTimeout(resolve, latency));

            const duration = performance.now() - start;
            return { success: true, duration };
        };

        // Act
        const result = await benchmarkRunner.runBenchmark(
            'Concurrent Resource Requests',
            mockApiCall,
            {
                totalRequests,
                concurrency: concurrentUsers,
                warmupRequests: 5
            }
        );

        // Assert
        expect(result.totalRequests).toBe(totalRequests);
        expect(result.successfulRequests).toBe(totalRequests);
        expect(result.failedRequests).toBe(0);
        expect(result.requestsPerSecond).toBeGreaterThan(10); // At least 10 RPS
        expect(result.percentiles.p95).toBeLessThan(500); // P95 under 500ms
    }, 30000); // 30 second timeout

    it('should handle rate limiting gracefully under load', async () => {
        // Arrange - Simulate rate limiting after 10 requests
        let requestCount = 0;
        const rateLimitedApiCall = async (): Promise<{ success: boolean; duration: number }> => {
            const start = performance.now();
            requestCount++;

            // Simulate rate limiting after 10 requests
            if (requestCount > 10) {
                const duration = performance.now() - start;
                return { success: false, duration }; // Rate limited
            }

            await new Promise(resolve => setTimeout(resolve, 50));
            const duration = performance.now() - start;
            return { success: true, duration };
        };

        // Act
        const result = await benchmarkRunner.runBenchmark(
            'Rate Limited Requests',
            rateLimitedApiCall,
            {
                totalRequests: 25,
                concurrency: 5,
                warmupRequests: 0
            }
        );

        // Assert
        expect(result.totalRequests).toBe(25);
        expect(result.successfulRequests).toBeLessThanOrEqual(15);
        expect(result.failedRequests).toBeGreaterThan(10);

        // Success rate should be reasonable
        const successRate = result.successfulRequests / result.totalRequests;
        expect(successRate).toBeGreaterThan(0.2); // At least 20% success
    });

    it('should measure performance characteristics accurately', async () => {
        // Arrange - Predictable latency simulation
        const predictableApiCall = async (): Promise<{ success: boolean; duration: number }> => {
            const start = performance.now();
            await new Promise(resolve => setTimeout(resolve, 100)); // Exactly 100ms
            const duration = performance.now() - start;
            return { success: true, duration };
        };

        // Act
        const result = await benchmarkRunner.runBenchmark(
            'Predictable Performance Test',
            predictableApiCall,
            {
                totalRequests: 10,
                concurrency: 2,
                warmupRequests: 2
            }
        );

        // Assert
        expect(result.averageDuration).toBeGreaterThan(95); // Close to 100ms
        expect(result.averageDuration).toBeLessThan(150); // Account for overhead
        expect(result.percentiles.p50).toBeGreaterThan(95);
        expect(result.percentiles.p95).toBeLessThan(150);
    });
});

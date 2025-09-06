import { performance } from 'perf_hooks';

export interface BenchmarkResult {
    operation: string;
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    totalDuration: number;
    averageDuration: number;
    minDuration: number;
    maxDuration: number;
    requestsPerSecond: number;
    percentiles: {
        p50: number;
        p95: number;
        p99: number;
    };
}

export class BenchmarkRunner {
    async runBenchmark(
        operation: string,
        requestFn: () => Promise<{ success: boolean; duration: number }>,
        options: {
            totalRequests: number;
            concurrency: number;
            warmupRequests?: number;
        }
    ): Promise<BenchmarkResult> {
        const { totalRequests, concurrency, warmupRequests = 10 } = options;

        console.log(`🏃 Running benchmark: ${operation}`);
        console.log(`📊 Requests: ${totalRequests}, Concurrency: ${concurrency}`);

        // Warmup
        console.log('🔥 Warming up...');
        for (let i = 0; i < warmupRequests; i++) {
            await requestFn();
        }

        // Main benchmark
        console.log('📈 Running benchmark...');
        const startTime = performance.now();
        const results: Array<{ success: boolean; duration: number }> = [];

        // Run requests in batches to control concurrency
        const batchSize = concurrency;
        const batches = Math.ceil(totalRequests / batchSize);

        for (let batch = 0; batch < batches; batch++) {
            const batchStart = batch * batchSize;
            const batchEnd = Math.min(batchStart + batchSize, totalRequests);
            const batchRequests = batchEnd - batchStart;

            const batchPromises = Array.from({ length: batchRequests }, requestFn);
            const batchResults = await Promise.all(batchPromises);
            results.push(...batchResults);

            // Progress reporting
            if (batch % 10 === 0) {
                console.log(`Progress: ${batchEnd}/${totalRequests} requests completed`);
            }
        }

        const totalDuration = performance.now() - startTime;

        // Calculate statistics
        const successfulRequests = results.filter(r => r.success).length;
        const failedRequests = results.length - successfulRequests;
        const durations = results.map(r => r.duration).sort((a, b) => a - b);

        const averageDuration = durations.reduce((sum, d) => sum + d, 0) / durations.length;
        const minDuration = Math.min(...durations);
        const maxDuration = Math.max(...durations);
        const requestsPerSecond = (successfulRequests / totalDuration) * 1000;

        // Calculate percentiles
        const p50Index = Math.floor(durations.length * 0.5);
        const p95Index = Math.floor(durations.length * 0.95);
        const p99Index = Math.floor(durations.length * 0.99);

        const result: BenchmarkResult = {
            operation,
            totalRequests: results.length,
            successfulRequests,
            failedRequests,
            totalDuration,
            averageDuration,
            minDuration,
            maxDuration,
            requestsPerSecond,
            percentiles: {
                p50: durations[p50Index] || 0,
                p95: durations[p95Index] || 0,
                p99: durations[p99Index] || 0
            }
        };

        this.printResults(result);
        return result;
    }

    private printResults(result: BenchmarkResult): void {
        console.log('\n📊 Benchmark Results');
        console.log('==================');
        console.log(`Operation: ${result.operation}`);
        console.log(`Total Requests: ${result.totalRequests}`);
        console.log(`Successful: ${result.successfulRequests} (${((result.successfulRequests / result.totalRequests) * 100).toFixed(1)}%)`);
        console.log(`Failed: ${result.failedRequests} (${((result.failedRequests / result.totalRequests) * 100).toFixed(1)}%)`);
        console.log(`Total Duration: ${result.totalDuration.toFixed(0)}ms`);
        console.log(`Average Duration: ${result.averageDuration.toFixed(0)}ms`);
        console.log(`Min Duration: ${result.minDuration.toFixed(0)}ms`);
        console.log(`Max Duration: ${result.maxDuration.toFixed(0)}ms`);
        console.log(`Requests/Second: ${result.requestsPerSecond.toFixed(1)}`);
        console.log('Percentiles:');
        console.log(`  P50: ${result.percentiles.p50.toFixed(0)}ms`);
        console.log(`  P95: ${result.percentiles.p95.toFixed(0)}ms`);
        console.log(`  P99: ${result.percentiles.p99.toFixed(0)}ms`);
        console.log('==================\n');
    }
}

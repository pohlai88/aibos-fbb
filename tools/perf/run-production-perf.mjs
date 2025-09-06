// tools/perf/run-production-perf.mjs
// Performance testing against production builds with evidence collection

import { exec as _exec } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const exec = promisify(_exec);

async function buildProduction() {
    console.log('🏗️ Building production artifacts...');

    try {
        await exec('pnpm build');
        console.log('✅ Production build complete');
    } catch (error) {
        console.error('❌ Production build failed:', error);
        throw error;
    }
}

async function startProductionServer() {
    console.log('🚀 Starting production server...');

    // Start Next.js in production mode
    const serverProcess = exec('cd apps/frontend && pnpm start', {
        env: {
            ...process.env,
            NODE_ENV: 'production',
            LOG_LEVEL: 'warn', // Reduce noise during perf testing
            PORT: '3000'
        }
    });

    // Wait for server to be ready
    await new Promise(resolve => setTimeout(resolve, 10000));

    return serverProcess;
}

async function runPerformanceTests() {
    console.log('⚡ Running performance tests...');

    try {
        // Check if k6 is available
        await exec('k6 version');

        // Run uncached performance test
        console.log('📊 Running uncached performance test...');
        await exec('k6 run acceptance/2025-09-05/k6/test-load-production.js --summary-export acceptance/2025-09-05/k6/uncached-results.json', {
            env: {
                ...process.env,
                K6_BASE_URL: 'http://localhost:3000',
                K6_SCENARIO: 'uncached'
            }
        });

        // Wait a moment for cache to populate
        await new Promise(resolve => setTimeout(resolve, 2000));

        // Run cached performance test
        console.log('📊 Running cached performance test...');
        await exec('k6 run acceptance/2025-09-05/k6/test-load-production.js --summary-export acceptance/2025-09-05/k6/cached-results.json', {
            env: {
                ...process.env,
                K6_BASE_URL: 'http://localhost:3000',
                K6_SCENARIO: 'cached'
            }
        });

        console.log('✅ Performance tests complete');

    } catch (error) {
        console.error('❌ Performance tests failed:', error);
        throw error;
    }
}

async function validatePerformanceBudgets() {
    console.log('🎯 Validating performance budgets...');

    try {
        // Check uncached performance
        await exec('pnpm perf:assert acceptance/2025-09-05/k6/uncached-results.json');

        // Check cached performance  
        await exec('pnpm perf:assert acceptance/2025-09-05/k6/cached-results.json');

        console.log('✅ Performance budgets met');
    } catch (error) {
        console.error('❌ Performance budgets exceeded:', error);
        throw error;
    }
}

async function generatePerformanceReport() {
    console.log('📈 Generating performance report...');

    try {
        await exec('pnpm perf:summary acceptance/2025-09-05/k6/uncached-results.json');
        await exec('pnpm perf:summary acceptance/2025-09-05/k6/cached-results.json');

        console.log('✅ Performance report generated');
    } catch (error) {
        console.error('❌ Performance report generation failed:', error);
    }
}

async function main() {
    let serverProcess;

    try {
        await buildProduction();
        serverProcess = await startProductionServer();
        await runPerformanceTests();
        await validatePerformanceBudgets();
        await generatePerformanceReport();

        console.log('🎊 Production performance validation complete!');

    } catch (error) {
        console.error('💥 Production performance validation failed:', error);
        process.exit(1);
    } finally {
        if (serverProcess) {
            console.log('🛑 Stopping production server...');
            serverProcess.kill();
        }
    }
}

main().catch((e) => {
    console.error('💥 Performance testing failed:', e);
    process.exit(1);
});

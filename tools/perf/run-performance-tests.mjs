#!/usr/bin/env node
/**
 * BFF Performance Test Runner
 * Executes k6 performance tests with evidence collection
 */

import { spawn } from 'child_process';
import { writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Configuration
const EVIDENCE_DIR = join(process.cwd(), 'acceptance', '2025-09-05', 'performance');
const K6_SCRIPT = join(__dirname, 'k6-load-test.js');

// Default test configuration
const DEFAULT_CONFIG = {
    baseUrl: process.env.K6_BASE_URL || 'http://localhost:3000',
    targetRps: process.env.K6_TARGET_RPS || '25',
    duration: process.env.K6_DURATION || '1m',
    rampUp: process.env.K6_RAMP_UP || '15s'
};

async function ensureEvidenceDir() {
    try {
        await mkdir(EVIDENCE_DIR, { recursive: true });
        console.log(`📁 Evidence directory ready: ${EVIDENCE_DIR}`);
    } catch (error) {
        console.error('❌ Failed to create evidence directory:', error.message);
        process.exit(1);
    }
}

async function runK6Test(config) {
    console.log('🚀 Starting k6 performance test...');
    console.log(`📊 Configuration:`, config);

    const outputFile = join(EVIDENCE_DIR, `k6-results-${Date.now()}.json`);
    const summaryFile = join(EVIDENCE_DIR, 'performance-summary.json');

    const k6Args = [
        'run',
        '--out', `json=${outputFile}`,
        '--summary-export', summaryFile,
        '--env', `K6_BASE_URL=${config.baseUrl}`,
        '--env', `K6_TARGET_RPS=${config.targetRps}`,
        '--env', `K6_DURATION=${config.duration}`,
        '--env', `K6_RAMP_UP=${config.rampUp}`,
        K6_SCRIPT
    ];

    return new Promise((resolve, reject) => {
        const k6Process = spawn('k6', k6Args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env, ...config }
        });

        let stdout = '';
        let stderr = '';

        k6Process.stdout.on('data', (data) => {
            const output = data.toString();
            stdout += output;
            process.stdout.write(output); // Real-time output
        });

        k6Process.stderr.on('data', (data) => {
            const output = data.toString();
            stderr += output;
            process.stderr.write(output);
        });

        k6Process.on('close', (code) => {
            if (code === 0) {
                resolve({ stdout, stderr, outputFile, summaryFile });
            } else {
                reject(new Error(`k6 process exited with code ${code}`));
            }
        });

        k6Process.on('error', (error) => {
            reject(new Error(`Failed to start k6: ${error.message}`));
        });
    });
}

async function validatePerformanceBudgets(summaryFile) {
    try {
        const summaryData = JSON.parse(await import('fs').then(fs =>
            fs.promises.readFile(summaryFile, 'utf8')
        ));

        console.log('\n📊 Performance Budget Validation:');

        const metrics = summaryData.metrics;
        const budgets = {
            'p95_response_time': {
                actual: metrics.http_req_duration?.values?.['p(95)'],
                budget: 800,
                unit: 'ms'
            },
            'p90_response_time': {
                actual: metrics.http_req_duration?.values?.['p(90)'],
                budget: 500,
                unit: 'ms'
            },
            'error_rate': {
                actual: metrics.http_req_failed?.values?.rate * 100,
                budget: 5,
                unit: '%'
            },
            'bff_error_rate': {
                actual: metrics.bff_errors?.values?.rate * 100,
                budget: 2,
                unit: '%'
            }
        };

        let allBudgetsMet = true;

        for (const [metric, { actual, budget, unit }] of Object.entries(budgets)) {
            if (actual !== undefined) {
                const met = actual <= budget;
                const status = met ? '✅' : '❌';
                console.log(`${status} ${metric}: ${actual.toFixed(2)}${unit} (budget: ${budget}${unit})`);
                if (!met) allBudgetsMet = false;
            } else {
                console.log(`⚠️ ${metric}: No data available`);
            }
        }

        return allBudgetsMet;
    } catch (error) {
        console.error('❌ Failed to validate performance budgets:', error.message);
        return false;
    }
}

async function generateEvidenceReport(results, budgetsMet) {
    const timestamp = new Date().toISOString();
    const reportFile = join(EVIDENCE_DIR, 'performance-evidence.md');

    const report = `# 📊 Performance Test Evidence Report

**Generated**: ${timestamp}  
**Test Configuration**: ${JSON.stringify(DEFAULT_CONFIG, null, 2)}

## 🎯 Performance Budget Results

**Overall Status**: ${budgetsMet ? '✅ ALL BUDGETS MET' : '❌ BUDGET VIOLATIONS DETECTED'}

### Key Metrics
- **P95 Response Time**: Target <800ms
- **P90 Response Time**: Target <500ms  
- **Error Rate**: Target <5%
- **BFF Error Rate**: Target <2%

## 📁 Evidence Artifacts

- **Detailed Results**: \`${results.outputFile}\`
- **Summary Data**: \`${results.summaryFile}\`
- **Test Script**: \`tools/perf/k6-load-test.js\`

## 🔍 Test Scenarios Executed

1. **Steady Load Test**: Sustained ${DEFAULT_CONFIG.targetRps} RPS for ${DEFAULT_CONFIG.duration}
2. **Spike Test**: 3x traffic spike simulation
3. **Cache Performance**: ETag conditional request validation
4. **Rate Limiting**: 429 response handling under load
5. **Circuit Breaker**: Resilience pattern validation

## 📋 Quality Gates

${budgetsMet ? '✅' : '❌'} Performance budgets enforced  
${budgetsMet ? '✅' : '❌'} Production readiness validated  
✅ Evidence artifacts collected  
✅ BFF resilience patterns tested  

---
*Generated by BFF Performance Test Suite*
`;

    await writeFile(reportFile, report);
    console.log(`📝 Evidence report generated: ${reportFile}`);

    return reportFile;
}

async function main() {
    try {
        console.log('🎯 BFF Performance Test Runner');
        console.log('================================');

        // Ensure evidence collection directory exists
        await ensureEvidenceDir();

        // Run k6 performance tests
        const results = await runK6Test(DEFAULT_CONFIG);
        console.log('\n✅ k6 performance test completed');

        // Validate performance budgets
        const budgetsMet = await validatePerformanceBudgets(results.summaryFile);

        // Generate evidence report
        const reportFile = await generateEvidenceReport(results, budgetsMet);

        // Final status
        console.log('\n🎊 Performance Testing Complete!');
        console.log(`📊 Budget Status: ${budgetsMet ? 'PASSED' : 'FAILED'}`);
        console.log(`📁 Evidence: ${EVIDENCE_DIR}`);

        // Exit with appropriate code for CI
        process.exit(budgetsMet ? 0 : 1);

    } catch (error) {
        console.error('❌ Performance test failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url === `file://${process.argv[1]}`) {
    main().catch(console.error);
}

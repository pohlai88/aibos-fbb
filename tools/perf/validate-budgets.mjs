#!/usr/bin/env node
/**
 * Performance Budget Validation
 * Validates k6 results against defined performance budgets
 */

import { readFile } from 'fs/promises';
import { join } from 'path';

// Performance budgets (SLA requirements)
const PERFORMANCE_BUDGETS = {
    response_time: {
        p95: 800,  // 95th percentile under 800ms
        p90: 500,  // 90th percentile under 500ms
        p50: 200,  // 50th percentile under 200ms
    },
    cached_response_time: {
        p95: 500,  // Cached responses under 500ms
        p90: 300,
    },
    error_rates: {
        http_errors: 0.05,     // Less than 5% HTTP errors
        bff_errors: 0.02,      // Less than 2% BFF errors
        rate_limits: 0.10,     // Less than 10% rate limited
        circuit_opens: 0.01,   // Less than 1% circuit breaker opens
    },
    throughput: {
        min_rps: 25,           // Minimum sustained RPS
    }
};

async function loadPerformanceResults(resultsPath) {
    try {
        const data = await readFile(resultsPath, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        throw new Error(`Failed to load results from ${resultsPath}: ${error.message}`);
    }
}

function validateResponseTimeBudgets(metrics, budgets) {
    const results = [];
    const httpDuration = metrics.http_req_duration;

    if (!httpDuration?.values) {
        return [{ metric: 'http_req_duration', status: 'MISSING', message: 'No response time data' }];
    }

    const values = httpDuration.values;

    // Validate response time percentiles
    for (const [percentile, budget] of Object.entries(budgets.response_time)) {
        const actual = values[`p(${percentile.slice(1)})`]; // p95 -> p(95)
        if (actual !== undefined) {
            const met = actual <= budget;
            results.push({
                metric: `response_time_${percentile}`,
                actual: Math.round(actual),
                budget,
                unit: 'ms',
                status: met ? 'PASS' : 'FAIL',
                message: `${percentile} response time: ${Math.round(actual)}ms (budget: ${budget}ms)`
            });
        }
    }

    return results;
}

function validateErrorRateBudgets(metrics, budgets) {
    const results = [];

    const errorMappings = {
        http_errors: 'http_req_failed',
        bff_errors: 'bff_errors',
        rate_limits: 'bff_rate_limits',
        circuit_opens: 'bff_circuit_breaker_opens'
    };

    for (const [budgetKey, metricKey] of Object.entries(errorMappings)) {
        const budget = budgets.error_rates[budgetKey];
        const metric = metrics[metricKey];

        if (metric?.values?.rate !== undefined) {
            const actual = metric.values.rate;
            const met = actual <= budget;
            results.push({
                metric: `error_rate_${budgetKey}`,
                actual: Math.round(actual * 10000) / 100, // Convert to percentage
                budget: budget * 100,
                unit: '%',
                status: met ? 'PASS' : 'FAIL',
                message: `${budgetKey} rate: ${Math.round(actual * 10000) / 100}% (budget: ${budget * 100}%)`
            });
        } else {
            results.push({
                metric: `error_rate_${budgetKey}`,
                status: 'MISSING',
                message: `No data for ${metricKey}`
            });
        }
    }

    return results;
}

function validateThroughputBudgets(metrics, budgets) {
    const results = [];
    const httpReqs = metrics.http_reqs;

    if (httpReqs?.values?.rate !== undefined) {
        const actual = httpReqs.values.rate;
        const budget = budgets.throughput.min_rps;
        const met = actual >= budget;

        results.push({
            metric: 'throughput_rps',
            actual: Math.round(actual * 10) / 10,
            budget,
            unit: 'rps',
            status: met ? 'PASS' : 'FAIL',
            message: `Throughput: ${Math.round(actual * 10) / 10} RPS (minimum: ${budget} RPS)`
        });
    }

    return results;
}

function generateValidationReport(results) {
    console.log('\n📊 PERFORMANCE BUDGET VALIDATION REPORT');
    console.log('==========================================');

    let totalTests = 0;
    let passedTests = 0;
    let failedTests = 0;
    let missingTests = 0;

    // Group results by category
    const categories = {
        'Response Time': results.filter(r => r.metric.startsWith('response_time')),
        'Error Rates': results.filter(r => r.metric.startsWith('error_rate')),
        'Throughput': results.filter(r => r.metric.startsWith('throughput'))
    };

    for (const [category, categoryResults] of Object.entries(categories)) {
        if (categoryResults.length === 0) continue;

        console.log(`\n🎯 ${category}:`);

        for (const result of categoryResults) {
            totalTests++;
            const { status, message, actual, budget, unit } = result;

            let statusIcon;
            switch (status) {
                case 'PASS':
                    statusIcon = '✅';
                    passedTests++;
                    break;
                case 'FAIL':
                    statusIcon = '❌';
                    failedTests++;
                    break;
                case 'MISSING':
                    statusIcon = '⚠️';
                    missingTests++;
                    break;
                default:
                    statusIcon = '❓';
            }

            console.log(`  ${statusIcon} ${message}`);
        }
    }

    // Overall summary
    console.log('\n📋 SUMMARY:');
    console.log(`  ✅ Passed: ${passedTests}`);
    console.log(`  ❌ Failed: ${failedTests}`);
    console.log(`  ⚠️ Missing: ${missingTests}`);
    console.log(`  📊 Total: ${totalTests}`);

    const overallStatus = failedTests === 0 ? 'PASS' : 'FAIL';
    const statusIcon = overallStatus === 'PASS' ? '🎊' : '💥';

    console.log(`\n${statusIcon} OVERALL STATUS: ${overallStatus}`);

    return {
        totalTests,
        passedTests,
        failedTests,
        missingTests,
        overallStatus,
        results
    };
}

async function main() {
    const resultsPath = process.argv[2] || join(process.cwd(), 'acceptance', '2025-09-05', 'performance', 'performance-summary.json');

    try {
        console.log('🎯 Performance Budget Validator');
        console.log(`📁 Loading results from: ${resultsPath}`);

        const data = await loadPerformanceResults(resultsPath);
        const metrics = data.metrics;

        if (!metrics) {
            throw new Error('No metrics found in results file');
        }

        // Validate all budget categories
        const results = [
            ...validateResponseTimeBudgets(metrics, PERFORMANCE_BUDGETS),
            ...validateErrorRateBudgets(metrics, PERFORMANCE_BUDGETS),
            ...validateThroughputBudgets(metrics, PERFORMANCE_BUDGETS)
        ];

        // Generate and display report
        const report = generateValidationReport(results);

        // Exit with appropriate code for CI
        process.exit(report.overallStatus === 'PASS' ? 0 : 1);

    } catch (error) {
        console.error('❌ Budget validation failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url === `file://${process.argv[1]}`) {
    main().catch(console.error);
}

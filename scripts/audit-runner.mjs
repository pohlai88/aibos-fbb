#!/usr/bin/env node

/**
 * Comprehensive Audit Runner
 * Uses existing Vitest and E2E infrastructure for comprehensive auditing
 */

import { spawn } from 'child_process';
import { existsSync, writeFileSync } from 'fs';

const AUDIT_CONFIG = {
    baseUrl: process.env.AUDIT_BASE_URL || 'http://localhost:3000',
    timeout: 60000,
    generateReport: true,
    verbose: process.env.AUDIT_VERBOSE === 'true'
};

class AuditRunner {
    constructor() {
        this.results = {
            timestamp: new Date().toISOString(),
            environment: process.env.NODE_ENV || 'development',
            baseUrl: AUDIT_CONFIG.baseUrl,
            suites: {},
            summary: {
                total: 0,
                passed: 0,
                failed: 0,
                skipped: 0
            }
        };
    }

    async runCommand(command, args = [], options = {}) {
        return new Promise((resolve, reject) => {
            console.log(`🔧 Running: ${command} ${args.join(' ')}`);

            const child = spawn(command, args, {
                stdio: 'pipe',
                shell: true,
                ...options
            });

            let stdout = '';
            let stderr = '';

            child.stdout?.on('data', (data) => {
                const output = data.toString();
                if (AUDIT_CONFIG.verbose) process.stdout.write(output);
                stdout += output;
            });

            child.stderr?.on('data', (data) => {
                const output = data.toString();
                if (AUDIT_CONFIG.verbose) process.stderr.write(output);
                stderr += output;
            });

            child.on('close', (code) => {
                resolve({
                    code,
                    stdout,
                    stderr,
                    success: code === 0
                });
            });

            child.on('error', (error) => {
                reject(error);
            });
        });
    }

    async runTestSuite(name, command, args = []) {
        console.log(`\n📋 Running ${name}...`);
        console.log('='.repeat(50));

        const startTime = Date.now();

        try {
            const result = await this.runCommand(command, args);
            const duration = Date.now() - startTime;

            // Parse test results from output
            const testResults = this.parseTestResults(result.stdout);

            this.results.suites[name] = {
                success: result.success,
                duration,
                tests: testResults,
                output: result.stdout,
                errors: result.stderr
            };

            this.results.summary.total += testResults.total || 0;
            this.results.summary.passed += testResults.passed || 0;
            this.results.summary.failed += testResults.failed || 0;
            this.results.summary.skipped += testResults.skipped || 0;

            console.log(`${result.success ? '✅' : '❌'} ${name} completed in ${duration}ms`);

            return result;
        } catch (error) {
            console.log(`❌ ${name} failed: ${error.message}`);

            this.results.suites[name] = {
                success: false,
                duration: Date.now() - startTime,
                error: error.message
            };

            return { success: false, error: error.message };
        }
    }

    parseTestResults(output) {
        // Parse Vitest output format
        const testMatch = output.match(/Tests?\s+(\d+)\s+passed.*?(?:(\d+)\s+failed)?.*?(?:(\d+)\s+skipped)?/);
        if (testMatch) {
            return {
                total: parseInt(testMatch[1]) + parseInt(testMatch[2] || '0') + parseInt(testMatch[3] || '0'),
                passed: parseInt(testMatch[1]),
                failed: parseInt(testMatch[2] || '0'),
                skipped: parseInt(testMatch[3] || '0')
            };
        }

        // Parse Playwright output format
        const playwrightMatch = output.match(/(\d+)\s+passed.*?(?:(\d+)\s+failed)?.*?(?:(\d+)\s+skipped)?/);
        if (playwrightMatch) {
            return {
                total: parseInt(playwrightMatch[1]) + parseInt(playwrightMatch[2] || '0') + parseInt(playwrightMatch[3] || '0'),
                passed: parseInt(playwrightMatch[1]),
                failed: parseInt(playwrightMatch[2] || '0'),
                skipped: parseInt(playwrightMatch[3] || '0')
            };
        }

        return { total: 0, passed: 0, failed: 0, skipped: 0 };
    }

    generateReport() {
        const overallSuccess = Object.values(this.results.suites).every(suite => suite.success);

        console.log('\n📊 Comprehensive Audit Report');
        console.log('==============================');
        console.log(`Timestamp: ${this.results.timestamp}`);
        console.log(`Environment: ${this.results.environment}`);
        console.log(`Base URL: ${this.results.baseUrl}`);
        console.log(`Overall Status: ${overallSuccess ? '✅ PASS' : '❌ FAIL'}`);
        console.log();

        console.log('📋 Test Suite Results:');
        Object.entries(this.results.suites).forEach(([name, suite]) => {
            const status = suite.success ? '✅' : '❌';
            const duration = suite.duration ? `${suite.duration}ms` : 'N/A';
            console.log(`  ${status} ${name} (${duration})`);

            if (suite.tests) {
                console.log(`    Tests: ${suite.tests.passed}/${suite.tests.total} passed`);
                if (suite.tests.failed > 0) {
                    console.log(`    Failed: ${suite.tests.failed}`);
                }
            }
        });

        console.log();
        console.log('📈 Summary:');
        console.log(`  Total Tests: ${this.results.summary.total}`);
        console.log(`  Passed: ${this.results.summary.passed}`);
        console.log(`  Failed: ${this.results.summary.failed}`);
        console.log(`  Skipped: ${this.results.summary.skipped}`);

        if (this.results.summary.total > 0) {
            const successRate = (this.results.summary.passed / this.results.summary.total * 100).toFixed(1);
            console.log(`  Success Rate: ${successRate}%`);
        }

        return {
            success: overallSuccess,
            results: this.results
        };
    }

    async saveReport() {
        if (!AUDIT_CONFIG.generateReport) return;

        const reportFile = `audit-report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

        try {
            writeFileSync(reportFile, JSON.stringify(this.results, null, 2));
            console.log(`\n📄 Detailed audit report saved: ${reportFile}`);
        } catch (error) {
            console.error('Failed to save audit report:', error.message);
        }
    }
}

async function runComprehensiveAudit() {
    console.log('🔍 AI-BOS BFF Comprehensive Functionality Audit');
    console.log('===============================================');
    console.log(`Auditing: ${AUDIT_CONFIG.baseUrl}`);
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}\n`);

    const audit = new AuditRunner();

    // 1. Security Audit (Vitest)
    await audit.runTestSuite(
        'Security Audit',
        'pnpm',
        ['exec', 'vitest', 'run', 'tests/audit/security-audit.test.ts', '--reporter=verbose']
    );

    // 2. Performance Audit (Vitest)
    await audit.runTestSuite(
        'Performance Audit',
        'pnpm',
        ['exec', 'vitest', 'run', 'tests/audit/performance-audit.test.ts', '--reporter=verbose']
    );

    // 3. Unit Test Coverage Audit
    await audit.runTestSuite(
        'Unit Test Coverage',
        'pnpm',
        ['exec', 'vitest', 'run', 'tests/unit', '--reporter=verbose', '--coverage']
    );

    // 4. Integration Test Audit
    await audit.runTestSuite(
        'Integration Test Audit',
        'pnpm',
        ['exec', 'vitest', 'run', 'tests/integration', '--reporter=verbose']
    );

    // 5. Contract Test Audit
    await audit.runTestSuite(
        'Contract Test Audit',
        'pnpm',
        ['exec', 'vitest', 'run', 'tests/contracts', '--reporter=verbose']
    );

    // 6. E2E Functionality Audit (if server is running)
    if (process.env.SKIP_E2E !== 'true') {
        await audit.runTestSuite(
            'E2E Functionality Audit',
            'pnpm',
            ['exec', 'playwright', 'test', 'tests-e2e/functionality-audit.spec.ts', '--reporter=line']
        );
    }

    // 7. Build and Type Check Audit
    await audit.runTestSuite(
        'Build Audit',
        'pnpm',
        ['build']
    );

    await audit.runTestSuite(
        'Type Check Audit',
        'pnpm',
        ['type-check']
    );

    // 8. Lint Audit
    await audit.runTestSuite(
        'Lint Audit',
        'pnpm',
        ['lint']
    );

    // Generate and save report
    const report = audit.generateReport();
    await audit.saveReport();

    return report;
}

// Export for programmatic use
export { AuditRunner };

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
    runComprehensiveAudit()
        .then(report => {
            process.exit(report.success ? 0 : 1);
        })
        .catch(error => {
            console.error('❌ Comprehensive audit failed:', error);
            process.exit(1);
        });
}

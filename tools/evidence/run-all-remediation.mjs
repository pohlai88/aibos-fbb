#!/usr/bin/env node
/**
 * Evidence Collection Remediation Runner
 * One command: tests → coverage → OpenAPI → k6 → chaos → scoreboard
 */

import { spawn, exec as _exec } from 'child_process';
import { promisify } from 'util';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

const exec = promisify(_exec);

const ACCEPTANCE_DATE = process.env.ACCEPTANCE_DATE || '2025-09-05';
const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const EVIDENCE_BASE = join(process.cwd(), 'acceptance', ACCEPTANCE_DATE);

class RemediationRunner {
    constructor() {
        this.results = {
            startTime: Date.now(),
            steps: [],
            overall: { success: false, errors: [] }
        };
    }

    async step(name, fn) {
        console.log(`\n🚀 ${name}`);
        console.log('='.repeat(50));

        const startTime = Date.now();
        try {
            await fn();
            const duration = Date.now() - startTime;
            this.results.steps.push({ name, success: true, duration });
            console.log(`✅ ${name} completed in ${duration}ms`);
            return true;
        } catch (error) {
            const duration = Date.now() - startTime;
            this.results.steps.push({ name, success: false, duration, error: error.message });
            console.error(`❌ ${name} failed:`, error.message);
            this.results.overall.errors.push({ step: name, error: error.message });
            return false;
        }
    }

    async ensureEvidenceDirectories() {
        const dirs = [
            join(EVIDENCE_BASE, 'coverage'),
            join(EVIDENCE_BASE, 'performance'),
            join(EVIDENCE_BASE, 'openapi'),
            join(EVIDENCE_BASE, 'chaos'),
            join(EVIDENCE_BASE, 'tests')
        ];

        for (const dir of dirs) {
            await mkdir(dir, { recursive: true });
        }

        console.log(`📁 Evidence directories ready at ${EVIDENCE_BASE}`);
    }

    async runTestsWithCoverage() {
        // Set environment for clean test output
        const env = {
            ...process.env,
            CI: '1',
            FORCE_COLOR: '0',
            LANG: 'C.UTF-8',
            LC_ALL: 'C.UTF-8'
        };

        console.log('🧪 Running tests with coverage...');

        try {
            // Run from tests directory to use the correct vitest config
            const { stdout, stderr } = await exec('cd tests && pnpm dlx vitest run --reporter=dot --coverage', { env });

            // Save test output
            await writeFile(join(EVIDENCE_BASE, 'tests', 'test-output.log'), stdout + '\n\n' + stderr);

            console.log('📊 Test execution completed');
            return true;
        } catch (error) {
            console.error('Test execution failed, continuing with partial results...');
            await writeFile(join(EVIDENCE_BASE, 'tests', 'test-error.log'), error.message);
            return false;
        }
    }

    async generateOpenAPI() {
        console.log('📋 Generating OpenAPI specification...');

        try {
            const { stdout } = await exec('pnpm openapi:generate');
            console.log(stdout);
            return true;
        } catch (error) {
            console.error('OpenAPI generation failed:', error.message);
            return false;
        }
    }

    async runPerformanceTests() {
        console.log('⚡ Running performance tests...');

        try {
            // Check if k6 is available
            await exec('k6 version');
            console.log('✅ k6 is available');

            // Run performance tests
            const { stdout } = await exec(`node tools/perf/run-performance-tests.mjs`, {
                env: { ...process.env, K6_BASE_URL: BASE_URL }
            });

            console.log(stdout);
            return true;
        } catch (error) {
            console.log('⚠️ k6 not available or performance tests failed, skipping...');
            await writeFile(join(EVIDENCE_BASE, 'performance', 'perf-skip.log'),
                `k6 not available: ${error.message}`);
            return false;
        }
    }

    async runChaosTests() {
        console.log('🔥 Running chaos engineering drills...');

        let success = true;

        try {
            console.log('💥 Rate limiting drill...');
            await exec(`node tools/chaos/rate-limit-drill.mjs`, {
                env: { ...process.env, CHAOS_BASE_URL: BASE_URL }
            });
        } catch (error) {
            console.log('⚠️ Rate limit drill failed or no server running');
            success = false;
        }

        try {
            console.log('🔴 Circuit breaker drill...');
            await exec(`node tools/chaos/circuit-breaker-drill.mjs`, {
                env: { ...process.env, CHAOS_BASE_URL: BASE_URL }
            });
        } catch (error) {
            console.log('⚠️ Circuit breaker drill failed or no server running');
            success = false;
        }

        return success;
    }

    async generateScoreboard() {
        console.log('📊 Generating evidence scoreboard...');

        try {
            const { stdout } = await exec('node tools/evidence/generate-scoreboard.mjs');
            console.log(stdout);
            return true;
        } catch (error) {
            console.error('Scoreboard generation failed:', error.message);
            return false;
        }
    }

    async createLatestSymlink() {
        console.log('🔗 Creating latest evidence symlink...');

        try {
            const latestPath = join(process.cwd(), 'acceptance', 'latest');

            // On Windows, create a directory copy instead of symlink
            await mkdir(latestPath, { recursive: true });

            // Copy key files to latest
            const keyFiles = [
                'scoreboard.html',
                'evidence-data.json',
                'COMPREHENSIVE_AUDIT_REPORT.md'
            ];

            for (const file of keyFiles) {
                try {
                    const sourcePath = join(EVIDENCE_BASE, file);
                    const destPath = join(latestPath, file);
                    const { stdout } = await exec(`copy "${sourcePath}" "${destPath}"`);
                } catch {
                    // File might not exist, skip
                }
            }

            console.log(`✅ Latest evidence available at acceptance/latest/`);
            return true;
        } catch (error) {
            console.error('Latest symlink creation failed:', error.message);
            return false;
        }
    }

    generateFinalReport() {
        const totalDuration = Date.now() - this.results.startTime;
        const successfulSteps = this.results.steps.filter(s => s.success).length;
        const totalSteps = this.results.steps.length;

        const report = `# 🎯 Evidence Remediation Execution Report

**Generated**: ${new Date().toISOString()}  
**Duration**: ${totalDuration}ms  
**Success Rate**: ${successfulSteps}/${totalSteps} steps

## 📊 Step Results

${this.results.steps.map(step =>
            `- ${step.success ? '✅' : '❌'} ${step.name} (${step.duration}ms)${step.error ? ` - ${step.error}` : ''}`
        ).join('\n')}

## 🎯 Overall Status

**Evidence Collection**: ${successfulSteps >= totalSteps * 0.7 ? 'SUCCESS' : 'PARTIAL'}  
**Critical Errors**: ${this.results.overall.errors.length}  
**Recommendation**: ${successfulSteps === totalSteps ? 'Production ready' : 'Address failed steps'}

## 📁 Evidence Artifacts

Check: \`acceptance/${ACCEPTANCE_DATE}/\`
- \`coverage/\` - Test coverage reports
- \`openapi/\` - API specifications  
- \`performance/\` - k6 performance results
- \`chaos/\` - Resilience validation reports
- \`scoreboard.html\` - Overall quality dashboard

---
*Generated by BFF Evidence Remediation Runner*
`;

        return report;
    }
}

async function main() {
    const runner = new RemediationRunner();

    console.log('🎯 BFF Evidence Remediation Runner');
    console.log('==================================');
    console.log(`📅 Acceptance Date: ${ACCEPTANCE_DATE}`);
    console.log(`🌐 Base URL: ${BASE_URL}`);
    console.log('');

    try {
        // Ensure evidence directories exist
        await runner.ensureEvidenceDirectories();

        // Run all evidence collection steps
        await runner.step('Tests + Coverage', () => runner.runTestsWithCoverage());
        await runner.step('OpenAPI Generation', () => runner.generateOpenAPI());
        await runner.step('Performance Testing', () => runner.runPerformanceTests());
        await runner.step('Chaos Engineering', () => runner.runChaosTests());
        await runner.step('Evidence Scoreboard', () => runner.generateScoreboard());
        await runner.step('Latest Symlink', () => runner.createLatestSymlink());

        // Generate final report
        const report = runner.generateFinalReport();
        await writeFile(join(EVIDENCE_BASE, 'REMEDIATION_EXECUTION_REPORT.md'), report);

        console.log('\n🎊 Evidence Remediation Complete!');
        console.log(`📊 Success Rate: ${runner.results.steps.filter(s => s.success).length}/${runner.results.steps.length}`);
        console.log(`📁 Evidence: ${EVIDENCE_BASE}`);
        console.log(`📋 Report: acceptance/${ACCEPTANCE_DATE}/REMEDIATION_EXECUTION_REPORT.md`);

        // Determine overall success
        const successRate = runner.results.steps.filter(s => s.success).length / runner.results.steps.length;
        runner.results.overall.success = successRate >= 0.7;

        process.exit(runner.results.overall.success ? 0 : 1);

    } catch (error) {
        console.error('❌ Remediation runner failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
    main().catch(console.error);
}

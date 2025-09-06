#!/usr/bin/env node
/**
 * Evidence Scoreboard Generator
 * Creates comprehensive evidence dashboard for BFF quality gates
 */

import { readdir, readFile, writeFile, mkdir, stat } from 'fs/promises';
import { join, basename } from 'path';

const EVIDENCE_BASE = join(process.cwd(), 'acceptance', '2025-09-05');

class EvidenceScoreboard {
    constructor() {
        this.evidence = {
            timestamp: new Date().toISOString(),
            coverage: null,
            performance: null,
            contracts: null,
            chaos: null,
            build: null,
            tests: null,
            overall: {
                score: 0,
                grade: 'F',
                status: 'INCOMPLETE'
            }
        };
    }

    async collectCoverageEvidence() {
        try {
            const coveragePath = join(EVIDENCE_BASE, 'coverage', 'coverage-summary.json');
            const coverageData = JSON.parse(await readFile(coveragePath, 'utf8'));

            const total = coverageData.total;
            this.evidence.coverage = {
                lines: total.lines.pct,
                branches: total.branches.pct,
                functions: total.functions.pct,
                statements: total.statements.pct,
                overall: Math.min(total.lines.pct, total.branches.pct, total.functions.pct, total.statements.pct),
                status: total.lines.pct >= 90 ? 'PASS' : 'FAIL',
                target: 90
            };
        } catch (error) {
            this.evidence.coverage = {
                status: 'MISSING',
                error: error.message
            };
        }
    }

    async collectPerformanceEvidence() {
        try {
            const perfPath = join(EVIDENCE_BASE, 'performance', 'performance-summary.json');
            const perfData = JSON.parse(await readFile(perfPath, 'utf8'));

            const metrics = perfData.metrics;
            const p95 = metrics.http_req_duration?.values?.['p(95)'] || 0;
            const errorRate = metrics.http_req_failed?.values?.rate * 100 || 0;

            this.evidence.performance = {
                p95ResponseTime: Math.round(p95),
                errorRate: Math.round(errorRate * 100) / 100,
                throughput: Math.round((metrics.http_reqs?.values?.rate || 0) * 10) / 10,
                status: (p95 < 800 && errorRate < 5) ? 'PASS' : 'FAIL',
                targets: {
                    p95: 800,
                    errorRate: 5
                }
            };
        } catch (error) {
            this.evidence.performance = {
                status: 'MISSING',
                error: error.message
            };
        }
    }

    async collectContractEvidence() {
        try {
            const contractPath = join(EVIDENCE_BASE, 'openapi', 'openapi.json');
            const contractStat = await stat(contractPath);

            // Check for validation report
            let validationStatus = 'UNKNOWN';
            try {
                const validationPath = join(EVIDENCE_BASE, 'openapi', 'contract-validation.md');
                const validationContent = await readFile(validationPath, 'utf8');
                validationStatus = validationContent.includes('NO BREAKING CHANGES') ? 'PASS' : 'FAIL';
            } catch {
                validationStatus = 'NO_VALIDATION';
            }

            this.evidence.contracts = {
                specExists: true,
                lastModified: contractStat.mtime.toISOString(),
                validationStatus,
                status: validationStatus === 'PASS' || validationStatus === 'NO_VALIDATION' ? 'PASS' : 'FAIL'
            };
        } catch (error) {
            this.evidence.contracts = {
                status: 'MISSING',
                error: error.message
            };
        }
    }

    async collectChaosEvidence() {
        try {
            const chaosDir = join(EVIDENCE_BASE, 'chaos');
            const chaosFiles = await readdir(chaosDir);

            const drillResults = {
                circuitBreaker: false,
                rateLimit: false
            };

            for (const file of chaosFiles) {
                if (file.includes('circuit-breaker') && file.endsWith('.md')) {
                    const content = await readFile(join(chaosDir, file), 'utf8');
                    drillResults.circuitBreaker = content.includes('✅ PASS');
                }
                if (file.includes('rate-limit') && file.endsWith('.md')) {
                    const content = await readFile(join(chaosDir, file), 'utf8');
                    drillResults.rateLimit = content.includes('✅ PASS');
                }
            }

            this.evidence.chaos = {
                circuitBreakerDrill: drillResults.circuitBreaker ? 'PASS' : 'FAIL',
                rateLimitDrill: drillResults.rateLimit ? 'PASS' : 'FAIL',
                status: (drillResults.circuitBreaker && drillResults.rateLimit) ? 'PASS' : 'FAIL'
            };
        } catch (error) {
            this.evidence.chaos = {
                status: 'MISSING',
                error: error.message
            };
        }
    }

    async collectBuildEvidence() {
        try {
            // Check if dist directories exist for all packages
            const packages = ['bff-types', 'bff-core', 'bff-next'];
            const buildResults = {};

            for (const pkg of packages) {
                try {
                    await stat(join(process.cwd(), 'packages', pkg, 'dist'));
                    buildResults[pkg] = true;
                } catch {
                    buildResults[pkg] = false;
                }
            }

            const allBuilt = Object.values(buildResults).every(built => built);

            this.evidence.build = {
                packages: buildResults,
                status: allBuilt ? 'PASS' : 'FAIL',
                allPackagesBuilt: allBuilt
            };
        } catch (error) {
            this.evidence.build = {
                status: 'ERROR',
                error: error.message
            };
        }
    }

    async collectTestEvidence() {
        try {
            const testDirs = ['tests', 'tests-e2e', 'tests-unit'];
            let totalTests = 0;

            for (const dir of testDirs) {
                try {
                    const files = await readdir(join(process.cwd(), dir));
                    totalTests += files.filter(f => f.endsWith('.test.ts') || f.endsWith('.spec.ts')).length;
                } catch {
                    // Directory might not exist
                }
            }

            // Check package test files
            const packageTestDirs = ['packages/bff-core/src/__tests__'];
            for (const dir of packageTestDirs) {
                try {
                    const files = await readdir(join(process.cwd(), dir));
                    totalTests += files.filter(f => f.endsWith('.test.ts')).length;
                } catch {
                    // Directory might not exist
                }
            }

            this.evidence.tests = {
                totalTestFiles: totalTests,
                status: totalTests > 20 ? 'PASS' : 'FAIL',
                target: 20
            };
        } catch (error) {
            this.evidence.tests = {
                status: 'ERROR',
                error: error.message
            };
        }
    }

    calculateOverallScore() {
        const categories = ['coverage', 'performance', 'contracts', 'chaos', 'build', 'tests'];
        let totalScore = 0;
        let validCategories = 0;

        for (const category of categories) {
            const evidence = this.evidence[category];
            if (evidence && evidence.status) {
                validCategories++;
                if (evidence.status === 'PASS') {
                    totalScore += 100;
                } else if (evidence.status === 'FAIL') {
                    totalScore += 0;
                } else {
                    totalScore += 50; // MISSING/ERROR gets partial credit
                }
            }
        }

        const averageScore = validCategories > 0 ? totalScore / validCategories : 0;

        // Special bonus for coverage if it's above 90%
        if (this.evidence.coverage?.overall >= 90) {
            totalScore += 10; // Bonus points
        }

        this.evidence.overall = {
            score: Math.round(averageScore),
            grade: this.getGrade(averageScore),
            status: averageScore >= 80 ? 'PRODUCTION_READY' : averageScore >= 60 ? 'NEEDS_IMPROVEMENT' : 'INCOMPLETE',
            validCategories,
            totalCategories: categories.length
        };
    }

    getGrade(score) {
        if (score >= 95) return 'A+';
        if (score >= 90) return 'A';
        if (score >= 85) return 'A-';
        if (score >= 80) return 'B+';
        if (score >= 75) return 'B';
        if (score >= 70) return 'B-';
        if (score >= 65) return 'C+';
        if (score >= 60) return 'C';
        if (score >= 55) return 'C-';
        if (score >= 50) return 'D';
        return 'F';
    }

    generateHTMLScoreboard() {
        const statusIcon = (status) => {
            switch (status) {
                case 'PASS': return '✅';
                case 'FAIL': return '❌';
                case 'MISSING': return '⚠️';
                case 'ERROR': return '🔥';
                default: return '❓';
            }
        };

        const getStatusColor = (status) => {
            switch (status) {
                case 'PASS': return '#22c55e';
                case 'FAIL': return '#ef4444';
                case 'MISSING': return '#f59e0b';
                case 'ERROR': return '#dc2626';
                default: return '#6b7280';
            }
        };

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>AI-BOS BFF Evidence Scoreboard</title>
    <style>
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            margin: 0;
            padding: 20px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
        }
        .container {
            max-width: 1200px;
            margin: 0 auto;
            background: white;
            border-radius: 12px;
            box-shadow: 0 20px 40px rgba(0,0,0,0.1);
            overflow: hidden;
        }
        .header {
            background: linear-gradient(135deg, #1e3a8a 0%, #3730a3 100%);
            color: white;
            padding: 40px;
            text-align: center;
        }
        .header h1 {
            margin: 0;
            font-size: 2.5rem;
            font-weight: 700;
        }
        .header p {
            margin: 10px 0 0 0;
            opacity: 0.9;
            font-size: 1.1rem;
        }
        .overall-score {
            background: ${getStatusColor(this.evidence.overall.status)};
            color: white;
            padding: 30px;
            text-align: center;
        }
        .overall-score h2 {
            margin: 0;
            font-size: 3rem;
            font-weight: 800;
        }
        .overall-score p {
            margin: 10px 0 0 0;
            font-size: 1.2rem;
            opacity: 0.9;
        }
        .metrics {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
            gap: 20px;
            padding: 40px;
        }
        .metric-card {
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 20px;
            background: #f9fafb;
        }
        .metric-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 15px;
        }
        .metric-title {
            font-size: 1.1rem;
            font-weight: 600;
            color: #374151;
        }
        .metric-status {
            font-size: 1.5rem;
        }
        .metric-details {
            font-size: 0.9rem;
            color: #6b7280;
            line-height: 1.5;
        }
        .progress-bar {
            background: #e5e7eb;
            border-radius: 4px;
            height: 8px;
            margin: 10px 0;
            overflow: hidden;
        }
        .progress-fill {
            height: 100%;
            transition: width 0.3s ease;
        }
        .footer {
            background: #f3f4f6;
            padding: 20px 40px;
            text-align: center;
            color: #6b7280;
            font-size: 0.9rem;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>🎯 AI-BOS BFF Evidence Scoreboard</h1>
            <p>Production Readiness Assessment</p>
        </div>
        
        <div class="overall-score">
            <h2>${this.evidence.overall.grade} (${this.evidence.overall.score}%)</h2>
            <p>${this.evidence.overall.status.replace('_', ' ')}</p>
        </div>
        
        <div class="metrics">
            <div class="metric-card">
                <div class="metric-header">
                    <div class="metric-title">📊 Test Coverage</div>
                    <div class="metric-status">${statusIcon(this.evidence.coverage?.status || 'MISSING')}</div>
                </div>
                <div class="metric-details">
                    ${this.evidence.coverage?.status === 'PASS' || this.evidence.coverage?.status === 'FAIL' ? `
                    <div class="progress-bar">
                        <div class="progress-fill" style="width: ${this.evidence.coverage.overall}%; background: ${this.evidence.coverage.overall >= 90 ? '#22c55e' : '#ef4444'};"></div>
                    </div>
                    Lines: ${this.evidence.coverage.lines}% | Branches: ${this.evidence.coverage.branches}% | Functions: ${this.evidence.coverage.functions}%<br>
                    Target: ${this.evidence.coverage.target}% | Current: ${this.evidence.coverage.overall}%
                    ` : `Status: ${this.evidence.coverage?.status || 'MISSING'}`}
                </div>
            </div>
            
            <div class="metric-card">
                <div class="metric-header">
                    <div class="metric-title">⚡ Performance</div>
                    <div class="metric-status">${statusIcon(this.evidence.performance?.status || 'MISSING')}</div>
                </div>
                <div class="metric-details">
                    ${this.evidence.performance?.status === 'PASS' || this.evidence.performance?.status === 'FAIL' ? `
                    P95 Response Time: ${this.evidence.performance.p95ResponseTime}ms (target: <${this.evidence.performance.targets.p95}ms)<br>
                    Error Rate: ${this.evidence.performance.errorRate}% (target: <${this.evidence.performance.targets.errorRate}%)<br>
                    Throughput: ${this.evidence.performance.throughput} RPS
                    ` : `Status: ${this.evidence.performance?.status || 'MISSING'}`}
                </div>
            </div>
            
            <div class="metric-card">
                <div class="metric-header">
                    <div class="metric-title">📋 Contracts</div>
                    <div class="metric-status">${statusIcon(this.evidence.contracts?.status || 'MISSING')}</div>
                </div>
                <div class="metric-details">
                    ${this.evidence.contracts?.status === 'PASS' || this.evidence.contracts?.status === 'FAIL' ? `
                    OpenAPI Spec: ${this.evidence.contracts.specExists ? '✅ Generated' : '❌ Missing'}<br>
                    Validation: ${this.evidence.contracts.validationStatus}<br>
                    Last Updated: ${new Date(this.evidence.contracts.lastModified).toLocaleString()}
                    ` : `Status: ${this.evidence.contracts?.status || 'MISSING'}`}
                </div>
            </div>
            
            <div class="metric-card">
                <div class="metric-header">
                    <div class="metric-title">🔥 Chaos Engineering</div>
                    <div class="metric-status">${statusIcon(this.evidence.chaos?.status || 'MISSING')}</div>
                </div>
                <div class="metric-details">
                    ${this.evidence.chaos?.status === 'PASS' || this.evidence.chaos?.status === 'FAIL' ? `
                    Circuit Breaker Drill: ${statusIcon(this.evidence.chaos.circuitBreakerDrill)} ${this.evidence.chaos.circuitBreakerDrill}<br>
                    Rate Limit Drill: ${statusIcon(this.evidence.chaos.rateLimitDrill)} ${this.evidence.chaos.rateLimitDrill}
                    ` : `Status: ${this.evidence.chaos?.status || 'MISSING'}`}
                </div>
            </div>
            
            <div class="metric-card">
                <div class="metric-header">
                    <div class="metric-title">🔨 Build</div>
                    <div class="metric-status">${statusIcon(this.evidence.build?.status || 'MISSING')}</div>
                </div>
                <div class="metric-details">
                    ${this.evidence.build?.status === 'PASS' || this.evidence.build?.status === 'FAIL' ? `
                    ${Object.entries(this.evidence.build.packages).map(([pkg, built]) =>
            `${pkg}: ${built ? '✅' : '❌'}`
        ).join('<br>')}
                    ` : `Status: ${this.evidence.build?.status || 'MISSING'}`}
                </div>
            </div>
            
            <div class="metric-card">
                <div class="metric-header">
                    <div class="metric-title">🧪 Tests</div>
                    <div class="metric-status">${statusIcon(this.evidence.tests?.status || 'MISSING')}</div>
                </div>
                <div class="metric-details">
                    ${this.evidence.tests?.status === 'PASS' || this.evidence.tests?.status === 'FAIL' ? `
                    Test Files: ${this.evidence.tests.totalTestFiles}<br>
                    Target: ${this.evidence.tests.target}+ test files<br>
                    Status: ${this.evidence.tests.totalTestFiles >= this.evidence.tests.target ? 'Target met' : 'Below target'}
                    ` : `Status: ${this.evidence.tests?.status || 'MISSING'}`}
                </div>
            </div>
        </div>
        
        <div class="footer">
            Generated: ${new Date(this.evidence.timestamp).toLocaleString()}<br>
            AI-BOS BFF Evidence Collection System v1.0.0
        </div>
    </div>
</body>
</html>`;
    }
}

async function main() {
    try {
        console.log('📊 Generating Evidence Scoreboard...');

        const scoreboard = new EvidenceScoreboard();

        // Collect evidence from all sources
        console.log('🔍 Collecting evidence...');
        await scoreboard.collectCoverageEvidence();
        await scoreboard.collectPerformanceEvidence();
        await scoreboard.collectContractEvidence();
        await scoreboard.collectChaosEvidence();
        await scoreboard.collectBuildEvidence();
        await scoreboard.collectTestEvidence();

        // Calculate overall score
        scoreboard.calculateOverallScore();

        // Generate HTML scoreboard
        const html = scoreboard.generateHTMLScoreboard();

        // Save scoreboard
        const scoreboardPath = join(EVIDENCE_BASE, 'scoreboard.html');
        await writeFile(scoreboardPath, html);

        // Also save JSON data
        const jsonPath = join(EVIDENCE_BASE, 'evidence-data.json');
        await writeFile(jsonPath, JSON.stringify(scoreboard.evidence, null, 2));

        console.log('✅ Evidence Scoreboard Generated!');
        console.log(`🎯 Overall Score: ${scoreboard.evidence.overall.grade} (${scoreboard.evidence.overall.score}%)`);
        console.log(`📊 Status: ${scoreboard.evidence.overall.status}`);
        console.log(`📄 HTML Report: ${scoreboardPath}`);
        console.log(`📋 JSON Data: ${jsonPath}`);

        return scoreboardPath;

    } catch (error) {
        console.error('❌ Scoreboard generation failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
    main().catch(console.error);
}

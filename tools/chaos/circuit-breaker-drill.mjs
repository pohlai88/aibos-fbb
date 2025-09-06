#!/usr/bin/env node
/**
 * Circuit Breaker Chaos Engineering Drill
 * Validates circuit breaker behavior under failure conditions
 */

import { setTimeout } from 'timers/promises';

const BASE_URL = process.env.CHAOS_BASE_URL || 'http://localhost:3000';
const DRILL_DURATION = parseInt(process.env.CHAOS_DURATION || '60000'); // 1 minute default

// Circuit breaker configuration (should match our implementation)
const BREAKER_CONFIG = {
    failureThreshold: 5,      // Opens after 5 failures
    resetTimeout: 30000,      // 30 second reset timeout
    halfOpenRequests: 2       // 2 requests in half-open state
};

class CircuitBreakerDrill {
    constructor(baseUrl) {
        this.baseUrl = baseUrl;
        this.results = {
            totalRequests: 0,
            successfulRequests: 0,
            failedRequests: 0,
            rateLimitedRequests: 0,
            circuitOpenRequests: 0,
            stateTransitions: [],
            timings: {
                startTime: 0,
                endTime: 0,
                failureDetectionTime: 0,
                circuitOpenTime: 0,
                circuitRecoveryTime: 0
            }
        };
    }

    async makeRequest(path = '/api/erp/resource/Customer?limit_page_length=1') {
        const startTime = Date.now();

        try {
            const response = await fetch(`${this.baseUrl}${path}`, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json',
                    'X-Request-ID': `chaos-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
                },
                timeout: 5000
            });

            const endTime = Date.now();
            const duration = endTime - startTime;

            // Extract circuit breaker state from headers
            const breakerState = response.headers.get('x-circuit-breaker') || 'UNKNOWN';
            const rateLimitRemaining = response.headers.get('x-ratelimit-remaining');

            this.results.totalRequests++;

            if (response.status === 200) {
                this.results.successfulRequests++;
            } else if (response.status === 429) {
                this.results.rateLimitedRequests++;
            } else {
                this.results.failedRequests++;
            }

            // Record circuit breaker state changes
            if (breakerState === 'OPEN' || breakerState === 'HALF_OPEN') {
                this.results.circuitOpenRequests++;
                this.recordStateTransition(breakerState, response.status, duration);
            }

            return {
                success: response.status === 200,
                status: response.status,
                breakerState,
                duration,
                rateLimitRemaining: rateLimitRemaining ? parseInt(rateLimitRemaining) : null
            };

        } catch (error) {
            this.results.totalRequests++;
            this.results.failedRequests++;

            return {
                success: false,
                status: 0,
                breakerState: 'ERROR',
                duration: Date.now() - startTime,
                error: error.message
            };
        }
    }

    recordStateTransition(state, status, duration) {
        const transition = {
            timestamp: Date.now(),
            state,
            status,
            duration
        };

        this.results.stateTransitions.push(transition);

        // Record key timing events
        if (state === 'OPEN' && !this.results.timings.circuitOpenTime) {
            this.results.timings.circuitOpenTime = transition.timestamp;
            console.log(`🔴 Circuit breaker OPENED at ${new Date(transition.timestamp).toISOString()}`);
        }

        if (state === 'HALF_OPEN' && this.results.timings.circuitOpenTime) {
            this.results.timings.circuitRecoveryTime = transition.timestamp;
            const recoveryDuration = transition.timestamp - this.results.timings.circuitOpenTime;
            console.log(`🟡 Circuit breaker HALF_OPEN after ${recoveryDuration}ms`);
        }
    }

    async runFailureScenario() {
        console.log('🔥 Phase 1: Triggering circuit breaker with rapid failures...');

        // Send rapid requests to trigger circuit breaker
        const failurePromises = [];
        for (let i = 0; i < BREAKER_CONFIG.failureThreshold + 2; i++) {
            failurePromises.push(this.makeRequest('/api/erp/resource/NonExistentResource'));
            await setTimeout(100); // Small delay to avoid overwhelming
        }

        await Promise.all(failurePromises);

        // Wait for circuit breaker to open
        await setTimeout(1000);

        console.log('🔴 Phase 2: Testing circuit breaker OPEN state...');

        // Test requests while circuit is open (should fail fast)
        for (let i = 0; i < 5; i++) {
            const result = await this.makeRequest();
            console.log(`   Request ${i + 1}: Status ${result.status}, Breaker: ${result.breakerState}, Duration: ${result.duration}ms`);
            await setTimeout(500);
        }
    }

    async runRecoveryScenario() {
        console.log('🟡 Phase 3: Testing circuit breaker recovery...');

        // Wait for reset timeout
        const waitTime = BREAKER_CONFIG.resetTimeout;
        console.log(`   Waiting ${waitTime}ms for circuit breaker reset timeout...`);
        await setTimeout(waitTime);

        // Test half-open state
        console.log('🟡 Testing HALF_OPEN state...');
        for (let i = 0; i < BREAKER_CONFIG.halfOpenRequests + 1; i++) {
            const result = await this.makeRequest();
            console.log(`   Half-open request ${i + 1}: Status ${result.status}, Breaker: ${result.breakerState}, Duration: ${result.duration}ms`);
            await setTimeout(1000);
        }
    }

    async runLoadTestScenario() {
        console.log('🟢 Phase 4: Testing normal load with healthy circuit...');

        // Send normal requests to verify recovery
        for (let i = 0; i < 10; i++) {
            const result = await this.makeRequest();
            console.log(`   Normal request ${i + 1}: Status ${result.status}, Breaker: ${result.breakerState}, Duration: ${result.duration}ms`);
            await setTimeout(1000);
        }
    }

    generateReport() {
        const totalDuration = this.results.timings.endTime - this.results.timings.startTime;
        const openTime = this.results.timings.circuitOpenTime - this.results.timings.startTime;
        const recoveryTime = this.results.timings.circuitRecoveryTime ?
            this.results.timings.circuitRecoveryTime - this.results.timings.circuitOpenTime : 0;

        return `# 🔥 Circuit Breaker Chaos Drill Report

**Generated**: ${new Date().toISOString()}  
**Target**: ${this.baseUrl}  
**Duration**: ${totalDuration}ms  

## 📊 Request Statistics

| Metric | Count | Percentage |
|--------|-------|------------|
| Total Requests | ${this.results.totalRequests} | 100% |
| Successful | ${this.results.successfulRequests} | ${((this.results.successfulRequests / this.results.totalRequests) * 100).toFixed(1)}% |
| Failed | ${this.results.failedRequests} | ${((this.results.failedRequests / this.results.totalRequests) * 100).toFixed(1)}% |
| Rate Limited | ${this.results.rateLimitedRequests} | ${((this.results.rateLimitedRequests / this.results.totalRequests) * 100).toFixed(1)}% |
| Circuit Open | ${this.results.circuitOpenRequests} | ${((this.results.circuitOpenRequests / this.results.totalRequests) * 100).toFixed(1)}% |

## ⏱️ Circuit Breaker Timings

- **Failure Detection**: ${openTime}ms after start
- **Recovery Duration**: ${recoveryTime}ms
- **Total Open Time**: ${recoveryTime}ms

## 🔄 State Transitions

${this.results.stateTransitions.map(t =>
            `- ${new Date(t.timestamp).toISOString()}: ${t.state} (Status: ${t.status}, Duration: ${t.duration}ms)`
        ).join('\n')}

## ✅ Validation Results

- **Circuit Opens on Failures**: ${this.results.circuitOpenRequests > 0 ? '✅ PASS' : '❌ FAIL'}
- **Fast Failure While Open**: ${this.results.stateTransitions.some(t => t.state === 'OPEN' && t.duration < 100) ? '✅ PASS' : '❌ FAIL'}
- **Recovery After Timeout**: ${recoveryTime > 0 ? '✅ PASS' : '❌ FAIL'}
- **Normal Operation Restored**: ${this.results.successfulRequests > 0 ? '✅ PASS' : '❌ FAIL'}

## 🎯 Recommendations

${this.results.circuitOpenRequests === 0 ?
                '⚠️ Circuit breaker did not open during drill - check configuration and failure detection logic.' :
                '✅ Circuit breaker behavior validated - operating as expected.'}

---
*Generated by BFF Chaos Engineering Suite*
`;
    }
}

async function main() {
    try {
        console.log('🔥 Circuit Breaker Chaos Engineering Drill');
        console.log('==========================================');
        console.log(`🎯 Target: ${BASE_URL}`);
        console.log(`⏱️ Duration: ${DRILL_DURATION}ms`);
        console.log('');

        const drill = new CircuitBreakerDrill(BASE_URL);
        drill.results.timings.startTime = Date.now();

        // Run chaos scenarios
        await drill.runFailureScenario();
        await drill.runRecoveryScenario();
        await drill.runLoadTestScenario();

        drill.results.timings.endTime = Date.now();

        // Generate and save report
        const report = drill.generateReport();

        const reportPath = join(process.cwd(), 'acceptance', '2025-09-05', 'chaos', 'circuit-breaker-drill.md');
        await mkdir(dirname(reportPath), { recursive: true });
        await writeFile(reportPath, report);

        console.log('\n🎊 Circuit Breaker Chaos Drill Complete!');
        console.log(`📊 Total Requests: ${drill.results.totalRequests}`);
        console.log(`🔴 Circuit Opens: ${drill.results.circuitOpenRequests}`);
        console.log(`📝 Report: ${reportPath}`);

        // Exit with success if circuit breaker behaved correctly
        const success = drill.results.circuitOpenRequests > 0;
        process.exit(success ? 0 : 1);

    } catch (error) {
        console.error('❌ Circuit breaker drill failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
    // Add required imports for file operations
    const { writeFile, mkdir } = await import('fs/promises');
    const { join, dirname } = await import('path');

    main().catch(console.error);
}

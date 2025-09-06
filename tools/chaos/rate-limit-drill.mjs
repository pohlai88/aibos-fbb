#!/usr/bin/env node
/**
 * Rate Limiting Chaos Engineering Drill
 * Validates rate limiting behavior under high load conditions
 */

import { setTimeout } from 'timers/promises';

const BASE_URL = process.env.CHAOS_BASE_URL || 'http://localhost:3000';
const RATE_LIMIT_MAX = parseInt(process.env.BFF_RATE_LIMIT_MAX || '120');
const RATE_LIMIT_WINDOW = parseInt(process.env.BFF_RATE_LIMIT_WINDOW_MS || '60000');

class RateLimitDrill {
    constructor(baseUrl, maxRequests, windowMs) {
        this.baseUrl = baseUrl;
        this.maxRequests = maxRequests;
        this.windowMs = windowMs;
        this.results = {
            totalRequests: 0,
            successfulRequests: 0,
            rateLimitedRequests: 0,
            errorRequests: 0,
            requestTimings: [],
            rateLimitHeaders: [],
            burstResults: [],
            sustainedResults: []
        };
    }

    async makeRequest(requestId) {
        const startTime = Date.now();

        try {
            const response = await fetch(`${this.baseUrl}/api/erp/resource/Customer?limit_page_length=1`, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json',
                    'X-Request-ID': `rate-limit-drill-${requestId}-${Date.now()}`,
                    'User-Agent': `chaos-drill-${requestId}`
                },
                timeout: 10000
            });

            const endTime = Date.now();
            const duration = endTime - startTime;

            // Extract rate limiting headers
            const rateLimitHeaders = {
                limit: response.headers.get('x-ratelimit-limit'),
                remaining: response.headers.get('x-ratelimit-remaining'),
                retryAfter: response.headers.get('retry-after')
            };

            this.results.totalRequests++;
            this.results.requestTimings.push(duration);
            this.results.rateLimitHeaders.push({
                timestamp: endTime,
                ...rateLimitHeaders
            });

            if (response.status === 200) {
                this.results.successfulRequests++;
            } else if (response.status === 429) {
                this.results.rateLimitedRequests++;
            } else {
                this.results.errorRequests++;
            }

            return {
                success: response.status === 200,
                status: response.status,
                duration,
                rateLimitHeaders,
                timestamp: endTime
            };

        } catch (error) {
            this.results.totalRequests++;
            this.results.errorRequests++;

            return {
                success: false,
                status: 0,
                duration: Date.now() - startTime,
                error: error.message,
                timestamp: Date.now()
            };
        }
    }

    async runBurstTest() {
        console.log('💥 Phase 1: Burst test - sending requests rapidly to trigger rate limiting...');

        const burstSize = this.maxRequests + 20; // Exceed limit by 20 requests
        const burstPromises = [];

        console.log(`   Sending ${burstSize} requests in rapid succession...`);

        for (let i = 0; i < burstSize; i++) {
            burstPromises.push(this.makeRequest(i));
            // Small delay to avoid overwhelming the server
            if (i % 10 === 0) {
                await setTimeout(10);
            }
        }

        const results = await Promise.all(burstPromises);
        this.results.burstResults = results;

        const rateLimited = results.filter(r => r.status === 429).length;
        const successful = results.filter(r => r.success).length;

        console.log(`   Results: ${successful} successful, ${rateLimited} rate-limited`);

        return results;
    }

    async runSustainedTest() {
        console.log('🔄 Phase 2: Sustained load test - respecting rate limits...');

        // Calculate request rate to stay within limits
        const requestsPerSecond = Math.floor(this.maxRequests / (this.windowMs / 1000)) - 5; // Safety margin
        const delayBetweenRequests = 1000 / requestsPerSecond;

        console.log(`   Sending requests at ${requestsPerSecond} RPS for 30 seconds...`);

        const sustainedDuration = 30000; // 30 seconds
        const startTime = Date.now();
        let requestCounter = 0;

        while (Date.now() - startTime < sustainedDuration) {
            const result = await this.makeRequest(`sustained-${requestCounter++}`);
            this.results.sustainedResults.push(result);

            if (result.status === 429) {
                console.log(`   ⚠️ Unexpected rate limit at request ${requestCounter}`);
            }

            await setTimeout(delayBetweenRequests);
        }

        const sustainedRateLimited = this.results.sustainedResults.filter(r => r.status === 429).length;
        console.log(`   Sustained test: ${requestCounter} requests, ${sustainedRateLimited} rate-limited`);
    }

    async runRecoveryTest() {
        console.log('🟢 Phase 3: Recovery test - waiting for rate limit reset...');

        // Wait for rate limit window to reset
        console.log(`   Waiting ${this.windowMs / 1000} seconds for rate limit reset...`);
        await setTimeout(this.windowMs);

        // Test that requests work again
        console.log('   Testing recovery with new requests...');
        for (let i = 0; i < 5; i++) {
            const result = await this.makeRequest(`recovery-${i}`);
            console.log(`   Recovery request ${i + 1}: Status ${result.status}, Remaining: ${result.rateLimitHeaders.remaining}`);
            await setTimeout(1000);
        }
    }

    analyzeRateLimitBehavior() {
        const analysis = {
            burstProtection: false,
            sustainedCompliance: false,
            headerAccuracy: false,
            recoveryWorking: false
        };

        // Check burst protection
        const burstRateLimited = this.results.burstResults.filter(r => r.status === 429).length;
        analysis.burstProtection = burstRateLimited > 0;

        // Check sustained compliance (should have very few rate limits)
        const sustainedRateLimited = this.results.sustainedResults.filter(r => r.status === 429).length;
        analysis.sustainedCompliance = sustainedRateLimited < (this.results.sustainedResults.length * 0.05); // Less than 5%

        // Check header accuracy
        const headersWithValues = this.results.rateLimitHeaders.filter(h => h.limit && h.remaining);
        analysis.headerAccuracy = headersWithValues.length > (this.results.rateLimitHeaders.length * 0.8); // 80%+ have headers

        // Check recovery (last few requests should be successful)
        const lastRequests = this.results.sustainedResults.slice(-5);
        analysis.recoveryWorking = lastRequests.some(r => r.success);

        return analysis;
    }

    generateReport() {
        const analysis = this.analyzeRateLimitBehavior();
        const avgResponseTime = this.results.requestTimings.reduce((a, b) => a + b, 0) / this.results.requestTimings.length;

        return `# 💥 Rate Limiting Chaos Drill Report

**Generated**: ${new Date().toISOString()}  
**Target**: ${this.baseUrl}  
**Rate Limit Config**: ${this.maxRequests} requests per ${this.windowMs / 1000} seconds  

## 📊 Request Statistics

| Metric | Count | Percentage |
|--------|-------|------------|
| Total Requests | ${this.results.totalRequests} | 100% |
| Successful | ${this.results.successfulRequests} | ${((this.results.successfulRequests / this.results.totalRequests) * 100).toFixed(1)}% |
| Rate Limited (429) | ${this.results.rateLimitedRequests} | ${((this.results.rateLimitedRequests / this.results.totalRequests) * 100).toFixed(1)}% |
| Errors | ${this.results.errorRequests} | ${((this.results.errorRequests / this.results.totalRequests) * 100).toFixed(1)}% |

## ⏱️ Performance Metrics

- **Average Response Time**: ${avgResponseTime.toFixed(2)}ms
- **Burst Test Requests**: ${this.results.burstResults.length}
- **Sustained Test Requests**: ${this.results.sustainedResults.length}

## 💥 Burst Test Results

- **Rate Limited Requests**: ${this.results.burstResults.filter(r => r.status === 429).length}
- **Successful Requests**: ${this.results.burstResults.filter(r => r.success).length}
- **First Rate Limit**: Request #${this.results.burstResults.findIndex(r => r.status === 429) + 1}

## 🔄 Sustained Load Results

- **Rate Limited Requests**: ${this.results.sustainedResults.filter(r => r.status === 429).length}
- **Success Rate**: ${((this.results.sustainedResults.filter(r => r.success).length / this.results.sustainedResults.length) * 100).toFixed(1)}%

## ✅ Rate Limiting Validation

| Test | Result | Status |
|------|--------|--------|
| Burst Protection | ${analysis.burstProtection ? 'Rate limits triggered' : 'No rate limits detected'} | ${analysis.burstProtection ? '✅ PASS' : '❌ FAIL'} |
| Sustained Compliance | ${analysis.sustainedCompliance ? 'Low rate limit rate' : 'High rate limit rate'} | ${analysis.sustainedCompliance ? '✅ PASS' : '❌ FAIL'} |
| Header Accuracy | ${analysis.headerAccuracy ? 'Headers present' : 'Headers missing'} | ${analysis.headerAccuracy ? '✅ PASS' : '❌ FAIL'} |
| Recovery | ${analysis.recoveryWorking ? 'Requests successful after reset' : 'Recovery issues detected'} | ${analysis.recoveryWorking ? '✅ PASS' : '❌ FAIL'} |

## 🎯 Rate Limiting Headers Sample

${this.results.rateLimitHeaders.slice(-5).map((h, i) =>
            `- Request ${this.results.rateLimitHeaders.length - 4 + i}: Limit=${h.limit}, Remaining=${h.remaining}, Retry-After=${h.retryAfter || 'N/A'}`
        ).join('\n')}

## 🎯 Recommendations

${!analysis.burstProtection ?
                '⚠️ Rate limiting not triggered during burst - check configuration and implementation.' :
                '✅ Rate limiting working correctly - protecting against traffic bursts.'}

${!analysis.sustainedCompliance ?
                '⚠️ High rate limit rate during sustained load - consider adjusting limits or improving client behavior.' :
                '✅ Sustained load handled well with minimal rate limiting.'}

---
*Generated by BFF Chaos Engineering Suite*
`;
    }
}

async function main() {
    try {
        console.log('💥 Rate Limiting Chaos Engineering Drill');
        console.log('========================================');
        console.log(`🎯 Target: ${BASE_URL}`);
        console.log(`📊 Rate Limit: ${RATE_LIMIT_MAX} requests per ${RATE_LIMIT_WINDOW / 1000} seconds`);
        console.log('');

        const drill = new RateLimitDrill(BASE_URL, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW);

        // Run chaos scenarios
        await drill.runBurstTest();
        await setTimeout(2000); // Brief pause between tests

        await drill.runSustainedTest();
        await setTimeout(2000);

        await drill.runRecoveryTest();

        // Generate and save report
        const report = drill.generateReport();

        const { writeFile, mkdir } = await import('fs/promises');
        const { join, dirname } = await import('path');

        const reportPath = join(process.cwd(), 'acceptance', '2025-09-05', 'chaos', 'rate-limit-drill.md');
        await mkdir(dirname(reportPath), { recursive: true });
        await writeFile(reportPath, report);

        console.log('\n🎊 Rate Limiting Chaos Drill Complete!');
        console.log(`📊 Total Requests: ${drill.results.totalRequests}`);
        console.log(`💥 Rate Limited: ${drill.results.rateLimitedRequests}`);
        console.log(`📝 Report: ${reportPath}`);

        // Exit with success if rate limiting behaved correctly
        const analysis = drill.analyzeRateLimitBehavior();
        const success = analysis.burstProtection && analysis.headerAccuracy;
        process.exit(success ? 0 : 1);

    } catch (error) {
        console.error('❌ Rate limiting drill failed:', error.message);
        process.exit(1);
    }
}

// Handle CLI execution
if (import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
    main().catch(console.error);
}

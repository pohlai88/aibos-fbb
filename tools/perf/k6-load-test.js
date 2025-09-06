import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// Custom metrics for BFF-specific monitoring
const errorRate = new Rate('bff_errors');
const responseTime = new Trend('bff_response_time');
const cacheHitRate = new Rate('bff_cache_hits');
const rateLimitRate = new Rate('bff_rate_limits');
const circuitBreakerRate = new Rate('bff_circuit_breaker_opens');

// Environment configuration
const BASE_URL = __ENV.K6_BASE_URL || 'http://localhost:3000';
const TARGET_RPS = parseInt(__ENV.K6_TARGET_RPS || '50');
const DURATION = __ENV.K6_DURATION || '2m';
const RAMP_UP = __ENV.K6_RAMP_UP || '30s';

// Test scenarios matching BFF usage patterns
export const options = {
    scenarios: {
        // Steady load test - normal traffic
        steady_load: {
            executor: 'ramping-vus',
            startVUs: 1,
            stages: [
                { duration: RAMP_UP, target: TARGET_RPS },
                { duration: DURATION, target: TARGET_RPS },
                { duration: '30s', target: 0 },
            ],
            gracefulRampDown: '10s',
        },

        // Spike test - sudden traffic bursts
        spike_test: {
            executor: 'ramping-vus',
            startTime: '3m',
            startVUs: TARGET_RPS,
            stages: [
                { duration: '10s', target: TARGET_RPS * 3 }, // 3x spike
                { duration: '30s', target: TARGET_RPS * 3 },
                { duration: '10s', target: TARGET_RPS },
            ],
            gracefulRampDown: '5s',
        }
    },

    // Performance budgets (SLA enforcement)
    thresholds: {
        // Response time budgets
        'http_req_duration': [
            'p(95)<800',  // 95th percentile under 800ms (uncached)
            'p(90)<500',  // 90th percentile under 500ms 
            'p(50)<200',  // 50th percentile under 200ms
        ],

        // Cached response budgets
        'http_req_duration{cached:true}': [
            'p(95)<500',  // Cached responses under 500ms
            'p(90)<300',
        ],

        // Error rate budgets
        'http_req_failed': ['rate<0.05'], // Less than 5% errors
        'bff_errors': ['rate<0.02'],      // Less than 2% BFF errors

        // Rate limiting should be rare under normal load
        'bff_rate_limits': ['rate<0.1'],  // Less than 10% rate limited

        // Circuit breaker should not open under normal conditions
        'bff_circuit_breaker_opens': ['rate<0.01'], // Less than 1%
    }
};

// Test data - realistic ERP resource requests
const testResources = [
    'Customer',
    'Item',
    'Sales Order',
    'Address',
    'Contact'
];

const testQueries = [
    '?limit_page_length=20',
    '?limit_page_length=50&fields=["name","creation"]',
    '?filters=[["docstatus","=",1]]&limit_page_length=10',
    '?order_by=creation desc&limit_page_length=25'
];

export default function () {
    // Select random resource and query for realistic load distribution
    const resource = testResources[Math.floor(Math.random() * testResources.length)];
    const query = testQueries[Math.floor(Math.random() * testQueries.length)];
    const url = `${BASE_URL}/api/erp/resource/${encodeURIComponent(resource)}${query}`;

    // Add request headers for realistic BFF testing
    const headers = {
        'Accept': 'application/json',
        'User-Agent': 'k6-load-test/1.0',
        'X-Request-ID': `k6-${__VU}-${__ITER}`,
    };

    // Execute request with timing
    const startTime = Date.now();
    const response = http.get(url, { headers, timeout: '10s' });
    const endTime = Date.now();
    const duration = endTime - startTime;

    // Record custom metrics
    responseTime.add(duration);

    // Check response and record metrics
    const success = check(response, {
        'status is 200': (r) => r.status === 200,
        'response time OK': (r) => r.timings.duration < 2000,
        'has BFF envelope': (r) => {
            try {
                const body = JSON.parse(r.body);
                return body.hasOwnProperty('data') || body.hasOwnProperty('error');
            } catch {
                return false;
            }
        },
        'has rate limit headers': (r) => r.headers['x-ratelimit-limit'] !== undefined,
    });

    // Record error metrics
    if (!success) {
        errorRate.add(1);
    } else {
        errorRate.add(0);
    }

    // Check for cache hits (ETag present)
    const isCached = response.headers['etag'] !== undefined;
    cacheHitRate.add(isCached ? 1 : 0);

    // Check for rate limiting
    const isRateLimited = response.status === 429;
    rateLimitRate.add(isRateLimited ? 1 : 0);

    // Check for circuit breaker (custom header from our implementation)
    const breakerState = response.headers['x-circuit-breaker'];
    const isCircuitOpen = breakerState === 'OPEN' || breakerState === 'HALF_OPEN';
    circuitBreakerRate.add(isCircuitOpen ? 1 : 0);

    // Add response body size check for performance monitoring
    if (response.body) {
        check(response, {
            'response size reasonable': (r) => r.body.length < 100000, // 100KB limit
        });
    }

    // Realistic user behavior - brief pause between requests
    sleep(Math.random() * 2 + 1); // 1-3 second pause
}

// Setup function - runs once before test
export function setup() {
    console.log(`🚀 Starting BFF performance test against ${BASE_URL}`);
    console.log(`📊 Target: ${TARGET_RPS} RPS for ${DURATION}`);

    // Warm-up request to ensure services are ready
    const warmupResponse = http.get(`${BASE_URL}/api/health`);
    check(warmupResponse, {
        'warmup successful': (r) => r.status === 200,
    });

    return { timestamp: Date.now() };
}

// Teardown function - runs once after test
export function teardown(data) {
    console.log(`✅ Performance test completed at ${new Date().toISOString()}`);
    console.log(`⏱️ Test duration: ${(Date.now() - data.timestamp) / 1000}s`);
}

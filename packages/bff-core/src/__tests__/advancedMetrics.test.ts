import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MetricsCollector } from '../observability/advancedMetrics';

describe('MetricsCollector', () => {
    let metricsCollector: MetricsCollector;

    const testConfig = {
        enabled: true,
        serviceName: 'bff-test',
        environment: 'test',
        version: '1.0.0',
        path: '/metrics',
        defaultLabels: {
            service: 'bff-core',
            version: '1.0.0'
        }
    };

    beforeEach(() => {
        metricsCollector = new MetricsCollector(testConfig);
    });

    describe('HTTP Request Metrics', () => {
        it('should record HTTP requests', () => {
            expect(() => {
                metricsCollector.recordRequest('GET', '/api/health', 200);
                metricsCollector.recordRequest('POST', '/api/erp/method', 201);
                metricsCollector.recordRequest('GET', '/api/erp/resource', 404);
            }).not.toThrow();
        });

        it('should start and use request timer', () => {
            const endTimer = metricsCollector.startTimer('/api/test', 'GET');

            expect(typeof endTimer).toBe('function');

            // End the timer
            expect(() => {
                endTimer();
            }).not.toThrow();
        });

        it('should record multiple requests with different status codes', () => {
            const requests = [
                { method: 'GET', route: '/api/health', status: 200 },
                { method: 'POST', route: '/api/erp/method', status: 201 },
                { method: 'GET', route: '/api/erp/resource', status: 404 },
                { method: 'POST', route: '/api/erp/upload', status: 500 }
            ];

            requests.forEach(req => {
                expect(() => {
                    metricsCollector.recordRequest(req.method, req.route, req.status);
                }).not.toThrow();
            });
        });
    });

    describe('Circuit Breaker Metrics', () => {
        it('should record circuit breaker state changes', () => {
            expect(() => {
                metricsCollector.recordCircuitBreakerState('erp', 'CLOSED');
                metricsCollector.recordCircuitBreakerState('erp', 'OPEN');
                metricsCollector.recordCircuitBreakerState('erp', 'HALF_OPEN');
            }).not.toThrow();
        });

        it('should record circuit breaker trips', () => {
            expect(() => {
                metricsCollector.recordCircuitBreakerTrip('erp');
                metricsCollector.recordCircuitBreakerTrip('database');
            }).not.toThrow();
        });

        it('should handle multiple downstream services', () => {
            const services = ['erp', 'database', 'cache', 'auth'];

            services.forEach(service => {
                expect(() => {
                    metricsCollector.recordCircuitBreakerState(service, 'CLOSED');
                    metricsCollector.recordCircuitBreakerTrip(service);
                }).not.toThrow();
            });
        });
    });

    describe('Rate Limiting Metrics', () => {
        it('should record rate limit hits', () => {
            expect(() => {
                metricsCollector.recordRateLimitHit('api/erp/resource', 'user');
                metricsCollector.recordRateLimitHit('api/erp/method', 'tenant');
                metricsCollector.recordRateLimitHit('api/erp/upload', 'ip');
            }).not.toThrow();
        });

        it('should handle different endpoint and key types', () => {
            const endpoints = [
                { endpoint: 'api/erp/resource', keyType: 'user' },
                { endpoint: 'api/erp/method', keyType: 'tenant' },
                { endpoint: 'api/erp/upload', keyType: 'ip' },
                { endpoint: 'api/health', keyType: 'global' }
            ];

            endpoints.forEach(({ endpoint, keyType }) => {
                expect(() => {
                    metricsCollector.recordRateLimitHit(endpoint, keyType);
                }).not.toThrow();
            });
        });
    });

    describe('Cache Metrics', () => {
        it('should record cache operations', () => {
            expect(() => {
                metricsCollector.recordCacheOperation('get', 'hit');
                metricsCollector.recordCacheOperation('get', 'miss');
                metricsCollector.recordCacheOperation('set', 'hit');
                metricsCollector.recordCacheOperation('del', 'hit');
            }).not.toThrow();
        });

        it('should record cache errors', () => {
            expect(() => {
                metricsCollector.recordCacheOperation('get', 'error');
                metricsCollector.recordCacheOperation('set', 'error');
                metricsCollector.recordCacheOperation('del', 'error');
            }).not.toThrow();
        });
    });

    describe('Upstream Metrics', () => {
        it('should record upstream requests', () => {
            expect(() => {
                metricsCollector.recordUpstreamRequest('erp', 'get_resource_list', 200, 150);
                metricsCollector.recordUpstreamRequest('erp', 'call_method', 201, 300);
                metricsCollector.recordUpstreamRequest('database', 'query', 200, 50);
            }).not.toThrow();
        });

        it('should record upstream errors', () => {
            expect(() => {
                metricsCollector.recordUpstreamError('erp', 'get_resource_list', 'timeout');
                metricsCollector.recordUpstreamError('erp', 'call_method', 'network_error');
                metricsCollector.recordUpstreamError('database', 'query', 'connection_failed');
            }).not.toThrow();
        });

        it('should handle various upstream services and operations', () => {
            const upstreamCalls = [
                { upstream: 'erp', operation: 'ping', status: 200, duration: 25 },
                { upstream: 'erp', operation: 'get_resource_list', status: 200, duration: 120 },
                { upstream: 'erp', operation: 'call_method', status: 500, duration: 5000 },
                { upstream: 'redis', operation: 'get', status: 200, duration: 5 },
                { upstream: 'redis', operation: 'set', status: 200, duration: 3 }
            ];

            upstreamCalls.forEach(call => {
                expect(() => {
                    metricsCollector.recordUpstreamRequest(
                        call.upstream,
                        call.operation,
                        call.status,
                        call.duration
                    );
                }).not.toThrow();
            });
        });
    });

    describe('Bulkhead Metrics', () => {
        it('should update bulkhead metrics', () => {
            expect(() => {
                metricsCollector.updateBulkheadMetrics('erp', 5, 10);
                metricsCollector.updateBulkheadMetrics('database', 2, 8);
                metricsCollector.updateBulkheadMetrics('cache', 0, 3);
            }).not.toThrow();
        });

        it('should handle zero values', () => {
            expect(() => {
                metricsCollector.updateBulkheadMetrics('erp', 0, 0);
            }).not.toThrow();
        });

        it('should handle high load scenarios', () => {
            expect(() => {
                metricsCollector.updateBulkheadMetrics('erp', 100, 50);
                metricsCollector.updateBulkheadMetrics('erp', 95, 48);
                metricsCollector.updateBulkheadMetrics('erp', 0, 0);
            }).not.toThrow();
        });
    });

    describe('Metrics Registry', () => {
        it('should provide access to metrics registry', () => {
            const registry = metricsCollector.getRegistry();

            expect(registry).toBeTruthy();
            expect(typeof registry.metrics).toBe('function');
        });

        it('should collect metrics in Prometheus format', async () => {
            // Record some metrics
            metricsCollector.recordRequest('GET', '/api/test', 200);
            metricsCollector.recordCircuitBreakerState('erp', 'CLOSED');
            metricsCollector.recordCacheOperation('get', 'hit');

            const registry = metricsCollector.getRegistry();
            const metrics = await registry.metrics();

            expect(typeof metrics).toBe('string');
            expect(metrics.length).toBeGreaterThan(0);
        });

        it('should include default Node.js metrics', async () => {
            const registry = metricsCollector.getRegistry();
            const metrics = await registry.metrics();

            // Should include Node.js default metrics
            expect(metrics).toContain('nodejs_');
        });
    });

    describe('Configuration', () => {
        it('should respect enabled/disabled state', () => {
            const disabledCollector = new MetricsCollector({
                ...testConfig,
                enabled: false
            });

            // Should not throw even when disabled
            expect(() => {
                disabledCollector.recordRequest('GET', '/api/test', 200);
            }).not.toThrow();
        });

        it('should apply default labels', async () => {
            metricsCollector.recordRequest('GET', '/api/test', 200);

            const registry = metricsCollector.getRegistry();
            const metrics = await registry.metrics();

            // Should contain default labels in the HTTP request metrics
            expect(metrics).toContain('bff_http_requests_total');
            expect(metrics).toContain('service="bff-test"'); // Uses testConfig serviceName
            expect(metrics).toContain('version="1.0.0"');
        });

        it('should handle custom service name and environment', () => {
            const customCollector = new MetricsCollector({
                ...testConfig,
                serviceName: 'custom-service',
                environment: 'production'
            });

            expect(() => {
                customCollector.recordRequest('GET', '/api/test', 200);
            }).not.toThrow();
        });
    });

    describe('Error Handling', () => {
        it('should handle invalid metric values gracefully', () => {
            expect(() => {
                metricsCollector.recordUpstreamRequest('erp', 'test', -1, -100);
                metricsCollector.updateBulkheadMetrics('erp', -5, -10);
            }).not.toThrow();
        });

        it('should handle empty or invalid strings', () => {
            expect(() => {
                metricsCollector.recordRequest('', '', 200);
                metricsCollector.recordCircuitBreakerState('', 'CLOSED');
                metricsCollector.recordUpstreamError('', '', '');
            }).not.toThrow();
        });
    });
});
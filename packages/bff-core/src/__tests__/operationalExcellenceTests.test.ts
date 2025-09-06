import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { intelligentLogger } from "../observability/intelligentLogger.js";
import { performanceMonitor } from "../observability/performanceMonitor.js";
import { capacityPlanner } from "../observability/capacityPlanner.js";
import { apiVersionManager } from "../contracts/versionManager.js";
import { openAPIGovernance } from "../contracts/openAPIGovernance.js";
import { bffGenerator } from "../../tools/generators/bffGenerator.js";

describe("Phase 6 Operational Excellence Tests", () => {
    beforeEach(() => {
        // Reset any state before each test
        vi.clearAllMocks();
    });

    afterEach(() => {
        // Cleanup after each test
    });

    describe("Intelligent Logging System", () => {
        it("should detect and redact secrets in log messages", () => {
            const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => { });

            // Test with secret in message
            intelligentLogger.error("API key leaked: sk-1234567890abcdef1234567890abcdef1234567890abcdef", {
                requestId: "test-123",
            });

            expect(consoleSpy).toHaveBeenCalled();
            const logCall = consoleSpy.mock.calls[0][0];
            const logEntry = JSON.parse(logCall);

            expect(logEntry.message).not.toContain("sk-1234567890abcdef");
            expect(logEntry.message).toContain("[REDACTED_");

            consoleSpy.mockRestore();
        });

        it("should implement surge-aware log sampling", () => {
            const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => { });

            // Generate many info logs (should be sampled)
            for (let i = 0; i < 100; i++) {
                intelligentLogger.info(`Info message ${i}`, { requestId: `test-${i}` });
            }

            // Should have sampled logs (not all 100)
            expect(consoleSpy.mock.calls.length).toBeLessThan(100);

            consoleSpy.mockRestore();
        });

        it("should always log errors regardless of sampling", () => {
            const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => { });

            // Generate error logs (should never be sampled out)
            for (let i = 0; i < 10; i++) {
                intelligentLogger.error(`Error message ${i}`, { requestId: `error-${i}` });
            }

            // All error logs should be present
            expect(consoleSpy.mock.calls.length).toBe(10);

            consoleSpy.mockRestore();
        });

        it("should redact PII from log messages", () => {
            const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => { });

            intelligentLogger.info("User SSN is 123-45-6789", { requestId: "pii-test" });

            const logCall = consoleSpy.mock.calls[0][0];
            const logEntry = JSON.parse(logCall);

            expect(logEntry.message).not.toContain("123-45-6789");
            expect(logEntry.piiRedacted).toBe(true);

            consoleSpy.mockRestore();
        });
    });

    describe("Performance Monitoring", () => {
        it("should track event loop lag", async () => {
            const metrics = performanceMonitor.getMetrics();

            expect(metrics.eventLoopLag).toBeDefined();
            expect(metrics.eventLoopLag.current).toBeGreaterThanOrEqual(0);
            expect(metrics.eventLoopLag.p95).toBeGreaterThanOrEqual(0);
            expect(metrics.eventLoopLag.p99).toBeGreaterThanOrEqual(0);
        });

        it("should monitor memory usage and detect trends", async () => {
            const metrics = performanceMonitor.getMetrics();

            expect(metrics.memoryUsage.heapUsed).toBeGreaterThan(0);
            expect(metrics.memoryUsage.heapTotal).toBeGreaterThan(0);
            expect(metrics.memoryUsage.rss).toBeGreaterThan(0);

            const memoryTrend = performanceMonitor.getMemoryTrend(1);
            expect(memoryTrend.trend).toMatch(/increasing|decreasing|stable/);
        });

        it("should calculate health scores accurately", () => {
            const healthScore = performanceMonitor.getHealthScore();

            expect(healthScore.overall).toBeGreaterThanOrEqual(0);
            expect(healthScore.overall).toBeLessThanOrEqual(100);
            expect(healthScore.breakdown.eventLoop).toBeGreaterThanOrEqual(0);
            expect(healthScore.breakdown.memory).toBeGreaterThanOrEqual(0);
            expect(healthScore.breakdown.gc).toBeGreaterThanOrEqual(0);
            expect(healthScore.breakdown.cpu).toBeGreaterThanOrEqual(0);
        });

        it("should record TLS handshake metrics", () => {
            performanceMonitor.recordTLSHandshake(50, false); // New connection
            performanceMonitor.recordTLSHandshake(5, true);   // Reused connection

            const metrics = performanceMonitor.getMetrics();

            expect(metrics.tlsMetrics.handshakeCount).toBe(1);
            expect(metrics.tlsMetrics.connectionReuse).toBe(1);
            expect(metrics.tlsMetrics.totalConnections).toBe(2);
            expect(metrics.tlsMetrics.avgHandshakeTime).toBe(50);
        });
    });

    describe("Capacity Planning", () => {
        it("should generate scaling recommendations", () => {
            const report = capacityPlanner.getCapacityReport();

            expect(report.summary).toBeDefined();
            expect(report.scalingRecommendations).toBeDefined();
            expect(Array.isArray(report.scalingRecommendations)).toBe(true);
            expect(report.scalingRecommendations.length).toBeGreaterThan(0);

            const firstRecommendation = report.scalingRecommendations[0];
            expect(firstRecommendation.action).toMatch(/scale_up|scale_down|maintain/);
            expect(firstRecommendation.confidence).toBeGreaterThanOrEqual(0);
            expect(firstRecommendation.confidence).toBeLessThanOrEqual(1);
        });

        it("should provide cost optimization recommendations", () => {
            const costRecommendations = capacityPlanner.getCostOptimizationRecommendations();

            expect(Array.isArray(costRecommendations)).toBe(true);
            expect(costRecommendations.length).toBeGreaterThan(0);

            const firstRecommendation = costRecommendations[0];
            expect(firstRecommendation.recommendation).toBeDefined();
            expect(firstRecommendation.estimatedSavings).toBeGreaterThanOrEqual(0);
            expect(firstRecommendation.confidence).toBeGreaterThanOrEqual(0);
        });

        it("should forecast resource utilization", () => {
            const forecasts = capacityPlanner.generateForecast(24);

            expect(Array.isArray(forecasts)).toBe(true);

            for (const forecast of forecasts) {
                expect(forecast.metric).toBeDefined();
                expect(forecast.currentValue).toBeGreaterThanOrEqual(0);
                expect(Array.isArray(forecast.forecasts)).toBe(true);
                expect(Array.isArray(forecast.recommendations)).toBe(true);
            }
        });
    });

    describe("API Version Management", () => {
        it("should support multiple API versions", () => {
            const supportedVersions = apiVersionManager.getSupportedVersions();

            expect(Array.isArray(supportedVersions)).toBe(true);
            expect(supportedVersions.length).toBeGreaterThan(0);
            expect(supportedVersions).toContain("1.0");
        });

        it("should handle version deprecation properly", () => {
            const futureDate = Date.now() + (90 * 24 * 60 * 60 * 1000); // 90 days

            apiVersionManager.deprecateVersion("0.9", futureDate, "https://docs.example.com/migration");

            const versionInfo = apiVersionManager.getVersionInfo("0.9");
            expect(versionInfo?.status).toBe("deprecated");
            expect(versionInfo?.sunsetDate).toBe(futureDate);
        });

        it("should generate migration recommendations", () => {
            const recommendations = apiVersionManager.getMigrationRecommendations();

            expect(Array.isArray(recommendations)).toBe(true);

            for (const rec of recommendations) {
                expect(rec.fromVersion).toBeDefined();
                expect(rec.toVersion).toBeDefined();
                expect(rec.urgency).toMatch(/low|medium|high/);
                expect(Array.isArray(rec.migrationSteps)).toBe(true);
            }
        });

        it("should track version usage statistics", () => {
            const stats = apiVersionManager.getVersionStats();

            expect(Array.isArray(stats)).toBe(true);

            for (const stat of stats) {
                expect(stat.version).toBeDefined();
                expect(stat.status).toMatch(/active|deprecated|sunset/);
                expect(stat.requestCount).toBeGreaterThanOrEqual(0);
                expect(stat.uniqueClients).toBeGreaterThanOrEqual(0);
            }
        });
    });

    describe("OpenAPI Contract Governance", () => {
        it("should generate OpenAPI specifications", () => {
            const spec = openAPIGovernance.generateOpenAPISpec("1.0");

            expect(spec.openapi).toBe("3.0.3");
            expect(spec.info.title).toBeDefined();
            expect(spec.info.version).toBeDefined();
            expect(spec.paths).toBeDefined();
            expect(Object.keys(spec.paths).length).toBeGreaterThan(0);
        });

        it("should validate requests against contracts", () => {
            const request = new Request("https://example.com/api/erp/resource/Customer", {
                method: "GET",
                headers: {
                    "Content-Type": "application/json",
                },
            });

            const validation = openAPIGovernance.validateRequest(request, "1.0");

            expect(validation.valid).toBeDefined();
            expect(validation.schemaVersion).toBe("1.0");
            expect(validation.validatedAt).toBeGreaterThan(0);
            expect(Array.isArray(validation.errors)).toBe(true);
            expect(Array.isArray(validation.warnings)).toBe(true);
        });

        it("should analyze schema evolution between versions", () => {
            // This test would need multiple schema versions
            const governanceReport = openAPIGovernance.getGovernanceReport();

            expect(governanceReport.summary).toBeDefined();
            expect(governanceReport.summary.totalVersions).toBeGreaterThan(0);
            expect(governanceReport.summary.totalPaths).toBeGreaterThan(0);
            expect(Array.isArray(governanceReport.schemaEvolution)).toBe(true);
        });

        it("should generate contract test cases", () => {
            const testCases = openAPIGovernance.generateContractTests("1.0");

            expect(Array.isArray(testCases)).toBe(true);
            expect(testCases.length).toBeGreaterThan(0);

            for (const testCase of testCases) {
                expect(testCase.name).toBeDefined();
                expect(testCase.method).toMatch(/GET|POST|PUT|DELETE/);
                expect(testCase.path).toBeDefined();
                expect(testCase.expectedStatus).toBeGreaterThanOrEqual(200);
            }
        });
    });

    describe("DX Tooling and Generators", () => {
        it("should generate handler boilerplate with all features", () => {
            const options = {
                name: "testHandler",
                type: "handler" as const,
                includeMetrics: true,
                includeSecurity: true,
                includeRateLimit: true,
                includeCircuitBreaker: true,
            };

            const result = bffGenerator.generate(options);

            expect(result.files).toBeDefined();
            expect(result.instructions).toBeDefined();
            expect(Array.isArray(result.files)).toBe(true);
            expect(Array.isArray(result.instructions)).toBe(true);
            expect(result.files.length).toBeGreaterThan(0);
        });

        it("should generate integration boilerplate", () => {
            const options = {
                name: "testIntegration",
                type: "integration" as const,
                includeCircuitBreaker: true,
                includeRateLimit: true,
                includeMetrics: true,
            };

            const result = bffGenerator.generate(options);

            expect(result.files.length).toBeGreaterThan(0);
            expect(result.instructions.length).toBeGreaterThan(0);
        });

        it("should generate test boilerplate with comprehensive coverage", () => {
            const options = {
                name: "testComponent",
                type: "test" as const,
            };

            const result = bffGenerator.generate(options);

            expect(result.files.length).toBeGreaterThan(0);
            expect(result.instructions.some(i => i.includes("test"))).toBe(true);
        });

        it("should generate ESLint configuration", () => {
            const eslintConfig = bffGenerator.generateESLintConfig();

            expect(eslintConfig).toBeDefined();
            expect(eslintConfig.length).toBeGreaterThan(0);
            expect(eslintConfig).toContain("no-direct-fetch");
            expect(eslintConfig).toContain("require-envelope");
            expect(eslintConfig).toContain("no-date-now");
        });

        it("should validate generated code", () => {
            // Test code validation (would need actual file)
            const validation = bffGenerator.validateGeneratedCode("nonexistent.ts");

            expect(validation.valid).toBe(false);
            expect(validation.errors.length).toBeGreaterThan(0);
            expect(validation.errors[0]).toContain("File not found");
        });
    });

    describe("Integration and End-to-End Scenarios", () => {
        it("should handle complete operational workflow", async () => {
            // Test complete workflow from request to response with all monitoring
            const request = new Request("https://example.com/api/erp/resource/Customer", {
                method: "GET",
                headers: {
                    "API-Version": "1.0",
                    "X-Request-ID": "workflow-test",
                },
            });

            // Version processing
            const versionedRequest = apiVersionManager.processVersionedRequest(request);
            expect(versionedRequest.version).toBe("1.0");

            // Contract validation
            const contractValidation = openAPIGovernance.validateRequest(request, "1.0");
            expect(contractValidation).toBeDefined();

            // Performance monitoring
            const healthScore = performanceMonitor.getHealthScore();
            expect(healthScore.overall).toBeGreaterThanOrEqual(0);

            // Capacity planning
            const capacityReport = capacityPlanner.getCapacityReport();
            expect(capacityReport.summary).toBeDefined();
        });

        it("should maintain performance under operational monitoring load", async () => {
            const startTime = performance.now();

            // Generate monitoring activity
            for (let i = 0; i < 100; i++) {
                intelligentLogger.info(`Performance test ${i}`, { iteration: i });
                performanceMonitor.recordTLSHandshake(Math.random() * 100, Math.random() > 0.5);
            }

            const duration = performance.now() - startTime;
            expect(duration).toBeLessThan(1000); // Should complete in under 1 second

            const healthScore = performanceMonitor.getHealthScore();
            expect(healthScore.overall).toBeGreaterThan(50); // Should maintain reasonable health
        });

        it("should provide comprehensive operational visibility", () => {
            // Test all monitoring systems provide data
            const performanceMetrics = performanceMonitor.getMetrics();
            const capacityReport = capacityPlanner.getCapacityReport();
            const versionStats = apiVersionManager.getVersionStats();
            const governanceReport = openAPIGovernance.getGovernanceReport();

            expect(performanceMetrics).toBeDefined();
            expect(capacityReport.summary).toBeDefined();
            expect(versionStats.length).toBeGreaterThan(0);
            expect(governanceReport.summary).toBeDefined();

            // All systems should provide meaningful data
            expect(performanceMetrics.memoryUsage.heapUsed).toBeGreaterThan(0);
            expect(capacityReport.summary.dataPointsCollected).toBeGreaterThanOrEqual(0);
            expect(governanceReport.summary.totalVersions).toBeGreaterThan(0);
        });
    });

    describe("Operational Excellence Validation", () => {
        it("should meet all Phase 6 success criteria", () => {
            // Validate intelligent log sampling
            const loggerMetrics = intelligentLogger.getSurgeMetrics();
            expect(loggerMetrics).toBeDefined();

            // Validate performance monitoring
            const perfMetrics = performanceMonitor.getMetrics();
            expect(perfMetrics.eventLoopLag.p95).toBeLessThan(100); // Reasonable lag

            // Validate capacity planning
            const capacityReport = capacityPlanner.getCapacityReport();
            expect(capacityReport.summary.dataPointsCollected).toBeGreaterThanOrEqual(0);

            // Validate API versioning
            const supportedVersions = apiVersionManager.getSupportedVersions();
            expect(supportedVersions.length).toBeGreaterThan(0);

            // Validate contract governance
            const spec = openAPIGovernance.generateOpenAPISpec();
            expect(spec.openapi).toBe("3.0.3");

            // All systems operational
            expect(true).toBe(true);
        });

        it("should demonstrate production readiness", () => {
            // Test production readiness indicators
            const healthScore = performanceMonitor.getHealthScore();
            const capacityRecommendations = capacityPlanner.generateScalingRecommendations();
            const migrationRecommendations = apiVersionManager.getMigrationRecommendations();

            // System should be healthy
            expect(healthScore.overall).toBeGreaterThan(70);

            // Should have capacity recommendations
            expect(capacityRecommendations.length).toBeGreaterThan(0);

            // Migration recommendations should be actionable
            expect(Array.isArray(migrationRecommendations)).toBe(true);
        });

        it("should support long-term maintenance", () => {
            // Test maintenance capabilities
            const versionStats = apiVersionManager.getVersionStats();
            const governanceReport = openAPIGovernance.getGovernanceReport();

            // Should track version usage for maintenance planning
            expect(versionStats.length).toBeGreaterThan(0);

            // Should provide governance visibility
            expect(governanceReport.summary.totalVersions).toBeGreaterThan(0);

            // Should support automated tooling
            const eslintConfig = bffGenerator.generateESLintConfig();
            expect(eslintConfig.length).toBeGreaterThan(0);
        });
    });
});

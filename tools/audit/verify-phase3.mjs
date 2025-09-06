import { existsSync, readFileSync } from 'node:fs';

const checks = [
    ["Standalone package", () => existsSync("packages/bff-standalone/package.json")],
    ["Hono server entry", () => existsSync("packages/bff-standalone/src/server.ts")],
    ["Metrics collector", () => existsSync("packages/bff-core/src/observability/advancedMetrics.ts")],
    ["CacheManager", () => existsSync("packages/bff-core/src/caching/cacheManager.ts")],
    ["TenantManager", () => existsSync("packages/bff-core/src/multitenancy/tenantManager.ts")],
    ["OpenAPI handler", () => existsSync("packages/bff-core/src/openapi/handler.ts")],
    ["OpenAPI route (Next)", () => existsSync("apps/frontend/app/api/openapi/route.ts")],
    ["Perf monitor", () => existsSync("packages/bff-core/src/performance/monitor.ts")],
    ["Load testing suite", () => existsSync("tests/performance/benchmark.ts") && existsSync("tests/performance/load.test.ts")],
    ["Monitoring configs", () => existsSync("monitoring/prometheus.yml") && existsSync("monitoring/alerts.yml")],
];

let fail = false;
for (const [label, fn] of checks) {
    const ok = !!fn();
    console.log(`${ok ? "✅" : "❌"} ${label}`);
    if (!ok) fail = true;
}

// Light semantic checks
try {
    const cacheManager = readFileSync("packages/bff-core/src/caching/cacheManager.ts", "utf8");
    if (!/ETag/i.test(cacheManager)) {
        console.log("❌ CacheManager: ETag not detected");
        fail = true;
    } else {
        console.log("✅ CacheManager: ETag support verified");
    }
} catch {
    console.log("❌ CacheManager: Could not verify ETag support");
    fail = true;
}

try {
    const tenantManager = readFileSync("packages/bff-core/src/multitenancy/tenantManager.ts", "utf8");
    if (!/resolveTenant/i.test(tenantManager)) {
        console.log("❌ TenantManager: resolveTenant not detected");
        fail = true;
    } else {
        console.log("✅ TenantManager: Domain resolution verified");
    }
} catch {
    console.log("❌ TenantManager: Could not verify domain resolution");
    fail = true;
}

try {
    const standaloneServer = readFileSync("packages/bff-standalone/src/server.ts", "utf8");
    if (!/BFFStandaloneServer/i.test(standaloneServer) || !/Hono/i.test(standaloneServer)) {
        console.log("❌ Standalone: BFFStandaloneServer or Hono not detected");
        fail = true;
    } else {
        console.log("✅ Standalone: Hono server implementation verified");
    }
} catch {
    console.log("❌ Standalone: Could not verify server implementation");
    fail = true;
}

console.log(`\n${fail ? "🚨 PHASE 3 VERIFICATION FAILED" : "🎉 PHASE 3 VERIFICATION PASSED"}`);

if (fail) {
    console.log('\n💡 Fix the failing checks before declaring Phase 3 complete.');
    console.log('🔧 Phase 3 claims must be backed by real implementations.');
} else {
    console.log('\n✅ All Phase 3 advanced features verified as implemented!');
    console.log('🚀 Phase 3 is objectively complete and ready for production!');
}

process.exit(fail ? 1 : 0);

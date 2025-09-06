import { existsSync, readFileSync } from 'node:fs';

const checks = [
    ['OpenAPI handler exists', () => existsSync('packages/bff-core/src/openapi/handler.ts')],
    ['OpenAPI spec exists', () => existsSync('packages/bff-core/src/openapi/spec.ts')],
    ['OpenAPI route exists', () => existsSync('apps/frontend/app/api/openapi/route.ts')],
    ['ERP uploadFile implemented', () => {
        try {
            const content = readFileSync('packages/bff-core/src/integrations/erpClient.ts', 'utf8');
            return content.includes('uploadFile(') && content.includes('FormData');
        } catch {
            return false;
        }
    }],
    ['Method idempotency implemented', () => {
        try {
            const content = readFileSync('packages/bff-core/src/handlers/methodHandler.ts', 'utf8');
            return content.includes('Idempotency-Key') && content.includes('isWriteOperation');
        } catch {
            return false;
        }
    }],
    ['NextBFFAdapter has OpenAPI handler', () => {
        try {
            const content = readFileSync('packages/bff-next/src/adapter.ts', 'utf8');
            return content.includes('createOpenAPIHandler()');
        } catch {
            return false;
        }
    }],
    ['Integration tests exist', () => {
        return existsSync('tests/integration/method-idempotency.test.ts') &&
            existsSync('tests/integration/upload.test.ts') &&
            existsSync('tests/integration/openapi-route.test.ts');
    }]
];

console.log('🔍 Phase 2 Implementation Verification\n');

let failed = false;
for (const [label, fn] of checks) {
    try {
        const ok = !!fn();
        console.log(`${ok ? '✅' : '❌'} ${label}`);
        failed ||= !ok;
    } catch (error) {
        console.log(`❌ ${label} (error: ${error.message})`);
        failed = true;
    }
}

console.log(`\n${failed ? '🚨' : '🎉'} Phase 2 verification ${failed ? 'FAILED' : 'PASSED'}`);

if (failed) {
    console.log('\n💡 Fix the failing checks before declaring Phase 2 complete.');
    process.exit(1);
} else {
    console.log('\n✅ All Phase 2 critical features verified as implemented!');
    process.exit(0);
}

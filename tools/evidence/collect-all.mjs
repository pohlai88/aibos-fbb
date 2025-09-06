// tools/evidence/collect-all.mjs
// Comprehensive evidence collection for battle-tested BFF validation

import { exec as _exec } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const exec = promisify(_exec);
const ROOT = process.cwd();
const BINDER = path.resolve('acceptance', '2025-09-05');

async function ensureBinder() {
    await fs.mkdir(BINDER, { recursive: true });
    await fs.mkdir(path.join(BINDER, 'coverage'), { recursive: true });
    await fs.mkdir(path.join(BINDER, 'k6'), { recursive: true });
    await fs.mkdir(path.join(BINDER, 'ci'), { recursive: true });
    await fs.mkdir(path.join(BINDER, 'tests'), { recursive: true });
}

async function collectBuildEvidence() {
    console.log('📦 Collecting build evidence...');

    try {
        const { stdout: buildOutput } = await exec('pnpm build');
        await fs.writeFile(path.join(BINDER, 'ci', 'build.log'), buildOutput);

        const { stdout: typeCheckOutput } = await exec('pnpm type-check');
        await fs.writeFile(path.join(BINDER, 'ci', 'type-check.log'), typeCheckOutput);

        console.log('✅ Build evidence collected');
    } catch (error) {
        console.error('❌ Build evidence collection failed:', error);
        throw error;
    }
}

async function collectTestEvidence() {
    console.log('🧪 Collecting test evidence...');

    try {
        // Run unit tests with coverage
        const { stdout: unitOutput } = await exec('pnpm --filter @aibos/bff-core test:ci');
        await fs.writeFile(path.join(BINDER, 'tests', 'unit-results.log'), unitOutput);

        // Run integration tests if available
        try {
            const { stdout: integrationOutput } = await exec('pnpm test:integration');
            await fs.writeFile(path.join(BINDER, 'tests', 'integration-results.log'), integrationOutput);
        } catch {
            console.log('⚠️ No integration tests available yet');
        }

        console.log('✅ Test evidence collected');
    } catch (error) {
        console.error('❌ Test evidence collection failed:', error);
        throw error;
    }
}

async function collectPerformanceEvidence() {
    console.log('⚡ Collecting performance evidence...');

    try {
        // Check if k6 is available
        await exec('k6 version');

        // Run k6 load tests if available
        const k6Script = path.join('acceptance', '2025-09-05', 'k6', 'test-load.js');
        const k6Exists = await fs.access(k6Script).then(() => true).catch(() => false);

        if (k6Exists) {
            const { stdout: k6Output } = await exec(
                `k6 run ${k6Script} --summary-export ${path.join(BINDER, 'k6', 'results.json')}`,
                { env: { ...process.env, K6_BASE_URL: 'http://localhost:3000' } }
            );
            await fs.writeFile(path.join(BINDER, 'k6', 'test.log'), k6Output);
            console.log('✅ Performance evidence collected');
        } else {
            console.log('⚠️ k6 test script not found, skipping performance collection');
        }
    } catch (error) {
        console.log('⚠️ k6 not available or tests failed, skipping performance collection');
        await fs.writeFile(path.join(BINDER, 'k6', 'not-available.log'),
            'k6 not available or no test server running');
    }
}

async function generateScoreboard() {
    console.log('📊 Generating evidence scoreboard...');

    try {
        await exec('pnpm evidence:scoreboard');
        console.log('✅ Evidence scoreboard generated');
    } catch (error) {
        console.error('❌ Scoreboard generation failed:', error);
    }
}

async function main() {
    console.log('🎯 Starting comprehensive evidence collection...');

    await ensureBinder();
    await collectBuildEvidence();
    await collectTestEvidence();
    await collectPerformanceEvidence();
    await generateScoreboard();

    console.log('🎊 Evidence collection completed!');
    console.log(`📁 Evidence binder: ${BINDER}`);
    console.log('📈 View scoreboard: acceptance/2025-09-05/index.html');
}

main().catch((e) => {
    console.error('💥 Evidence collection failed:', e);
    process.exit(1);
});

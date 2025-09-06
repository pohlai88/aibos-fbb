import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        conditions: ['node', 'import', 'default'],
    },
    test: {
        environment: 'node',
        server: { deps: { inline: ['msw', '@mswjs/interceptors'] } },
        setupFiles: [
            './vitest.setup.ts',
            './vitest/setup-metrics.ts',
            './vitest/setup-time.ts'
        ],
        // Discover ALL your suites (spec + test) across folders you're using
        include: [
            'tests/**/*.test.ts',
            'tests/**/*.spec.ts',
            '../tests-e2e/**/*.spec.ts',
            '../tests-unit/**/*.spec.ts',
            '../packages/**/src/__tests__/**/*.test.ts',
        ],
        passWithNoTests: false,
        reporters: ['dot', 'json'],                   // CI-friendly + machine-readable
        outputFile: { json: 'coverage/vitest.json' },
        testTimeout: 30_000,
        hookTimeout: 30_000,
        coverage: {
            provider: 'v8',
            all: true,                                  // include files not touched by tests
            // Only measure your source files (avoid counting test/mocks)
            include: ['../packages/**/src/**/*.{ts,tsx}'],
            exclude: [
                'node_modules/**',
                'dist/**',
                '**/*.d.ts',
                'tests/**',
                'tests-e2e/**',
                'tests-unit/**',
                '*/mocks/**',
                '**/__tests__/**',
            ],
            reporter: ['json-summary', 'html', 'text'],
            reportsDirectory: 'coverage',
            // Use 90% for final gates
            thresholds: {
                lines: 90,
                branches: 90,
                functions: 90,
                statements: 90,
            }
        },
    },
});

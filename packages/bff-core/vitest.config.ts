import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        // Ensure Node export conditions win (so MSW Node builds are used)
        conditions: ['node', 'import', 'default'],
        alias: {
            chalk: 'picocolors',
        },
    },
    test: {
        environment: 'node',
        deps: { inline: ['msw'] },
        setupFiles: ['../../tests/vitest.setup.ts'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            exclude: [
                'node_modules/',
                'dist/',
                '**/*.test.ts',
                '**/*.spec.ts',
                '**/*.d.ts',
            ],
            thresholds: {
                lines: 90,
                branches: 90,
                functions: 90,
                statements: 90
            },
            // Export coverage for evidence binder
            reportsDirectory: '../../acceptance/2025-09-05/coverage'
        },
    },
});

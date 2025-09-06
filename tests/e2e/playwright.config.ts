import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: __dirname,
    use: {
        baseURL: 'http://localhost:3000',
        trace: 'on-first-retry',
    },
    retries: 1,
    webServer: {
        command: 'pnpm run dev:e2e',                // PowerShell-safe script below
        url: 'http://localhost:3000/healthz',
        timeout: 120000,
        reuseExistingServer: !process.env.CI,
    },
});
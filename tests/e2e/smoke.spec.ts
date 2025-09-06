import { test, expect } from '@playwright/test';

test('app boots and MSW can intercept', async ({ page }) => {
    await page.goto('/');
    const resp = await page.request.get('/api/auth/me');
    expect(resp.ok()).toBeTruthy();           // 200
    const json = await resp.json();
    expect(json).toHaveProperty('user.id');
});

test('metrics endpoint exposes server counters', async ({ request }) => {
    await request.get('/api/erp/ping');
    const res = await request.get('/api/metrics');
    const body = await res.text();
    expect(body).toContain('http_server_requests_total');
    expect(body).toContain('http_client_outbound_duration_seconds');
});

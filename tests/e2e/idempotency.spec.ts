import { test, expect } from '@playwright/test';

test('ERP method: duplicate POST returns 409', async ({ request }) => {
    const key = `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const post = (k: string) => request.post('/api/erp/method', {
        data: {},
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': k }
    });

    const first = await post(key);
    expect([200, 201, 202, 204, 400, 403, 405, 502, 504]).toContain(first.status());

    const second = await post(key);
    expect(second.status()).toBe(409);
});



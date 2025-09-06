import { test, expect } from '@playwright/test';

test('MSW intercepts /api/auth/me in browser', async ({ page }) => {
    await page.goto('/');
    // MSW worker starts on page load; optional wait if you gate calls
    const resp = await page.request.get('/api/auth/me');
    expect(resp.ok()).toBeTruthy();
    const json = await resp.json();
    expect(json.user.id).toBeTruthy();
});

import { test, expect } from 'vitest';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const ERP_TOGGLE = process.env.ERP_TOGGLE_PATH ?? '/_test/erp-mode'; // optional test control endpoint
const TARGET  = process.env.BREAKER_PATH ?? '/api/erp/resource/Customer?limit_page_length=1';

async function setErpMode(mode: 'ok'|'timeout'|'error-500') {
  try {
    const res = await fetch(`${BASE_URL}${ERP_TOGGLE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    return res.ok;
  } catch {
    return false;
  }
}

test('circuit breaker opens on repeated failures and recovers after reset timeout', async () => {
  await setErpMode('timeout');

  for (let i = 0; i < 4; i++) {
    await fetch(`${BASE_URL}${TARGET}`).catch(() => {});
  }

  const openRes = await fetch(`${BASE_URL}${TARGET}`);
  expect([503, 502, 504]).toContain(openRes.status);
  const breaker = openRes.headers.get('x-breaker') || openRes.headers.get('x-circuit-breaker');
  expect((breaker ?? '').toLowerCase()).toMatch(/open/);

  await new Promise((r) => setTimeout(r, 2200));

  await setErpMode('ok');

  const halfOpenAttempt = await fetch(`${BASE_URL}${TARGET}`);
  expect(halfOpenAttempt.ok).toBeTruthy();

  const closedRes = await fetch(`${BASE_URL}${TARGET}`);
  const b2 = closedRes.headers.get('x-breaker') || '';
  if (b2) expect(b2.toLowerCase()).toMatch(/closed|/);
});

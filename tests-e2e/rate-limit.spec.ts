import { test, expect } from 'vitest';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const TARGET   = process.env.RATE_LIMIT_PATH ?? '/api/erp/resource/Customer?limit_page_length=1';

const WINDOW_MS = Number(process.env.BFF_RATE_LIMIT_WINDOW_MS ?? 60000);
const MAX_REQ   = Number(process.env.BFF_RATE_LIMIT_MAX ?? 10);

async function hitOnce() {
  const res = await fetch(`${BASE_URL}${TARGET}`, { headers: { accept: 'application/json' } });
  return { status: res.status, headers: res.headers, body: await res.text() };
}

test('rate limit enforces 429 with standard headers', async () => {
  let first429At = -1;
  for (let i = 0; i < MAX_REQ + 5; i++) {
    const { status } = await hitOnce();
    if (status === 429 && first429At === -1) first429At = i;
  }
  expect(first429At, 'Did not hit 429; lower MAX or increase request rate').toBeGreaterThanOrEqual(0);

  const blocked = await hitOnce();
  expect(blocked.status).toBe(429);

  const remain = blocked.headers.get('x-ratelimit-remaining');
  const limit  = blocked.headers.get('x-ratelimit-limit');
  const retry  = blocked.headers.get('retry-after');
  expect(limit, 'x-ratelimit-limit missing').toBeTruthy();
  expect(remain, 'x-ratelimit-remaining missing').toBeTruthy();
  expect(retry, 'retry-after missing').toBeTruthy();
});

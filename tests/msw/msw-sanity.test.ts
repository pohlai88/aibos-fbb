import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

const server = setupServer(
    http.get('/healthz', () => HttpResponse.json({ ok: true }))
);

describe('msw sanity', () => {
    it('intercepts /healthz', async () => {
        server.listen(); try {
            const res = await fetch('http://localhost/healthz');
            expect(res.ok).toBe(true);
            expect(await res.json()).toEqual({ ok: true });
        } finally { server.close(); }
    });
});

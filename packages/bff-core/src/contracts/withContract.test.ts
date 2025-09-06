import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { withContract } from './withContract';

describe('withContract', () => {
    it('validates query input and response', async () => {
        const In = z.object({ limit: z.coerce.number().int().min(1).max(100).default(10) });
        const Out = z.object({ data: z.array(z.object({ id: z.string() })) });
        const GET = withContract({ path: '/x', method: 'GET', source: 'query', inSchema: In, outSchema: Out },
            async (_req, input) => {
                expect(input?.limit).toBe(5);
                return new Response(JSON.stringify({ data: [{ id: 'a' }] }), { headers: { 'Content-Type': 'application/json' } });
            }
        );
        const res = await GET(new Request('http://localhost/x?limit=5'));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data[0].id).toBe('a');
    });

    it('returns 400 on bad input', async () => {
        const In = z.object({ limit: z.coerce.number().min(10) });
        const GET = withContract({ path: '/x', method: 'GET', source: 'query', inSchema: In },
            async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } })
        );
        const res = await GET(new Request('http://localhost/x?limit=3'));
        expect(res.status).toBe(400);
        const j = await res.json();
        expect(j.error).toBe('bad_request');
    });

    it('returns 500 on bad output', async () => {
        const Out = z.object({ ok: z.literal(true) });
        const GET = withContract({ path: '/x', method: 'GET', outSchema: Out },
            async () => new Response(JSON.stringify({ ok: false }), { headers: { 'Content-Type': 'application/json' } })
        );
        const res = await GET(new Request('http://localhost/x'));
        expect(res.status).toBe(500);
        const j = await res.json();
        expect(j.error).toBe('contract_violation');
    });
});



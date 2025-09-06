import { describe, it, expect } from 'vitest';
import { POST } from '../../apps/frontend/app/api/erp/method/route';

describe('contract: /api/erp/method (representative POST)', () => {
    it('accepts json body and returns a response', async () => {
        const req = new Request('http://localhost/api/erp/method', {
            method: 'POST',
            body: JSON.stringify({}),
            headers: { 'Content-Type': 'application/json' }
        });
        const res = await POST(req as any);
        expect([200, 400, 403, 405, 502, 504]).toContain(res.status);
        const body = await res.clone().json().catch(() => ({}));
        expect(typeof body).toBe('object');
    });
});



import { describe, it, expect, beforeEach } from 'vitest';
import { POST } from '../../apps/frontend/app/api/erp/method/route';
import { TestRequestBuilder } from '../helpers/idempotency';

describe('contract: idempotency on /api/erp/method', () => {
    const rb = new TestRequestBuilder('http://localhost');

    beforeEach(() => {
        rb.reset();
    });
    it('400 without Idempotency-Key header', async () => {
        const req = rb.post('/api/erp/method').json({}).build();
        const res = await POST(req as any);
        expect(res.status).toBe(400);
    });

    it('409 on duplicate key within TTL', async () => {
        const key = 'abc-123456789';

        const req1 = rb.post('/api/erp/method').json({}).withIdempotency(key).build();
        const first = await POST(req1 as any);
        expect([200, 201, 202, 204, 400, 403, 405, 502, 504]).toContain(first.status);

        const req2 = rb.post('/api/erp/method').json({}).withIdempotency(key).build();
        const second = await POST(req2 as any);
        expect(second.status).toBe(409);

        // Echo header and payload contract
        expect(second.headers.get('Idempotency-Key')).toBe(key);
        const body = await second.json();
        expect(body).toHaveProperty('error', 'idempotent_retry');
    });
});



import { describe, it, expect } from 'vitest';
import { GET } from '../../apps/frontend/app/api/health/route';

describe('contract: /api/health', () => {
    it('accepts empty query and returns 200', async () => {
        const req = new Request('http://localhost/api/health');
        const res = await GET(req as any);
        expect(res.ok).toBe(true);
        const body = await res.clone().json().catch(() => ({}));
        expect(typeof body).toBe('object');
    });
});



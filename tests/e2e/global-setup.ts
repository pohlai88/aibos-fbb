import { request } from '@playwright/test';

export default async () => {
    // Optional: wait-on could be used, but an API ping keeps deps minimal
    for (let i = 0; i < 40; i++) {
        try {
            const ctx = await request.newContext();
            const res = await ctx.get('http://localhost:9000/healthz');
            if (res.ok()) return;
        } catch { }
        await new Promise(r => setTimeout(r, 1000));
    }
    throw new Error('Server did not become healthy');
};

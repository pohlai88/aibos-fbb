import { beforeAll, afterAll, afterEach } from 'vitest';
import { startProbes, stopProbes, registry } from '@aibos/bff-core';

beforeAll(() => {
    try { startProbes(); } catch { }
});

afterEach(() => {
    try { (registry as any).resetMetrics?.(); } catch { }
});

afterAll(() => {
    try { stopProbes(); } catch { }
});



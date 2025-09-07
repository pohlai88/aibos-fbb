import type { ServiceAdapter } from './index.js';
import { RealTimeSync } from '../realtime/index.js';

export function withRealtime(adapter: ServiceAdapter, tenantId: string): ServiceAdapter {
    const origFetch = (adapter as any).fetch?.bind(adapter);
    if (typeof origFetch === 'function') {
        (adapter as any).fetch = async (resource: string, params?: Record<string, unknown>) => {
            const res = await origFetch(resource, params);
            try {
                RealTimeSync.publishAdapterEvent(tenantId, {
                    adapter: (adapter as any).id || (adapter as any).name || 'adapter',
                    type: 'data.changed',
                    resource: String(resource)
                });
            } catch { }
            return res;
        };
    }
    return adapter;
}



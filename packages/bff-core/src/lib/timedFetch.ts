import { outboundDuration } from './metrics.js';

export async function timedFetch(target: string, init?: RequestInit): Promise<Response> {
    const end = outboundDuration.startTimer({ target: 'erpnext' });
    try {
        return await fetch(target, init);
    } finally {
        end();
    }
}

import { getProductionMetrics } from '@aibos/bff-core';
import { register } from 'prom-client';

export const dynamic = 'force-dynamic'; // Prevent static rendering

export async function GET() {
    try {
        // Ensure production metrics are initialized
        getProductionMetrics();
        const body = await register.metrics();
        return new Response(body, {
            status: 200,
            headers: {
                'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
                'Cache-Control': 'no-cache, no-store, must-revalidate'
            },
        });
    } catch (error) {
        console.error('Metrics endpoint error:', error);
        return new Response('Metrics temporarily unavailable', {
            status: 503,
            headers: {
                'Content-Type': 'text/plain',
            },
        });
    }
}
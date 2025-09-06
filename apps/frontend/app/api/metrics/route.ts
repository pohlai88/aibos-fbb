import { getMetricsRegistry } from '@aibos/bff-core';

export async function GET() {
    const registry = getMetricsRegistry();
    const body = registry.getPrometheusFormat();
    return new Response(body, {
        status: 200,
        headers: {
            'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, must-revalidate'
        },
    });
}
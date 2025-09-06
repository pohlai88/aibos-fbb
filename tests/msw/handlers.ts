import { http, HttpResponse } from 'msw';

export const handlers = [
    // Example auth
    http.get('/api/auth/me', () =>
        HttpResponse.json({ user: { id: 'test-user' } }, { status: 200 })
    ),

    // Example ERP read
    http.get('**/api/erp/resource/:doctype', ({ params }) =>
        HttpResponse.json({ ok: true, doctype: params.doctype })
    ),

    // Health endpoint
    http.get('**/healthz', () => {
        return HttpResponse.json({
            status: 'healthy',
            timestamp: new Date().toISOString(),
            version: '1.0.0'
        });
    }),

    // ERP resource endpoint (deterministic)
    http.get('**/api/resource/:doctype', ({ request, params }) => {
        const url = new URL(request.url);
        const limit = Number(url.searchParams.get('limit') ?? '2');
        const entity = String(params.doctype || 'Item');
        const data = Array.from({ length: limit }, (_, i) => ({
            name: `${entity.toUpperCase()}-${String(i + 1).padStart(3, '0')}`,
            ...(entity === 'Customer' && { customer_name: `Customer ${i + 1}` }),
            ...(entity === 'Item' && { item_name: `Item ${i + 1}`, item_code: `ITEM-${i + 1}` }),
            ...(entity === 'Address' && { address_line1: `Address Line ${i + 1}` }),
            ...(entity === 'Contact' && { first_name: `Contact ${i + 1}` }),
            ...(entity === 'Sales Order' && { customer: `Customer ${i + 1}`, status: 'Draft' }),
        }));
        return HttpResponse.json({ data });
    }),

    // Method endpoint (success by default)
    http.post('**/api/method/:method', async ({ request }) => {
        const body: any = await request.json();
        return HttpResponse.json({
            message: 'ok',
            result: { ok: true, method: body.method || 'unknown' }
        }, { status: 200 });
    }),

    // Ping endpoint
    http.get('**/api/method/ping', () => {
        return HttpResponse.json({ message: 'pong', timestamp: Date.now() });
    }),

    // Error cases used across tests
    http.get('**/api/resource/NonExistent', () =>
        HttpResponse.json({ message: 'Document not found' }, { status: 404 })
    ),
    http.get('**/api/resource/Timeout', () =>
        HttpResponse.json({ message: 'Request timeout' }, { status: 504 })
    ),
    http.post('**/api/method/rate-limited', () =>
        HttpResponse.json({ message: 'Too Many Requests' }, { status: 429 })
    ),

    // Add more endpoints as needed…
];

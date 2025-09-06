// tests/helpers/msw.ts
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';

export const makeErpHandlers = () => [
    // List endpoints (deterministic)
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
        const body = await request.json();
        return HttpResponse.json({
            message: 'ok',
            result: { ok: true, method: body.method || 'unknown' }
        }, { status: 200 });
    }),

    // Upload endpoint (mock success)
    http.post('**/api/upload', async ({ request }) => {
        return HttpResponse.json({
            file_url: '/files/mock-upload.bin',
            filename: 'mock-upload.bin',
            file_size: 1024,
            ok: true
        }, { status: 200 });
    }),

    // Ping endpoint
    http.get('**/api/method/ping', () => {
        return HttpResponse.json({ message: 'pong', timestamp: Date.now() });
    }),

    // Error endpoints for testing
    http.get('**/api/resource/NonExistent', () => {
        return HttpResponse.json({ message: 'Document not found' }, { status: 404 });
    }),

    http.get('**/api/resource/Timeout', () => {
        return HttpResponse.json({ message: 'Request timeout' }, { status: 504 });
    }),

    http.post('**/api/method/rate-limited', () => {
        return HttpResponse.json({ message: 'Too Many Requests' }, { status: 429 });
    }),
];

export const server = setupServer(...makeErpHandlers());

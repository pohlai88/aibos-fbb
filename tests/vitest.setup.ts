// tests/vitest.setup.ts
import { beforeAll, afterAll, afterEach, vi } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import './setup/test-helpers'; // Import global test setup

// --- Deterministic ERP fixtures (cover 5 doctypes) ---
const list = (entity: string) =>
    http.get(`**/api/resource/${entity}`, ({ request }) => {
        const url = new URL(request.url);
        const limit = Number(url.searchParams.get('limit') ?? '2');
        const data = Array.from({ length: limit }, (_, i) => ({
            name: `${entity.toUpperCase()}-${String(i + 1).padStart(3, '0')}`,
            ...(entity === 'Customer' && { customer_name: `Customer ${i + 1}` }),
            ...(entity === 'Item' && { item_name: `Item ${i + 1}`, item_code: `ITEM-${i + 1}` }),
            ...(entity === 'Address' && { address_line1: `Address Line ${i + 1}` }),
            ...(entity === 'Contact' && { first_name: `Contact ${i + 1}` }),
            ...(entity === 'Sales Order' && { customer: `Customer ${i + 1}`, status: 'Draft' }),
        }));
        return HttpResponse.json({ data });
    });

const ping = () =>
    http.get('**/api/method/ping', () =>
        HttpResponse.json({ message: 'pong', timestamp: Date.now() })
    );

const methodCall = () =>
    http.post('**/api/method/*', async ({ request }) => {
        const body = await request.json();
        return HttpResponse.json({
            message: 'Method executed successfully',
            data: { result: 'success', method: body.method || 'unknown' }
        });
    });

const mswHandlers = [
    list('Customer'),
    list('Item'),
    list('Address'),
    list('Contact'),
    list('Sales Order'),
    ping(),
    methodCall(),
    // error cases used across tests:
    http.get('**/api/resource/NonExistent', () =>
        HttpResponse.json({ message: 'Document not found' }, { status: 404 })
    ),
    http.get('**/api/resource/Timeout', () =>
        HttpResponse.json({ message: 'Request timeout' }, { status: 504 })
    ),
    http.post('**/api/method/rate-limited', () =>
        HttpResponse.json({ message: 'Too Many Requests' }, { status: 429 })
    ),
];

export const server = setupServer(...mswHandlers);

beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' });
    // Stable time base for rate-limit / breaker tests
    vi.useFakeTimers();
});

afterEach(() => {
    server.resetHandlers();
});

afterAll(() => {
    server.close();
    vi.useRealTimers();
});

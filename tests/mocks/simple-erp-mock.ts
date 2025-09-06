/**
 * Simple ERP Mock for Tests
 * Provides deterministic fixtures without external dependencies
 */

// Test fixtures for all 5 doctypes
export const fixtures = {
    Customer: [
        { name: 'CUSTOMER-001', customer_name: 'Acme Corporation', creation: '2025-01-01' },
        { name: 'CUSTOMER-002', customer_name: 'Beta Industries', creation: '2025-01-02' }
    ],
    Item: [
        { name: 'ITEM-001', item_name: 'Widget Alpha', creation: '2025-01-01' },
        { name: 'ITEM-002', item_name: 'Widget Beta', creation: '2025-01-02' }
    ],
    Address: [
        { name: 'ADDRESS-001', address_line1: '123 Main Street', creation: '2025-01-01' },
        { name: 'ADDRESS-002', address_line1: '456 Oak Avenue', creation: '2025-01-02' }
    ],
    Contact: [
        { name: 'CONTACT-001', first_name: 'John', last_name: 'Doe', creation: '2025-01-01' },
        { name: 'CONTACT-002', first_name: 'Jane', last_name: 'Smith', creation: '2025-01-02' }
    ],
    'Sales Order': [
        { name: 'SALES ORDER-001', customer: 'Acme Corporation', creation: '2025-01-01' },
        { name: 'SALES ORDER-002', customer: 'Beta Industries', creation: '2025-01-02' }
    ]
};

/**
 * Mock ERP Response Generator
 */
export function createMockERPResponse(doctype: keyof typeof fixtures, options: {
    limit?: number;
    mode?: string;
} = {}) {
    const { limit = 20, mode } = options;
    
    // Error simulation modes
    if (mode === 'timeout') {
        return Promise.reject({ name: 'AbortError', message: 'Request timeout' });
    }
    if (mode === '500') {
        return Promise.resolve({
            ok: false,
            status: 500,
            text: () => Promise.resolve('{"message": "Internal server error"}'),
            json: () => Promise.resolve({ message: 'Internal server error' })
        });
    }
    if (mode === '404') {
        return Promise.resolve({
            ok: false,
            status: 404,
            text: () => Promise.resolve('{"message": "Not found"}'),
            json: () => Promise.resolve({ message: 'Not found' })
        });
    }
    
    // Normal response with fixtures
    const data = fixtures[doctype] ?? [];
    const items = data.slice(0, limit);
    
    const responseData = { 
        data: { items },
        message: { items }
    };
    
    return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Map([
            ['content-type', 'application/json']
        ]),
        text: () => Promise.resolve(JSON.stringify(responseData)),
        json: () => Promise.resolve(responseData)
    });
}

/**
 * Simple mock setup for tests (no framework dependencies)
 */
export function getMockResponseForDoctype(doctype: keyof typeof fixtures, limit: number = 20) {
    const data = fixtures[doctype] ?? [];
    const items = data.slice(0, limit);
    
    return {
        data: { items },
        message: { items }
    };
}

export default { fixtures, createMockERPResponse, getMockResponseForDoctype };

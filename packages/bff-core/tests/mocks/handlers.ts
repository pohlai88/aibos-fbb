import { rest } from 'msw';

export const handlers = [
  // Customer resource
  rest.get('/api/resource/Customer', (req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({
        data: [
          { name: 'CUSTOMER-001', customer_name: 'Test Customer 1' },
          { name: 'CUSTOMER-002', customer_name: 'Test Customer 2' }
        ]
      })
    );
  }),

  // Item resource
  rest.get('/api/resource/Item', (req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({
        data: [
          { name: 'ITEM-001', item_name: 'Test Item 1' },
          { name: 'ITEM-002', item_name: 'Test Item 2' }
        ]
      })
    );
  }),

  // Address resource
  rest.get('/api/resource/Address', (req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({
        data: [
          { name: 'ADDRESS-001', address_title: 'Test Address 1' },
          { name: 'ADDRESS-002', address_title: 'Test Address 2' }
        ]
      })
    );
  }),

  // Contact resource
  rest.get('/api/resource/Contact', (req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({
        data: [
          { name: 'CONTACT-001', first_name: 'Test Contact 1' },
          { name: 'CONTACT-002', first_name: 'Test Contact 2' }
        ]
      })
    );
  }),

  // Sales Order resource
  rest.get('/api/resource/Sales%20Order', (req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({
        data: [
          { name: 'SALES ORDER-001', customer: 'Test Customer' },
          { name: 'SALES ORDER-002', customer: 'Test Customer 2' }
        ]
      })
    );
  }),

  // ERP Health Check
  rest.get('/api/method/ping', (req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ message: 'pong' }));
  }),

  // Error scenarios
  rest.get('/api/resource/ErrorTest', (req, res, ctx) => {
    return res(ctx.status(404), ctx.json({ message: 'Not Found' }));
  }),

  // Method calls
  rest.post('/api/method/frappe.client.get_value', (req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({
        message: { name: 'TEST-001', value: 'test_value' }
      })
    );
  })
];

import { setupServer } from 'msw/node';
import { handlers } from '../mocks/handlers';
import { beforeAll, afterEach, afterAll } from 'vitest';

const server = setupServer(...handlers);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

// Ensure global fetch is available (Node 18+)
if (!globalThis.fetch) {
  const { fetch } = await import('node-fetch');
  globalThis.fetch = fetch as any;
}

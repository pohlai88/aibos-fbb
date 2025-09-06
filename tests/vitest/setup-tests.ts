// Use the shared singleton MSW server for all tests
import { beforeAll, afterAll, afterEach } from 'vitest';
import { server } from '../msw/server';
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

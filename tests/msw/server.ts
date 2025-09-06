import { setupServer } from 'msw/node';
import { handlers } from './handlers';

// Single MSW server instance for all tests.
export const server = setupServer(...handlers);

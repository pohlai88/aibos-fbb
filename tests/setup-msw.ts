// Compat shim for legacy tests importing from 'tests/setup-msw'
import { server as _server } from './msw/server';

// Some old tests call server.listen/reset/close themselves.
// Expose the same instance but guard listen() to avoid duplicate-listen errors.
export const server = new Proxy(_server, {
    get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === 'listen') {
            return (...args: any[]) => {
                try { return (value as Function).apply(target, args); }
                catch { /* already listening in global setup — ignore */ }
            };
        }
        return value;
    }
});
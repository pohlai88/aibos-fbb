import { randomUUID as nodeRandomUUID } from 'node:crypto';

export const createRequestId = (): string =>
(typeof nodeRandomUUID === 'function'
    ? nodeRandomUUID()
    : globalThis.crypto?.randomUUID?.() ??
    `msw-${Date.now()}-${Math.random().toString(36).slice(2)}`);

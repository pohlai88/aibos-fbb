import { randomUUID } from 'crypto';

export function generateRequestId(): string {
    return randomUUID();
}

export function extractRequestId(headers: Headers): string {
    return headers.get('x-request-id') ?? generateRequestId();
}

import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';
import { AuditQueryHandler } from '@aibos/bff-core';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);
const auditHandler = new AuditQueryHandler();

export async function GET(request: NextRequest) {
    const rid = request.headers.get('x-request-id') || crypto.randomUUID();
    const headers = new Headers(request.headers as any);
    headers.set('x-request-id', rid);
    const req2 = new Request(request.url, { method: 'GET', headers });

    const res = await auditHandler.handle(req2 as any, { requestId: rid });
    return adapter['convertToNextResponse'](res, rid);
}



import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';
import { withContract, withIdempotencyKey, createInMemoryIdempotencyStore } from '@aibos/bff-core';
import { z } from 'zod';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

const In = z.object({}).optional();
// keep output permissive for now (we proxy arbitrary ERP payloads)
const Out = z.object({}).passthrough();

// Hoist a single store instance so repeated imports/tests share TTL state.
const __idemStore = createInMemoryIdempotencyStore();

async function POST_impl(request: NextRequest) {
    return adapter.createMethodHandler()(request, { params: {} });
}

export const POST = withContract(
    { path: '/api/erp/method', method: 'POST', source: 'json', inSchema: In, outSchema: Out },
    withIdempotencyKey(__idemStore, { header: 'Idempotency-Key', ttlSec: 600 })(
        async (req) => POST_impl(req as unknown as NextRequest)
    )
);

export const runtime = 'nodejs';

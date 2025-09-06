import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';
import { withContract } from '@aibos/bff-core';
import { z } from 'zod';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

// permissive input-only validation (non-breaking)
const In = z.object({ deep: z.string().optional() }).optional();
// permissive output (non-breaking) — tighten later
const Out = z.object({}).passthrough();

async function GET_impl(request: NextRequest) {
    return adapter.createHealthHandler()(request, { params: {} });
}

export const GET = withContract(
    { path: '/api/health', method: 'GET', source: 'query', inSchema: In, outSchema: Out },
    async (req) => GET_impl(req as unknown as NextRequest)
);

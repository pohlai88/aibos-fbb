import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function GET(request: NextRequest) {
    return adapter.createOpenAPIHandler()(request, { params: {} });
}

export const runtime = 'nodejs';

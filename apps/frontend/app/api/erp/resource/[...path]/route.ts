import { NextRequest, NextResponse } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function GET(
    request: NextRequest,
    { params }: { params: { path: string[] } }
) {
    return adapter.createResourceHandler()(request, { params: { path: params.path } });
}

export const runtime = 'nodejs';

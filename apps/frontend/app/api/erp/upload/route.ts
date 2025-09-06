import { NextRequest } from 'next/server';
import { NextBFFAdapter, loadNextBFFConfig } from '@aibos/bff-next';

const config = loadNextBFFConfig();
const adapter = new NextBFFAdapter(config);

export async function POST(request: NextRequest) {
    return adapter.createUploadHandler()(request, { params: {} });
}

export const runtime = 'nodejs';
export const maxDuration = 60; // 60 seconds for file uploads

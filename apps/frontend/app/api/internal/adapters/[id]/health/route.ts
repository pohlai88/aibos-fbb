/**
 * Individual Adapter Health Check API
 * Admin-only endpoint for checking specific adapter health
 */

import { NextRequest, NextResponse } from 'next/server';
import { adapterHealthManager } from '@aibos/bff-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/internal/adapters/[id]/health
 * Check health of a specific adapter
 */
export async function GET(
    request: NextRequest,
    { params }: { params: { id: string } }
) {
    try {
        const adapterId = params.id;

        if (!adapterId) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Adapter ID is required',
                },
            }, { status: 400 });
        }

        // Initialize adapters if not already done
        await adapterHealthManager.initialize();

        // Check if adapter exists
        const adapter = adapterHealthManager.getAdapter(adapterId);
        if (!adapter) {
            return NextResponse.json({
                success: false,
                error: {
                    message: `Adapter "${adapterId}" not found`,
                },
            }, { status: 404 });
        }

        // Run health check
        const healthResult = await adapterHealthManager.checkAdapterHealth(adapterId);

        if (!healthResult) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Failed to perform health check',
                },
            }, { status: 500 });
        }

        return NextResponse.json({
            success: true,
            data: {
                adapterId,
                displayName: adapter.displayName,
                health: {
                    ok: healthResult.ok,
                    timestamp: healthResult.timestamp,
                    details: healthResult.details,
                },
            },
        });
    } catch (error) {
        console.error(`Failed to check health for adapter ${params.id}:`, error);

        return NextResponse.json({
            success: false,
            error: {
                message: 'Health check failed',
                details: error instanceof Error ? error.message : 'Unknown error',
            },
        }, { status: 500 });
    }
}

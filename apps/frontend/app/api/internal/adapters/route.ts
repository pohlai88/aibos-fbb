/**
 * Internal Adapters API
 * Admin-only endpoints for managing service adapters
 */

import { NextRequest, NextResponse } from 'next/server';
import { adapterHealthManager, checkAdaptersHealth } from '@aibos/bff-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/internal/adapters
 * List all configured adapters with health status
 */
export async function GET() {
    try {
        // Initialize adapters if not already done
        await adapterHealthManager.initialize();

        // Get health status for all adapters
        const healthResults = await checkAdaptersHealth();

        // Get adapter instances for additional info
        const adapters = adapterHealthManager.getAdapters();
        const adapterList = Array.from(adapters.entries()).map(([id, adapter]) => {
            const healthStatus = healthResults.adapters.find(h => h.service === id);

            return {
                id,
                displayName: adapter.displayName,
                type: id.includes('hubspot') ? 'hubspot' : 'unknown', // Basic type detection
                health: healthStatus ? {
                    ok: healthStatus.ok,
                    lastCheck: healthStatus.timestamp,
                    details: healthStatus.details,
                } : null,
            };
        });

        return NextResponse.json({
            success: true,
            data: {
                adapters: adapterList,
                summary: healthResults.summary,
                aggregateHealth: healthResults.ok,
            },
        });
    } catch (error) {
        console.error('Failed to get adapters:', error);

        return NextResponse.json({
            success: false,
            error: {
                message: 'Failed to get adapters',
                details: error instanceof Error ? error.message : 'Unknown error',
            },
        }, { status: 500 });
    }
}

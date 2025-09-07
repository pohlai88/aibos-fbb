/**
 * Adapter Data Fetch API
 * Admin-only endpoint for testing adapter data fetching
 */

import { NextRequest, NextResponse } from 'next/server';
import { adapterHealthManager, AuditService } from '@aibos/bff-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/internal/adapters/[id]/fetch
 * Fetch data from a specific adapter for testing purposes
 */
export async function GET(
    request: NextRequest,
    { params }: { params: { id: string } }
) {
    const startTime = Date.now();

    try {
        const adapterId = params.id;
        const { searchParams } = new URL(request.url);

        if (!adapterId) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Adapter ID is required',
                },
            }, { status: 400 });
        }

        // Get query parameters
        const resource = searchParams.get('resource') || 'contacts';
        const limit = parseInt(searchParams.get('limit') || '10', 10);
        const properties = searchParams.get('properties')?.split(',');

        // Validate limit
        if (limit < 1 || limit > 100) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Limit must be between 1 and 100',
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

        // Prepare fetch parameters
        const fetchParams: Record<string, unknown> = {
            limit,
            archived: false,
        };

        if (properties) {
            fetchParams.properties = properties.join(',');
        }

        // Fetch data from adapter
        const data = await adapter.fetch(resource, fetchParams);
        const duration = Date.now() - startTime;

        // Log the admin query for audit purposes
        await AuditService.logEvent({
            action: 'admin.adapter_query',
            resource: 'adapter',
            details: {
                adapterId,
                resource,
                limit,
                properties,
                duration,
                userAgent: request.headers.get('user-agent'),
            },
            ipAddress: request.headers.get('x-forwarded-for') ||
                request.headers.get('x-real-ip') ||
                'unknown',
            success: true,
        });

        return NextResponse.json({
            success: true,
            data: {
                adapterId,
                resource,
                fetchParams,
                duration,
                result: data,
            },
        });
    } catch (error) {
        const duration = Date.now() - startTime;

        console.error(`Failed to fetch data from adapter ${params.id}:`, error);

        // Log the failed query
        try {
            await AuditService.logEvent({
                action: 'admin.adapter_query',
                resource: 'adapter',
                details: {
                    adapterId: params.id,
                    resource: request.nextUrl.searchParams.get('resource') || 'contacts',
                    duration,
                    error: error instanceof Error ? error.message : 'Unknown error',
                },
                ipAddress: request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    'unknown',
                success: false,
                errorMessage: error instanceof Error ? error.message : 'Unknown error',
            });
        } catch (auditError) {
            console.error('Failed to log audit event:', auditError);
        }

        return NextResponse.json({
            success: false,
            error: {
                message: 'Data fetch failed',
                details: error instanceof Error ? error.message : 'Unknown error',
                duration,
            },
        }, { status: 500 });
    }
}

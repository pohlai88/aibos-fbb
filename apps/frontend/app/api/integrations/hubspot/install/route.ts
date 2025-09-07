/**
 * HubSpot OAuth Installation Endpoint
 * Initiates OAuth flow for HubSpot integration
 */

import { NextRequest, NextResponse } from 'next/server';
import { OAuth2Utils } from '@aibos/bff-core';
import { AuditService } from '@aibos/bff-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic'; // Required for OAuth endpoints that use request data

/**
 * GET /api/integrations/hubspot/install
 * Redirect user to HubSpot OAuth authorization
 */
export async function GET(request: NextRequest) {
    try {
        const { searchParams } = new URL(request.url);
        const tenantId = searchParams.get('tenant_id');
        const state = searchParams.get('state') || crypto.randomUUID();

        // Validate required parameters
        if (!tenantId) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Tenant ID is required',
                    code: 'MISSING_TENANT_ID',
                }
            }, { status: 400 });
        }

        // Get HubSpot OAuth configuration from environment
        const clientId = process.env['HUBSPOT_CLIENT_ID'];
        const redirectUri = process.env['HUBSPOT_REDIRECT_URI'] ||
            `${request.nextUrl.origin}/api/integrations/hubspot/callback`;

        if (!clientId) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'HubSpot integration not configured',
                    code: 'MISSING_CONFIGURATION',
                }
            }, { status: 500 });
        }

        // Generate OAuth authorization URL
        const authUrl = OAuth2Utils.generateAuthUrl({
            authUrl: 'https://app.hubspot.com/oauth/authorize',
            clientId,
            redirectUri,
            scope: 'contacts companies deals tickets',
            state: `${tenantId}:${state}`, // Encode tenant ID in state
            responseType: 'code'
        });

        // Log the installation attempt
        const installEvent = {
            action: 'oauth.install_initiated',
            resource: 'hubspot_integration',
            details: {
                tenantId,
                redirectUri,
                scope: 'contacts companies deals tickets',
                state,
            },
            ipAddress: request.headers.get('x-forwarded-for') ||
                request.headers.get('x-real-ip') ||
                'unknown',
            success: true
        } as const;

        const userAgent = request.headers.get('user-agent');
        if (userAgent) {
            (installEvent as any).userAgent = userAgent;
        }

        await AuditService.logEvent(installEvent);

        // Return authorization URL for redirect
        return NextResponse.json({
            success: true,
            data: {
                authUrl,
                state,
                tenantId,
                message: 'Redirect user to authUrl to complete HubSpot integration'
            }
        });

    } catch (error) {
        console.error('HubSpot OAuth install failed:', error);

        // Log the error
        try {
            await AuditService.logEvent({
                action: 'oauth.install_failed',
                resource: 'hubspot_integration',
                details: {
                    error: error instanceof Error ? error.message : 'Unknown error',
                },
                ipAddress: request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    'unknown',
                success: false,
                errorMessage: error instanceof Error ? error.message : 'Unknown error'
            });
        } catch (auditError) {
            console.error('Failed to log OAuth install error:', auditError);
        }

        return NextResponse.json({
            success: false,
            error: {
                message: 'OAuth installation failed',
                code: 'OAUTH_INSTALL_ERROR',
                details: error instanceof Error ? error.message : 'Unknown error'
            }
        }, { status: 500 });
    }
}

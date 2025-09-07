/**
 * HubSpot OAuth Callback Endpoint
 * Handles OAuth authorization code exchange for access tokens
 */

import { NextRequest, NextResponse } from 'next/server';
import { OAuth2Utils, createProductionTokenProvider } from '@aibos/bff-core';
import { AuditService } from '@aibos/bff-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic'; // Required for OAuth endpoints that use request data

// Production token provider (database-backed with memory fallback)
const tokenProvider = createProductionTokenProvider();

/**
 * GET /api/integrations/hubspot/callback
 * Handle OAuth callback and exchange code for access token
 */
export async function GET(request: NextRequest) {
    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        const state = searchParams.get('state');
        const error = searchParams.get('error');
        const errorDescription = searchParams.get('error_description');

        // Handle OAuth errors
        if (error) {
            await AuditService.logSecurityEvent({
                event: 'oauth_callback_error',
                severity: 'medium',
                details: {
                    error,
                    errorDescription,
                    state,
                },
                ipAddress: request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    'unknown',
                success: false
            });

            return NextResponse.json({
                success: false,
                error: {
                    message: `OAuth authorization failed: ${error}`,
                    code: 'OAUTH_AUTHORIZATION_ERROR',
                    details: {
                        error,
                        description: errorDescription
                    }
                }
            }, { status: 400 });
        }

        // Validate required parameters
        if (!code) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Authorization code is required',
                    code: 'MISSING_AUTH_CODE',
                }
            }, { status: 400 });
        }

        if (!state) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'State parameter is required',
                    code: 'MISSING_STATE',
                }
            }, { status: 400 });
        }

        // Parse tenant ID from state (format: "tenantId:randomState")
        const [tenantId, originalState] = state.split(':');
        if (!tenantId) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Invalid state parameter',
                    code: 'INVALID_STATE',
                }
            }, { status: 400 });
        }

        // Get HubSpot OAuth configuration
        const clientId = process.env['HUBSPOT_CLIENT_ID'];
        const clientSecret = process.env['HUBSPOT_CLIENT_SECRET'];
        const redirectUri = process.env['HUBSPOT_REDIRECT_URI'] ||
            `${request.nextUrl.origin}/api/integrations/hubspot/callback`;

        if (!clientId || !clientSecret) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'HubSpot OAuth configuration missing',
                    code: 'MISSING_OAUTH_CONFIG',
                }
            }, { status: 500 });
        }

        // Exchange authorization code for access token
        const tokenBundle = await OAuth2Utils.exchangeCodeForToken({
            tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
            clientId,
            clientSecret,
            code,
            redirectUri,
        });

        // Store tokens using token provider
        await tokenProvider.set(tenantId, 'hubspot', tokenBundle);

        // Log successful token exchange
        const auditEvent = {
            action: 'oauth.token_exchange_success',
            resource: 'hubspot_integration',
            details: {
                tenantId,
                scope: tokenBundle.scope,
                tokenType: tokenBundle.tokenType,
                expiresAt: tokenBundle.expiresAt ? new Date(tokenBundle.expiresAt).toISOString() : null,
                hasRefreshToken: !!tokenBundle.refreshToken,
            },
            ipAddress: request.headers.get('x-forwarded-for') ||
                request.headers.get('x-real-ip') ||
                'unknown',
            success: true
        } as const;

        const userAgent = request.headers.get('user-agent');
        if (userAgent) {
            (auditEvent as any).userAgent = userAgent;
        }

        await AuditService.logEvent(auditEvent);

        // Return success response
        return NextResponse.json({
            success: true,
            data: {
                message: 'HubSpot integration completed successfully',
                tenantId,
                scope: tokenBundle.scope,
                expiresAt: tokenBundle.expiresAt ? new Date(tokenBundle.expiresAt).toISOString() : null,
                hasRefreshToken: !!tokenBundle.refreshToken,
            }
        });

    } catch (error) {
        console.error('HubSpot OAuth callback failed:', error);

        // Log the error
        try {
            await AuditService.logSecurityEvent({
                event: 'oauth_callback_failed',
                severity: 'high',
                details: {
                    error: error instanceof Error ? error.message : 'Unknown error',
                    state: request.nextUrl.searchParams.get('state'),
                },
                ipAddress: request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    'unknown',
                success: false
            });
        } catch (auditError) {
            console.error('Failed to log OAuth callback error:', auditError);
        }

        return NextResponse.json({
            success: false,
            error: {
                message: 'OAuth callback failed',
                code: 'OAUTH_CALLBACK_ERROR',
                details: error instanceof Error ? error.message : 'Unknown error'
            }
        }, { status: 500 });
    }
}

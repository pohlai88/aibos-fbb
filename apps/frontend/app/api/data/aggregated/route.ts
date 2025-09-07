/**
 * Data Aggregation API Endpoint
 * GET /api/data/aggregated - Aggregate data from multiple service adapters
 */

import { NextRequest, NextResponse } from 'next/server';
import { DataAggregationService, AuditService, makeLimiter } from '@aibos/bff-core';
import type { AggregationOptions } from '@aibos/bff-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic'; // Required for endpoints that use request data
const limiter = makeLimiter();

/**
 * GET /api/data/aggregated
 * Aggregate data from multiple sources with filtering, transformation, and caching
 */
export async function GET(request: NextRequest) {
    const startTime = Date.now();

    try {
        // Rate limit
        try {
            const rl = await limiter.check(request as any);
            if (!rl.ok) {
                const retryAfter = rl.retryAfterMs ? Math.ceil(rl.retryAfterMs / 1000) : undefined;
                const headers: Record<string, string> = {};
                if (retryAfter) headers['Retry-After'] = String(retryAfter);
                return NextResponse.json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests', retryAfter } }, { status: 429, headers });
            }
        } catch { }
        const { searchParams } = new URL(request.url);

        // Parse query parameters
        const sources = (searchParams.get('sources') ?? '').split(',').filter(Boolean);
        const resources = (searchParams.get('resources') ?? '').split(',').filter(Boolean);
        const fields = (searchParams.get('fields') ?? '').split(',').filter(Boolean);
        const rules = (searchParams.get('rules') ?? '').split(',').filter(Boolean);
        const format = (searchParams.get('format') as any) || 'table';
        const ttlSeconds = parseInt(searchParams.get('ttl') ?? '60', 10);
        const forceRefresh = searchParams.get('force_refresh') === 'true';

        // Build filters from query parameters prefixed with 'f.'
        const filters: Record<string, unknown> = {};
        for (const [key, value] of searchParams.entries()) {
            if (key.startsWith('f.')) {
                const filterKey = key.substring(2); // Remove 'f.' prefix
                filters[filterKey] = value;
            }
        }

        // Validate required parameters
        if (sources.length === 0) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'At least one source must be specified',
                    code: 'MISSING_SOURCES',
                    details: {
                        parameter: 'sources',
                        example: '?sources=hubspot,salesforce'
                    }
                }
            }, { status: 400 });
        }

        if (resources.length === 0) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'At least one resource must be specified',
                    code: 'MISSING_RESOURCES',
                    details: {
                        parameter: 'resources',
                        example: '?resources=contacts,companies'
                    }
                }
            }, { status: 400 });
        }

        // Validate format parameter
        const validFormats = ['table', 'nested', 'flat', 'groupBySource'];
        if (!validFormats.includes(format)) {
            return NextResponse.json({
                success: false,
                error: {
                    message: `Invalid format. Must be one of: ${validFormats.join(', ')}`,
                    code: 'INVALID_FORMAT',
                    details: {
                        provided: format,
                        valid: validFormats
                    }
                }
            }, { status: 400 });
        }

        // Build aggregation options
        const options: AggregationOptions = {
            sources,
            resources,
            format,
            ttlSeconds: Math.max(1, Math.min(3600, ttlSeconds)) // Clamp between 1s and 1h
        };

        // Add optional properties only if they have values
        if (Object.keys(filters).length > 0) {
            options.filters = filters;
        }
        if (fields.length > 0) {
            options.fields = fields;
        }
        if (rules.length > 0) {
            options.rules = rules;
        }

        // Create aggregation service
        const aggregationService = new DataAggregationService();

        // Handle force refresh
        let result;
        if (forceRefresh) {
            result = await aggregationService.refreshData(options);
        } else {
            result = await aggregationService.aggregate(options);
        }

        const processingTime = Date.now() - startTime;

        // Log successful aggregation
        await AuditService.logEvent({
            action: 'api.data_aggregation',
            resource: 'aggregation_api',
            details: {
                sources,
                resources,
                totalRecords: Array.isArray(result.data) ? result.data.length : 1,
                partial: result.meta.partial,
                cacheHit: result.meta.cache.hit,
                processingTime,
                userAgent: request.headers.get('user-agent'),
                forceRefresh
            },
            ipAddress: request.headers.get('x-forwarded-for') ||
                request.headers.get('x-real-ip') ||
                'unknown',
            success: true
        });

        // Return successful response
        return NextResponse.json({
            success: true,
            data: result.data,
            meta: {
                ...result.meta,
                requestTime: processingTime,
                timestamp: new Date().toISOString()
            }
        });

    } catch (error) {
        const processingTime = Date.now() - startTime;
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';

        console.error('Data aggregation failed:', error);

        // Log failed aggregation
        try {
            await AuditService.logEvent({
                action: 'api.data_aggregation',
                resource: 'aggregation_api',
                details: {
                    error: errorMessage,
                    processingTime,
                    userAgent: request.headers.get('user-agent'),
                    url: request.url
                },
                ipAddress: request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    'unknown',
                success: false,
                errorMessage
            });
        } catch (auditError) {
            console.error('Failed to log aggregation error:', auditError);
        }

        // Determine appropriate error status code
        let statusCode = 500;
        let errorCode = 'AGGREGATION_ERROR';

        if (errorMessage.includes('not configured') || errorMessage.includes('not available')) {
            statusCode = 400;
            errorCode = 'INVALID_SOURCE';
        } else if (errorMessage.includes('not enabled')) {
            statusCode = 403;
            errorCode = 'SOURCE_DISABLED';
        } else if (errorMessage.includes('timeout') || errorMessage.includes('TIMEOUT')) {
            statusCode = 504;
            errorCode = 'TIMEOUT';
        }

        return NextResponse.json({
            success: false,
            error: {
                message: 'Data aggregation failed',
                code: errorCode,
                details: {
                    error: errorMessage,
                    processingTime,
                    timestamp: new Date().toISOString()
                }
            }
        }, { status: statusCode });
    }
}

/**
 * POST /api/data/aggregated
 * More advanced aggregation with request body for complex options
 */
export async function POST(request: NextRequest) {
    const startTime = Date.now();

    try {
        // Rate limit
        try {
            const rl = await limiter.check(request as any);
            if (!rl.ok) {
                const retryAfter = rl.retryAfterMs ? Math.ceil(rl.retryAfterMs / 1000) : undefined;
                const headers: Record<string, string> = {};
                if (retryAfter) headers['Retry-After'] = String(retryAfter);
                return NextResponse.json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests', retryAfter } }, { status: 429, headers });
            }
        } catch { }
        const body = await request.json();

        // Validate request body structure
        if (!body.sources || !Array.isArray(body.sources) || body.sources.length === 0) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Sources array is required',
                    code: 'MISSING_SOURCES'
                }
            }, { status: 400 });
        }

        if (!body.resources || !Array.isArray(body.resources) || body.resources.length === 0) {
            return NextResponse.json({
                success: false,
                error: {
                    message: 'Resources array is required',
                    code: 'MISSING_RESOURCES'
                }
            }, { status: 400 });
        }

        const options: AggregationOptions = {
            sources: body.sources,
            resources: body.resources,
            filters: body.filters,
            fields: body.fields,
            rules: body.rules,
            format: body.format || 'table',
            ttlSeconds: body.ttlSeconds ? Math.max(1, Math.min(3600, body.ttlSeconds)) : 60
        };

        // Create aggregation service and execute
        const aggregationService = new DataAggregationService();
        const result = body.forceRefresh
            ? await aggregationService.refreshData(options)
            : await aggregationService.aggregate(options);

        const processingTime = Date.now() - startTime;

        // Log successful aggregation
        await AuditService.logEvent({
            action: 'api.data_aggregation_post',
            resource: 'aggregation_api',
            details: {
                sources: options.sources,
                resources: options.resources,
                totalRecords: Array.isArray(result.data) ? result.data.length : 1,
                partial: result.meta.partial,
                cacheHit: result.meta.cache.hit,
                processingTime,
                method: 'POST'
            },
            ipAddress: request.headers.get('x-forwarded-for') ||
                request.headers.get('x-real-ip') ||
                'unknown',
            success: true
        });

        return NextResponse.json({
            success: true,
            data: result.data,
            meta: {
                ...result.meta,
                requestTime: processingTime,
                timestamp: new Date().toISOString()
            }
        });

    } catch (error) {
        const processingTime = Date.now() - startTime;
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';

        console.error('Data aggregation (POST) failed:', error);

        // Log failed aggregation
        try {
            await AuditService.logEvent({
                action: 'api.data_aggregation_post',
                resource: 'aggregation_api',
                details: {
                    error: errorMessage,
                    processingTime,
                    method: 'POST'
                },
                ipAddress: request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    'unknown',
                success: false,
                errorMessage
            });
        } catch (auditError) {
            console.error('Failed to log aggregation error:', auditError);
        }

        return NextResponse.json({
            success: false,
            error: {
                message: 'Data aggregation failed',
                code: 'AGGREGATION_ERROR',
                details: {
                    error: errorMessage,
                    processingTime,
                    timestamp: new Date().toISOString()
                }
            }
        }, { status: 500 });
    }
}

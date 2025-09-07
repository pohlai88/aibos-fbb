import type { BFFConfig, KVStore } from '@aibos/bff-types';
import {
    createSuccessEnvelope,
    createErrorEnvelope,
} from '../contracts/envelope.js';
import { createJSONResponse } from '../utils/http.js';
import { SecurityValidator } from '../security/allowlists.js';
import { ERPClient, ERPClientError } from '../integrations/erpClient.js';
import { CircuitBreaker } from '../resilience/circuitBreaker.js';
import { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
import * as metrics from '../observability/metrics.js';
import { logInfo, logWarn, logError } from '../observability/logger.js';
import { makeLimiter, makeBreaker } from '../resilience/factory.js';
import { validateFileUpload } from './uploadSecurity.js';
import { applySecurityHeaders } from '../security/headers.js';
import { now } from '../utils/monotonicTime.js';
import { AuditService } from '../services/audit.service.js';
import { getProductionMetrics } from '../observability/productionMetrics.js';

export interface UploadRequestContext {
    requestId: string;
    userId?: string;
    tenantId?: string;
    userAgent?: string;
    clientIp?: string;
}

// Allowed MIME types for uploads
const ALLOWED_MIME_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);

export class UploadHandler {
    private security: SecurityValidator;
    private erpClient: ERPClient;
    private circuitBreaker: CircuitBreaker;
    private rateLimiter: TokenBucketRateLimiter;
    private kv: KVStore;
    private maxFileSize: number;

    constructor(config: BFFConfig, kv: KVStore) {
        this.security = new SecurityValidator({
            allowedResources: config.security.allowedResources,
            allowedMethods: config.security.allowedMethods,
            maxQueryParams: config.security.maxQueryParams,
            maxPayloadSize: config.security.maxPayloadSize
        });
        this.erpClient = new ERPClient(config.integrations.erp, kv);
        this.maxFileSize = Number(process.env['BFF_MAX_UPLOAD'] || 5_000_000); // 5MB default

        // Use factory for resilience components with Redis when available
        try {
            const limiter = makeLimiter();
            const breaker = makeBreaker();

            // Create wrapper to maintain compatibility with existing interface
            this.rateLimiter = {
                checkLimit: async (req: Request) => {
                    const result = await limiter.check(req);
                    return {
                        allowed: result.ok,
                        remaining: (result as any).remaining as number | undefined,
                        retryAfter: result.retryAfterMs ? Math.ceil(result.retryAfterMs / 1000) : undefined
                    };
                }
            } as any;

            this.circuitBreaker = breaker;
            logInfo('Initialized upload handler with factory-based resilience');
        } catch (error: any) {
            // Fallback to config-based initialization
            const cbConfig = config.resilience.circuitBreaker['erp'];
            const rlConfig = {
                capacity: 10, // Very low limit for uploads
                refillRate: 2,
                keyGenerator: (req: Request) => req.headers.get('x-user-id') || req.headers.get('x-forwarded-for') || 'anonymous'
            };

            this.circuitBreaker = new CircuitBreaker(kv, 'erp', cbConfig || {
                failureThreshold: 5,
                recoveryTimeout: 30000,
                monitoringPeriod: 60000,
                minimumRequestThreshold: 10
            });
            this.rateLimiter = new TokenBucketRateLimiter(kv, rlConfig);
            logWarn('Fallback to config-based upload handler resilience initialization', { error: error.message });
        }

        this.kv = kv;
    }

    async handle(request: Request, context: UploadRequestContext): Promise<Response> {
        const { requestId, userId, clientIp } = context;
        const startTime = now();
        let status = 200;
        let filename = 'unknown';

        const labels = {
            route: 'POST /erp/upload',
            operation: 'file_upload'
        };

        logInfo('Processing file upload request', {
            requestId,
            contentType: request.headers.get('content-type'),
            contentLength: request.headers.get('content-length'),
            ...(userId && { userId }),
            ...(clientIp && { clientIp })
        });

        try {
            // Check content type
            const contentType = request.headers.get('content-type') || '';
            if (!contentType.includes('multipart/form-data') || !contentType.includes('boundary=')) {
                status = 400;
                const envelope = createErrorEnvelope(
                    requestId,
                    'BAD_REQUEST',
                    'Request must be multipart/form-data'
                );
                const r = createJSONResponse(envelope, 400);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            // Rate limiting
            const rateLimitResult = await this.rateLimiter.checkLimit(request);
            if (!rateLimitResult.allowed) {
                status = 429;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Upload rate limited', {
                    requestId,
                    remaining: rateLimitResult.remaining
                });
                // Security event: rate limited
                try {
                    void AuditService.logSecurityEvent({
                        tenantId: context.tenantId,
                        userId,
                        requestId,
                        event: 'rate_limited',
                        severity: 'low',
                        ipAddress: clientIp,
                        userAgent: context.userAgent,
                        details: { route: labels.route, retryAfter: rateLimitResult.retryAfter },
                        success: false
                    });
                } catch { }

                const envelope = createErrorEnvelope(
                    requestId,
                    'RATE_LIMITED',
                    'Upload rate limit exceeded',
                    { retryAfter: rateLimitResult.retryAfter },
                    rateLimitResult.retryAfter
                );

                const rlHeaders: Record<string, string> = {
                    'Retry-After': (rateLimitResult.retryAfter ?? 60).toString(),
                };
                if (typeof rateLimitResult.remaining === 'number') {
                    rlHeaders['X-RateLimit-Remaining'] = rateLimitResult.remaining.toString();
                }
                const r = createJSONResponse(envelope, 429, rlHeaders);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            // Parse multipart form data
            const formData = await request.formData();
            const file = formData.get('file') as File | null;

            if (!file) {
                status = 400;
                const envelope = createErrorEnvelope(
                    requestId,
                    'BAD_REQUEST',
                    'No file provided in upload request'
                );
                const r = createJSONResponse(envelope, 400);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            // Sanitize filename (no paths / odd chars), keep it predictable
            filename = (file.name || 'unnamed')
                .replace(/[\/]/g, '_')
                .replace(/[^\w.\- ]/g, '_')
                .slice(0, 200);

            // Preflight size check before buffering into memory
            if (file.size > this.maxFileSize) {
                status = 413;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('File too large (preflight)', {
                    requestId,
                    filename,
                    size: file.size,
                    maxSize: this.maxFileSize
                });
                const envelope = createErrorEnvelope(
                    requestId,
                    'PAYLOAD_TOO_LARGE',
                    `File size exceeds maximum allowed size of ${Math.round(this.maxFileSize / 1024 / 1024)}MB`
                );
                const r = createJSONResponse(envelope, 413);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            // Basic MIME type check
            if (!ALLOWED_MIME_TYPES.has(file.type)) {
                status = 415;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Unsupported file type', {
                    requestId,
                    filename,
                    mimeType: file.type
                });
                try {
                    void AuditService.logSecurityEvent({
                        tenantId: context.tenantId,
                        userId,
                        requestId,
                        event: 'upload_disallowed_type',
                        severity: 'medium',
                        ipAddress: clientIp,
                        userAgent: context.userAgent,
                        details: { filename, mimeType: file.type },
                        success: false
                    });
                } catch { }

                const envelope = createErrorEnvelope(
                    requestId,
                    'BAD_REQUEST',
                    `File type '${file.type}' is not allowed`
                );
                const r = createJSONResponse(envelope, 415);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            // Enhanced validation with magic byte checking
            const fileBytes = new Uint8Array(await file.arrayBuffer());
            const magicBytesValid = validateFileUpload({
                filename: file.name,
                mime: file.type,
                bytes: fileBytes
            });

            if (!magicBytesValid) {
                status = 415;
                metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });
                logWarn('Magic bytes validation failed', {
                    requestId,
                    filename,
                    mimeType: file.type,
                    fileSize: file.size
                });
                try {
                    void AuditService.logSecurityEvent({
                        tenantId: context.tenantId,
                        userId,
                        requestId,
                        event: 'upload_magic_mismatch',
                        severity: 'high',
                        ipAddress: clientIp,
                        userAgent: context.userAgent,
                        details: { filename, mimeType: file.type, fileSize: file.size },
                        success: false
                    });
                } catch { }

                const envelope = createErrorEnvelope(
                    requestId,
                    'BAD_REQUEST',
                    `File content doesn't match declared MIME type '${file.type}'`
                );
                const r = createJSONResponse(envelope, 415);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            // Recreate file from validated bytes for upload
            const validatedFile = new File([fileBytes], filename, { type: file.type });

            // (size already checked preflight)

            // Prepare upload data
            const uploadFormData = new FormData();
            uploadFormData.set('file', file, filename);
            uploadFormData.set('is_private', '1');

            // Add optional metadata from form
            const doctype = formData.get('doctype')?.toString();
            const docname = formData.get('docname')?.toString();
            const fieldname = formData.get('fieldname')?.toString();

            if (doctype) uploadFormData.set('doctype', doctype);
            if (docname) uploadFormData.set('docname', docname);
            if (fieldname) uploadFormData.set('fieldname', fieldname);

            // Execute upload with circuit breaker - REAL ERP INTEGRATION
            const uploadResult = await this.circuitBreaker.execute(async () => {
                // Use real ERP upload functionality with validated file
                return await this.erpClient.uploadFile(validatedFile, {
                    fields: {
                        is_private: '1',
                        ...(doctype && { doctype }),
                        ...(docname && { docname }),
                        ...(fieldname && { fieldname })
                    }
                });
            });

            const duration = now() - startTime;

            logInfo('File upload completed successfully', {
                requestId,
                filename,
                size: file.size,
                mimeType: file.type,
                duration,
                fileUrl: uploadResult.file_url
            });

            metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });

            const envelope = createSuccessEnvelope(requestId, {
                file_url: uploadResult.file_url,
                file_name: uploadResult.file_name,
                mime_type: file.type,
                size: file.size
            }, {
                performance: { duration, upstream: duration }
            });

            const headers = new Headers();
            if (typeof rateLimitResult.remaining === 'number') {
                headers.set('X-RateLimit-Remaining', rateLimitResult.remaining.toString());
            }
            const responseHeaders = applySecurityHeaders(headers);

            const r = createJSONResponse(envelope, 200, Object.fromEntries(responseHeaders.entries()));
            return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });

        } catch (error) {
            const duration = now() - startTime;
            status = 502;

            logError('Upload handler error', {
                requestId,
                filename,
                duration,
                error: error instanceof Error ? error.message : String(error),
                ...(error instanceof Error && error.stack && { stack: error.stack })
            });

            metrics.bffMetrics.requestsTotal.inc({ ...labels, status: status.toString() });

            if (error instanceof ERPClientError) {
                const envelope = createErrorEnvelope(
                    requestId,
                    'UPSTREAM_ERROR',
                    error.message,
                    { erpError: error.erpError }
                );
                const r = createJSONResponse(envelope, error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 502);
                return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
            }

            const envelope = createErrorEnvelope(
                requestId,
                'INTERNAL_ERROR',
                'Upload failed'
            );
            const r = createJSONResponse(envelope, 500);
            return new Response(r.body, { status: r.status, headers: applySecurityHeaders(r.headers) });
        }
        finally {
            const end = now();
            // Prometheus http metrics
            try {
                const pm = getProductionMetrics();
                const reqSize = Number.parseInt(request.headers.get('content-length') || '0', 10);
                pm.recordHttpRequest('POST', '/api/erp/upload', status, end - startTime, isNaN(reqSize) ? undefined : reqSize, undefined);
            } catch { }
            // Audit trail
            try {
                void AuditService.logApiAccess({
                    tenantId: context.tenantId,
                    userId: context.userId,
                    requestId: context.requestId,
                    endpoint: '/api/erp/upload',
                    method: 'POST',
                    statusCode: status,
                    responseTimeMs: Math.round(end - startTime),
                    ipAddress: context.clientIp,
                    userAgent: context.userAgent,
                    details: { filename }
                });
            } catch { }
        }
    }
}
